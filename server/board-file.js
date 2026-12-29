// The export file: one JSON document holding a whole board, in clear, readable
// without the app. Documented by docs/board-file.schema.json (generated from
// the schema below by `npm run docs:generate`).
//
// Compatibility rule: a newer app always reads older versions. A change that
// older apps would misread gets a new FILE_VERSION, and parseBoardFile upgrades
// the older shapes. Optional additions keep the version.
import { z } from 'zod'
import { decryptTask } from './crypto.js'
import { COLUMN_IDS, TASK_TYPES, MAX_TITLE, MAX_SUBTASKS, MAX_SUBTASK_ID } from './validation.js'

export const FILE_FORMAT = 'kanban-export'
export const FILE_VERSION = 1

const subtask = z.object({
  id: z.string().min(1).max(MAX_SUBTASK_ID),
  title: z.string().max(MAX_TITLE),
  completed: z.boolean(),
})

const place = {
  id: z.uuid().describe('Stable identity of the task: importing it twice adds it once.'),
  columnId: z.enum(COLUMN_IDS).describe('A label, not a date: tasks never move by themselves.'),
  type: z.enum(TASK_TYPES).describe('The board: pro (work) or perso (personal).'),
  completed: z.boolean(),
  position: z.number().describe('Order within a column, ascending.'),
  createdAt: z.iso.datetime().nullable().describe('UTC. Null when it was never recorded.'),
}

export const boardFileSchema = z
  .object({
    format: z.literal(FILE_FORMAT),
    version: z.literal(FILE_VERSION),
    exportedAt: z.iso.datetime(),
    appVersion: z.string().max(64).describe('Commit of the app that wrote the file.'),
    // Empty titles are allowed here, unlike in the API: old boards hold some.
    tasks: z.array(
      z.object({
        ...place,
        title: z.string().max(MAX_TITLE),
        subtasks: z.array(subtask).max(MAX_SUBTASKS),
      })
    ),
    unreadable: z
      .array(z.object(place))
      .describe('Tasks the server could not decrypt. Listed, never imported.'),
  })
  .describe('A Kanban board exported by the app. Tasks in the trash are not included.')

// Old rows may hold null in these columns: the file never does.
const placeOf = (row) => ({
  id: row.uid,
  columnId: row.columnId,
  type: row.type ?? 'pro',
  completed: row.completed ?? false,
  position: row.position,
  createdAt: row.createdAt?.toISOString() ?? null,
})

/** Task rows (as stored) → the export file. `onUnreadable(row, error)` reports. */
export function buildBoardFile(rows, userId, { appVersion, onUnreadable } = {}) {
  const tasks = []
  const unreadable = []
  for (const row of rows) {
    let clear
    try {
      clear = decryptTask(row, userId)
    } catch (e) {
      onUnreadable?.(row, e)
      unreadable.push(placeOf(row))
      continue
    }
    const { id, ...rest } = placeOf(row)
    tasks.push({
      id,
      title: clear.title,
      ...rest,
      subtasks: (Array.isArray(clear.subtasks) ? clear.subtasks : []).map((st) => ({
        id: String(st.id),
        title: st.title ?? '',
        completed: st.completed === true,
      })),
    })
  }
  return {
    format: FILE_FORMAT,
    version: FILE_VERSION,
    exportedAt: new Date().toISOString(),
    appVersion: appVersion || 'dev',
    tasks,
    unreadable,
  }
}

// ['tasks', 3, 'title'] → 'tasks[3].title'
const pathOf = (path) =>
  path.reduce(
    (out, key) => (typeof key === 'number' ? `${out}[${key}]` : out ? `${out}.${key}` : key),
    ''
  )

/** Parsed JSON → `{ file }` or `{ error }`, naming the first wrong item. */
export function parseBoardFile(json) {
  if (json?.format !== FILE_FORMAT) {
    return { error: 'This is not a Kanban export file ("format" is not "kanban-export").' }
  }
  if (Number.isInteger(json.version) && json.version > FILE_VERSION) {
    return {
      error: `This file has version ${json.version}, this app reads up to ${FILE_VERSION}. Update the app first.`,
    }
  }
  const result = boardFileSchema.safeParse(json)
  if (!result.success) {
    const [issue] = result.error.issues
    return { error: `${pathOf(issue.path) || 'file'}: ${issue.message}` }
  }
  const seen = new Map()
  for (const [i, task] of result.data.tasks.entries()) {
    const id = task.id.toLowerCase()
    if (seen.has(id)) return { error: `tasks[${i}].id: same id as tasks[${seen.get(id)}]` }
    seen.set(id, i)
  }
  return { file: result.data }
}
