// What can be done to a board, whatever the client: the v1 API and the MCP
// server both call this. Every function takes a transaction opened by withRLS
// and `ctx` = { userId, actor }, and records its writes in the activity log.
import { randomUUID } from 'node:crypto'
import { and, asc, desc, eq, gt, inArray, isNotNull, isNull, lt, or, sql } from 'drizzle-orm'
import { activity, tasks } from './db/schema.js'
import { decryptTask, encryptTaskFields } from './crypto.js'
import { ApiError } from './v1/errors.js'

// Gap between two tasks. Drops at the same spot halve it each time; below
// MIN_GAP the column is renumbered.
const STEP = 1000
const MIN_GAP = 1e-6
// A sync cursor steps back this far: a write that started earlier may commit
// after the answer was made. The client gets those few tasks twice.
const SYNC_OVERLAP_MS = 10_000
const SYNC_PAGE = 500
const NIL = '00000000-0000-0000-0000-000000000000'

/** A stored row as clients see it: `id` is the uid, titles are in clear. */
export function toTask(row, ctx) {
  const task = {
    id: row.uid,
    title: row.title,
    columnId: row.columnId,
    type: row.type ?? 'pro',
    completed: row.completed ?? false,
    position: row.position,
    subtasks: row.subtasks,
    createdAt: row.createdAt?.toISOString() ?? null,
    updatedAt: row.updatedAt.toISOString(),
    unreadable: false,
  }
  try {
    const clear = decryptTask(row, ctx.userId)
    task.title = clear.title
    task.subtasks = (Array.isArray(clear.subtasks) ? clear.subtasks : []).map((st) => ({
      id: String(st.id),
      title: st.title ?? '',
      completed: st.completed === true,
    }))
  } catch (e) {
    ctx.onUnreadable?.(row, e)
    Object.assign(task, { title: '(unreadable task)', subtasks: [], unreadable: true })
  }
  return task
}

export async function logActivity(tx, { userId, actor }, action, taskIds, count = taskIds.length) {
  if (count === 0) return
  await tx.insert(activity).values({ userId, ...actor, action, taskIds, count })
}

const mine = (ctx, ...conditions) => and(eq(tasks.userId, ctx.userId), ...conditions)
const active = (ctx, ...conditions) => mine(ctx, isNull(tasks.deletedAt), ...conditions)

// Old rows hold null: the app shows them on the pro board, not completed.
const ofType = (type) => sql`coalesce(${tasks.type}, 'pro') = ${type}`

const encodeCursor = (value) => Buffer.from(JSON.stringify(value)).toString('base64url')
function decodeCursor(text, valid) {
  try {
    const value = JSON.parse(Buffer.from(text, 'base64url').toString())
    if (valid(value)) return value
  } catch {
    // answered below
  }
  throw new ApiError(400, 'invalid_cursor', 'cursor: use the value of the previous answer, as is.')
}
const isUuid = (v) => typeof v === 'string' && /^[0-9a-f-]{36}$/.test(v)

/** Finds an active task, locked for the write that follows. */
async function lock(tx, ctx, id) {
  const [row] = await tx
    .select()
    .from(tasks)
    .where(active(ctx, eq(tasks.uid, id)))
    .for('update')
  if (!row)
    throw new ApiError(404, 'not_found', `No task ${id} on the board. It may be in the trash.`)
  return row
}

export async function getTask(tx, ctx, id) {
  const [row] = await tx
    .select()
    .from(tasks)
    .where(active(ctx, eq(tasks.uid, id)))
  if (!row)
    throw new ApiError(404, 'not_found', `No task ${id} on the board. It may be in the trash.`)
  return toTask(row, ctx)
}

export async function listTasks(tx, ctx, { columnId, type, completed, q, limit = 100, cursor }) {
  const after = cursor && decodeCursor(cursor, (c) => Number.isFinite(c.p) && isUuid(c.u))
  const rows = await tx
    .select()
    .from(tasks)
    .where(
      active(
        ctx,
        columnId && eq(tasks.columnId, columnId),
        type && ofType(type),
        // and() skips undefined, not false
        completed === undefined
          ? undefined
          : sql`coalesce(${tasks.completed}, false) = ${completed}`,
        after &&
          or(gt(tasks.position, after.p), and(eq(tasks.position, after.p), gt(tasks.uid, after.u)))
      )
    )
    .orderBy(asc(tasks.position), asc(tasks.uid))
    // Titles are encrypted: a text search reads them all, a plain list does not.
    .limit(q ? 1_000_000 : limit + 1)

  const needle = q?.toLocaleLowerCase()
  const found = []
  for (const row of rows) {
    const task = toTask(row, ctx)
    const texts = [task.title, ...task.subtasks.map((st) => st.title)]
    if (needle && !texts.some((t) => t.toLocaleLowerCase().includes(needle))) continue
    found.push(task)
    if (found.length > limit) break
  }
  const items = found.slice(0, limit)
  const last = items.at(-1)
  return {
    items,
    nextCursor: found.length > limit ? encodeCursor({ p: last.position, u: last.id }) : null,
  }
}

/** What changed since `cursor` (everything without one), a page at a time. */
export async function syncTasks(tx, ctx, { cursor }) {
  const startedAt = Date.now()
  const after = cursor && decodeCursor(cursor, (c) => Number.isFinite(c.t) && isUuid(c.u))
  const since = after && new Date(after.t)
  const rows = await tx
    .select()
    .from(tasks)
    .where(
      active(
        ctx,
        after &&
          or(gt(tasks.updatedAt, since), and(eq(tasks.updatedAt, since), gt(tasks.uid, after.u)))
      )
    )
    .orderBy(asc(tasks.updatedAt), asc(tasks.uid))
    .limit(SYNC_PAGE + 1)
  const hasMore = rows.length > SYNC_PAGE
  const page = rows.slice(0, SYNC_PAGE)
  const last = page.at(-1)
  const all = hasMore ? [] : await tx.select({ id: tasks.uid }).from(tasks).where(active(ctx))
  return {
    changed: page.map((row) => toTask(row, ctx)),
    ids: hasMore ? null : all.map((r) => r.id),
    hasMore,
    cursor: encodeCursor(
      hasMore
        ? { t: last.updatedAt.getTime(), u: last.uid }
        : { t: startedAt - SYNC_OVERLAP_MS, u: NIL }
    ),
  }
}

async function endOfColumn(tx, ctx, columnId) {
  const [{ max }] = await tx
    .select({ max: sql`max(${tasks.position})`.mapWith(Number) })
    .from(tasks)
    .where(active(ctx, eq(tasks.columnId, columnId)))
  return Math.max((max ?? 0) + STEP, Date.now())
}

const withSubtaskIds = (subtasks) => subtasks.map((st) => ({ ...st, id: st.id ?? randomUUID() }))

/** `{ task, created }`. With an `id` already used, returns that task: a retry adds nothing. */
export async function createTask(tx, ctx, input) {
  const { id, title, columnId, type, completed, subtasks } = input
  const position = input.position ?? (await endOfColumn(tx, ctx, columnId))
  const fields = { title, columnId, type, completed, position, subtasks: withSubtaskIds(subtasks) }
  const [row] = await tx
    .insert(tasks)
    .values({
      ...encryptTaskFields(fields, ctx.userId),
      ...(id && { uid: id }),
      userId: ctx.userId,
      updatedAt: new Date(),
    })
    .onConflictDoNothing({ target: [tasks.userId, tasks.uid] })
    .returning()
  if (row) {
    await logActivity(tx, ctx, 'create', [row.uid])
    return { task: toTask(row, ctx), created: true }
  }
  const [existing] = await tx
    .select()
    .from(tasks)
    .where(mine(ctx, eq(tasks.uid, id)))
  if (existing.deletedAt) {
    throw new ApiError(
      409,
      'in_trash',
      `Task ${id} is in the trash. Restore it, or use another id.`
    )
  }
  return { task: toTask(existing, ctx), created: false }
}

function checkUnchanged(row, ifUpdatedAt, ctx) {
  if (ifUpdatedAt === undefined || new Date(ifUpdatedAt).getTime() === row.updatedAt.getTime())
    return
  throw new ApiError(
    409,
    'conflict',
    'The task changed since you read it. Apply your change to `current`, then send its updatedAt.',
    { current: toTask(row, ctx) }
  )
}

export async function updateTask(tx, ctx, id, { ifUpdatedAt, ...changes }) {
  const row = await lock(tx, ctx, id)
  checkUnchanged(row, ifUpdatedAt, ctx)
  const editsText = changes.title !== undefined || changes.subtasks !== undefined
  // Its stored text may be recoverable with the right key: never overwrite it.
  if (editsText && toTask(row, ctx).unreadable) {
    throw new ApiError(
      409,
      'unreadable',
      'This task cannot be decrypted: its text cannot be edited.'
    )
  }
  const data = { ...changes }
  if (data.subtasks) data.subtasks = withSubtaskIds(data.subtasks)
  if (data.columnId && data.columnId !== row.columnId && data.position === undefined) {
    data.position = await endOfColumn(tx, ctx, data.columnId)
  }
  const [updated] = await tx
    .update(tasks)
    .set(encryptTaskFields(data, ctx.userId))
    .where(mine(ctx, eq(tasks.id, row.id)))
    .returning()
  await logActivity(tx, ctx, 'update', [id])
  return toTask(updated, ctx)
}

/** Puts a task in a column, before or after another one, or at its end. */
export async function moveTask(tx, ctx, id, { columnId, before, after, ifUpdatedAt }) {
  const row = await lock(tx, ctx, id)
  checkUnchanged(row, ifUpdatedAt, ctx)
  const anchorId = before ?? after
  if (anchorId === id) throw new ApiError(400, 'invalid_request', 'before/after: use another task.')
  let target = columnId ?? row.columnId
  if (anchorId) {
    const anchor = await lock(tx, ctx, anchorId)
    if (columnId && anchor.columnId !== columnId) {
      throw new ApiError(400, 'invalid_request', `Task ${anchorId} is not in column ${columnId}.`)
    }
    target = anchor.columnId
  }

  const others = await tx
    .select({ id: tasks.id, uid: tasks.uid, position: tasks.position })
    .from(tasks)
    .where(active(ctx, eq(tasks.columnId, target), sql`${tasks.id} <> ${row.id}`))
    .orderBy(asc(tasks.position), asc(tasks.uid))
  let at = others.length
  if (anchorId) at = others.findIndex((t) => t.uid === anchorId) + (after ? 1 : 0)
  const prev = others[at - 1]
  const next = others[at]

  let position
  if (!prev && !next) position = Date.now()
  else if (!prev) position = next.position / 2
  else if (!next) position = prev.position + STEP
  else position = (prev.position + next.position) / 2

  const tooClose =
    position < MIN_GAP ||
    (prev && position - prev.position < MIN_GAP) ||
    (next && next.position - position < MIN_GAP)
  if (tooClose) {
    const order = [...others.slice(0, at), row, ...others.slice(at)]
    for (const [i, t] of order.entries()) {
      if (t.id === row.id) position = (i + 1) * STEP
      else
        await tx
          .update(tasks)
          .set({ position: (i + 1) * STEP })
          .where(mine(ctx, eq(tasks.id, t.id)))
    }
  }
  const [moved] = await tx
    .update(tasks)
    .set({ columnId: target, position })
    .where(mine(ctx, eq(tasks.id, row.id)))
    .returning()
  await logActivity(tx, ctx, 'move', [id])
  return toTask(moved, ctx)
}

async function trash(tx, ctx, action, condition) {
  const rows = await tx
    .update(tasks)
    .set({ deletedAt: new Date() })
    .where(active(ctx, condition))
    .returning({ id: tasks.uid })
  const ids = rows.map((r) => r.id)
  await logActivity(tx, ctx, action, ids)
  return { deleted: ids }
}

/** To the trash. Ids that are not on the board are ignored. */
export const deleteTasks = (tx, ctx, ids) => trash(tx, ctx, 'delete', inArray(tasks.uid, ids))

export const clearCompleted = (tx, ctx, { columnId, type }) =>
  trash(
    tx,
    ctx,
    'clear_completed',
    and(eq(tasks.columnId, columnId), ofType(type), eq(tasks.completed, true))
  )

export async function listTrash(tx, ctx, { limit = 100 }) {
  const rows = await tx
    .select()
    .from(tasks)
    .where(mine(ctx, isNotNull(tasks.deletedAt)))
    .orderBy(desc(tasks.deletedAt), asc(tasks.uid))
    .limit(limit)
  return {
    items: rows.map((row) => ({ ...toTask(row, ctx), deletedAt: row.deletedAt.toISOString() })),
  }
}

export async function restoreTasks(tx, ctx, ids) {
  const rows = await tx
    .update(tasks)
    .set({ deletedAt: null })
    .where(mine(ctx, isNotNull(tasks.deletedAt), inArray(tasks.uid, ids)))
    .returning({ id: tasks.uid })
  const restored = rows.map((r) => r.id)
  await logActivity(tx, ctx, 'restore', restored)
  return { restored }
}

export async function listActivity(tx, ctx, { limit = 50, cursor }) {
  const before = cursor && decodeCursor(cursor, (c) => Number.isSafeInteger(c.i))
  const rows = await tx
    .select()
    .from(activity)
    .where(and(eq(activity.userId, ctx.userId), before && lt(activity.id, before.i)))
    .orderBy(desc(activity.id))
    .limit(limit + 1)
  const page = rows.slice(0, limit)
  return {
    items: page.map(({ id, userId: _, at, ...row }) => ({ id, at: at.toISOString(), ...row })),
    nextCursor: rows.length > limit ? encodeCursor({ i: page.at(-1).id }) : null,
  }
}

/** One operation of a batch: `{ op, ...input }`. */
export async function runOperation(tx, ctx, { op, ...input }) {
  if (op === 'create') return (await createTask(tx, ctx, input)).task
  const { id, ...rest } = input
  if (op === 'update') return updateTask(tx, ctx, id, rest)
  if (op === 'move') return moveTask(tx, ctx, id, rest)
  return deleteTasks(tx, ctx, input.ids)
}
