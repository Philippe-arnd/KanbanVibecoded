// Every shape of the v1 API. They check requests and generate docs/openapi.json.
import { z } from 'zod'
import { COLUMN_IDS, TASK_TYPES, MAX_TITLE, MAX_SUBTASKS, MAX_SUBTASK_ID } from '../validation.js'

export const id = z.uuid().toLowerCase().describe('The task’s id (UUID).')
const title = z.string().max(MAX_TITLE).regex(/\S/, 'must hold at least one visible character')
export const columnId = z
  .enum(COLUMN_IDS)
  .describe(
    'A label, not a date: nothing moves by itself. What is in "tomorrow" tonight is still in "tomorrow" in the morning.'
  )
export const type = z.enum(TASK_TYPES).describe('The board: pro (work) or perso (personal).')
const position = z.number().describe('Order within a column, ascending.')
const timestamp = z.iso.datetime().describe('UTC, to the millisecond.')

const subtaskIn = z.strictObject({
  id: z.string().min(1).max(MAX_SUBTASK_ID).optional().describe('Made by the server if absent.'),
  title: z.string().max(MAX_TITLE),
  completed: z.boolean().default(false),
})
const subtasksIn = z
  .array(subtaskIn)
  .max(MAX_SUBTASKS)
  .describe('The whole list: it replaces the previous one.')

export const task = z.object({
  id,
  title: z.string(),
  columnId,
  type,
  completed: z.boolean(),
  position,
  subtasks: z.array(z.object({ id: z.string(), title: z.string(), completed: z.boolean() })),
  createdAt: timestamp.nullable(),
  updatedAt: timestamp,
  unreadable: z
    .boolean()
    .describe('True when the server cannot decrypt the task: its title is a placeholder.'),
})

export const createTask = z.strictObject({
  id: id
    .optional()
    .describe(
      'Optional UUID made by the client. Sending the same id again returns the existing task: a retry never adds a second one.'
    ),
  title,
  columnId: columnId.default('today'),
  type: type.default('pro'),
  completed: z.boolean().default(false),
  subtasks: subtasksIn.default([]),
  position: position.optional().describe('Leave it out to add the task at the end of its column.'),
})

const ifUpdatedAt = timestamp
  .optional()
  .describe(
    'The updatedAt you last read. If the task changed since, nothing is written and the answer is 409 with the current task.'
  )

const changes = {
  title: title.optional(),
  columnId: columnId.optional(),
  type: type.optional(),
  completed: z.boolean().optional(),
  subtasks: subtasksIn.optional(),
  position: position.optional().describe('Prefer the move operation.'),
}
const hasChange = (v) => Object.keys(changes).some((k) => v[k] !== undefined)
const NO_CHANGE = 'nothing to change'
export const updateTask = z
  .strictObject({ ...changes, ifUpdatedAt })
  .refine(hasChange, { message: NO_CHANGE })

const place = {
  columnId: columnId
    .optional()
    .describe('Target column. Default: the one of before/after, or the current one.'),
  before: id.optional().describe('Put it just before this task.'),
  after: id.optional().describe('Put it just after this task.'),
  ifUpdatedAt,
}
const oneAnchor = (v) => !(v.before && v.after)
const ONE_ANCHOR = 'use before or after, not both'
export const moveTask = z.strictObject(place).refine(oneAnchor, { message: ONE_ANCHOR })

export const ids = z.array(id).min(1).max(500)
export const deleteTasks = z.strictObject({ ids })

export const batch = z.strictObject({
  operations: z
    .array(
      z.discriminatedUnion('op', [
        z.strictObject({ op: z.literal('create'), ...createTask.shape }),
        z
          .strictObject({ op: z.literal('update'), id, ...changes, ifUpdatedAt })
          .refine(hasChange, { message: NO_CHANGE }),
        z
          .strictObject({ op: z.literal('move'), id, ...place })
          .refine(oneAnchor, { message: ONE_ANCHOR }),
        z.strictObject({ op: z.literal('delete'), ids }),
      ])
    )
    .min(1)
    .max(100),
})

export const clearCompleted = z.strictObject({ columnId, type })

const limit = (max, byDefault) =>
  z.coerce.number().int().min(1).max(max).optional().describe(`Default ${byDefault}.`)
const cursor = z.string().max(200).optional().describe('From the previous answer, as is.')

export const listQuery = z.strictObject({
  columnId: columnId.optional(),
  type: type.optional(),
  completed: z.enum(['true', 'false']).optional(),
  q: z.string().min(1).max(200).optional().describe('Text in the title or a subtask, any case.'),
  limit: limit(200, 100),
  cursor,
})
export const syncQuery = z.strictObject({ cursor })
export const trashQuery = z.strictObject({ limit: limit(500, 100) })
export const activityQuery = z.strictObject({ limit: limit(200, 50), cursor })
export const importQuery = z.strictObject({
  dryRun: z.enum(['true', 'false']).optional().describe('true: count, write nothing.'),
})

const nextCursor = z.string().nullable().describe('Null on the last page.')
export const taskList = z.object({ items: z.array(task), nextCursor })
export const syncAnswer = z.object({
  changed: z.array(task).describe('Created, changed or restored since the cursor.'),
  ids: z
    .array(id)
    .nullable()
    .describe('Every task on the board: forget the others. Null until the last page.'),
  hasMore: z.boolean().describe('Call again at once with the new cursor.'),
  cursor: z.string(),
})
export const trashList = z.object({ items: z.array(task.extend({ deletedAt: timestamp })) })
export const deleted = z.object({ deleted: z.array(id).describe('Moved to the trash.') })
export const restored = z.object({ restored: z.array(id) })
export const activityList = z.object({
  items: z.array(
    z.object({
      id: z.number().int(),
      at: timestamp,
      channel: z.enum(['web', 'token', 'mcp']),
      tokenId: z.string().nullable(),
      tokenName: z.string().nullable(),
      client: z.string().nullable().describe('What the client says it is (X-Client header).'),
      action: z.string(),
      taskIds: z.array(id),
      count: z.number().int(),
    })
  ),
  nextCursor,
})
export const batchAnswer = z.object({
  results: z.array(z.union([task, deleted])).describe('One per operation, in order.'),
})
export const importAnswer = z.object({
  dryRun: z.boolean(),
  added: z.number().int(),
  alreadyPresent: z.number().int(),
  unreadable: z.number().int().describe('Listed as unreadable in the file: not imported.'),
})
export const meta = z.object({
  columns: z.array(z.object({ id: columnId, title: z.string() })),
  types: z.array(z.object({ id: type, title: z.string() })),
  limits: z.object({
    titleLength: z.number().int(),
    subtasks: z.number().int(),
    trashDays: z.number().int(),
    activityDays: z.number().int(),
  }),
})

const tokenFields = z.object({
  id: z.string(),
  name: z.string(),
  start: z.string().nullable().describe('First characters, to recognise it.'),
  access: z.enum(['read', 'write']),
  createdAt: timestamp,
  expiresAt: timestamp.nullable(),
  lastUsedAt: timestamp.nullable(),
})
export const tokenList = z.object({ items: z.array(tokenFields) })
export const createToken = z.strictObject({
  name: z.string().max(32).regex(/\S/, 'must hold at least one visible character'),
  access: z.enum(['read', 'write']),
  expiresInDays: z.number().int().min(1).max(365).nullable().describe('Null: never expires.'),
})
export const createdToken = tokenFields.extend({
  token: z.string().describe('The token itself. Shown once.'),
})
export const connectionList = z.object({
  items: z.array(
    z.object({
      id: z.string(),
      name: z.string().describe('What the application calls itself.'),
      host: z.string().describe('The site that vouches for it.'),
      access: z.enum(['read', 'write']),
      createdAt: timestamp,
    })
  ),
})
export const tokenParams = z.object({ id: z.string().max(64) })
export const taskParams = z.object({ id })
export const ok = z.object({ ok: z.literal(true) })
