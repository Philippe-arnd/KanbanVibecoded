// Input checks for the tasks API. The client encrypts titles, so the server
// cannot judge their content: it only bounds their type and size, and accepts
// no column it does not own (id, user_id, created_at stay server-side).

export const COLUMN_IDS = ['today', 'tomorrow', 'week', 'month', 'later']
export const TASK_TYPES = ['pro', 'perso']

// An AES ciphertext of a long title is ~1.4x the plain text plus a header:
// 4000 characters leaves room for ~2500 characters of text.
const MAX_TITLE = 4000
const MAX_SUBTASKS = 200
const MAX_SUBTASK_ID = 64

const isString = (v, max) => typeof v === 'string' && v.length <= max

function checkSubtasks(value) {
  if (!Array.isArray(value)) return 'subtasks must be an array'
  if (value.length > MAX_SUBTASKS) return `at most ${MAX_SUBTASKS} subtasks`
  for (const st of value) {
    if (!st || typeof st !== 'object' || Array.isArray(st)) return 'invalid subtask'
    const idOk =
      (typeof st.id === 'string' || typeof st.id === 'number') &&
      String(st.id).length > 0 &&
      String(st.id).length <= MAX_SUBTASK_ID
    if (!idOk) return 'invalid subtask id'
    if (!isString(st.title, MAX_TITLE)) return 'invalid subtask title'
    if (st.completed !== undefined && typeof st.completed !== 'boolean') {
      return 'invalid subtask completed'
    }
  }
  return null
}

const FIELDS = {
  title: (v) => (isString(v, MAX_TITLE) && v.length > 0 ? null : 'invalid title'),
  columnId: (v) => (COLUMN_IDS.includes(v) ? null : 'invalid columnId'),
  type: (v) => (TASK_TYPES.includes(v) ? null : 'invalid type'),
  completed: (v) => (typeof v === 'boolean' ? null : 'invalid completed'),
  position: (v) => (typeof v === 'number' && Number.isFinite(v) ? null : 'invalid position'),
  subtasks: checkSubtasks,
}

/**
 * Keeps the writable task fields of `body` and checks them.
 * `required` lists the fields a create must carry.
 * Returns `{ data }` or `{ error }`.
 */
export function pickTaskFields(body, { required = [] } = {}) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { error: 'Body must be a JSON object' }
  }
  const data = {}
  for (const [key, check] of Object.entries(FIELDS)) {
    if (body[key] === undefined) continue
    const error = check(body[key])
    if (error) return { error }
    // Subtasks: keep only the three known keys of each item.
    data[key] =
      key === 'subtasks'
        ? body.subtasks.map((st) => ({
            id: String(st.id),
            title: st.title,
            completed: st.completed === true,
          }))
        : body[key]
  }
  for (const key of required) {
    if (data[key] === undefined) return { error: `${key} is required` }
  }
  return { data }
}

/** Task ids are bigserial: a positive safe integer, or null. */
export function parseTaskId(raw) {
  if (!/^\d{1,15}$/.test(raw)) return null
  const id = Number(raw)
  return id > 0 ? id : null
}

const MAX_BATCH = 500

/** `{ ids: [1, 2] }` → `{ ids }` or `{ error }` (DELETE /api/tasks). */
export function parseIdList(body) {
  const raw = body?.ids
  if (!Array.isArray(raw) || raw.length === 0) return { error: 'ids must be a non-empty array' }
  if (raw.length > MAX_BATCH) return { error: `at most ${MAX_BATCH} ids` }
  const ids = raw.map((v) => parseTaskId(String(v)))
  if (ids.includes(null)) return { error: 'Invalid task id' }
  return { ids: [...new Set(ids)] }
}

/**
 * `{ positions: [{ id, position, columnId? }] }` (PUT /api/tasks/positions)
 * → `{ moves }` or `{ error }`.
 */
export function parsePositions(body) {
  const raw = body?.positions
  if (!Array.isArray(raw) || raw.length === 0) {
    return { error: 'positions must be a non-empty array' }
  }
  if (raw.length > MAX_BATCH) return { error: `at most ${MAX_BATCH} positions` }
  const moves = []
  for (const item of raw) {
    const id = parseTaskId(String(item?.id))
    if (id === null) return { error: 'Invalid task id' }
    const { data, error } = pickTaskFields(
      { position: item.position, columnId: item.columnId },
      { required: ['position'] }
    )
    if (error) return { error }
    moves.push({ id, ...data })
  }
  return { moves }
}
