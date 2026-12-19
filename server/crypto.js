// Task encryption at rest, on the server.
//
// Titles and subtask titles are stored as `v1:` + base64url(iv | tag | ciphertext),
// AES-256-GCM, with one key per user derived (HKDF-SHA256) from the
// TASKS_ENCRYPTION_KEY master key. The key never reaches the browser: the
// client sends and receives plain text over HTTPS.
import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto'

const PREFIX = 'v1:'
const HKDF_SALT = 'kanban-tasks-v1'
// Full 16-byte GCM tag, enforced on decrypt: a shorter one would weaken the
// authentication (a truncated tag is easier to forge).
const TAG_LENGTH = 16

function readMasterKey() {
  const raw = process.env.TASKS_ENCRYPTION_KEY
  if (!raw) return null
  const key = Buffer.from(raw, 'base64')
  if (key.length !== 32) {
    throw new Error(
      'TASKS_ENCRYPTION_KEY must be 32 bytes, base64-encoded (openssl rand -base64 32)'
    )
  }
  return key
}

const master = readMasterKey()

if (!master && process.env.NODE_ENV === 'production') {
  // Refuse to run rather than store tasks in clear.
  throw new Error('TASKS_ENCRYPTION_KEY is not set')
}
if (!master && process.env.NODE_ENV !== 'test') {
  console.warn('[crypto] TASKS_ENCRYPTION_KEY not set: tasks are stored in clear (dev only)')
}

export const encryptionEnabled = Boolean(master)

const userKeys = new Map()
function userKey(userId) {
  let key = userKeys.get(userId)
  if (!key) {
    key = Buffer.from(hkdfSync('sha256', master, HKDF_SALT, String(userId), 32))
    userKeys.set(userId, key)
  }
  return key
}

export const isV1 = (value) => typeof value === 'string' && value.startsWith(PREFIX)

/** Plain text → stored form for this user (unchanged without a master key). */
export function encryptText(plain, userId) {
  if (!master || typeof plain !== 'string' || plain === '') return plain
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', userKey(userId), iv, { authTagLength: TAG_LENGTH })
  const ciphertext = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()])
  return PREFIX + Buffer.concat([iv, cipher.getAuthTag(), ciphertext]).toString('base64url')
}

/**
 * Stored form → plain text. Anything not in the v1 form is returned as is
 * (plain text, e.g. a row written in dev without a key).
 * Throws when a v1 value does not authenticate (wrong key or tampered data).
 */
export function decryptText(value, userId) {
  if (!isV1(value)) return value
  if (!master) throw new Error('Encrypted task but TASKS_ENCRYPTION_KEY is not set')
  const data = Buffer.from(value.slice(PREFIX.length), 'base64url')
  if (data.length < 12 + TAG_LENGTH) throw new Error('Encrypted value too short')
  const decipher = createDecipheriv('aes-256-gcm', userKey(userId), data.subarray(0, 12), {
    authTagLength: TAG_LENGTH,
  })
  decipher.setAuthTag(data.subarray(12, 12 + TAG_LENGTH))
  return Buffer.concat([
    decipher.update(data.subarray(12 + TAG_LENGTH)),
    decipher.final(),
  ]).toString('utf8')
}

const mapSubtasks = (subtasks, fn) =>
  Array.isArray(subtasks) ? subtasks.map((st) => ({ ...st, title: fn(st.title) })) : subtasks

/** The writable fields of a task, with title and subtask titles encrypted. */
export function encryptTaskFields(data, userId) {
  const out = { ...data }
  if (out.title !== undefined) out.title = encryptText(out.title, userId)
  if (out.subtasks !== undefined)
    out.subtasks = mapSubtasks(out.subtasks, (t) => encryptText(t, userId))
  return out
}

/** A task row as the API returns it: title and subtask titles in clear. */
export function decryptTask(task, userId) {
  return {
    ...task,
    title: decryptText(task.title, userId),
    subtasks: mapSubtasks(task.subtasks, (t) => decryptText(t, userId)),
  }
}

/** True when a row still holds a value that is not in the v1 form. */
export function needsReencryption(task) {
  const stale = (v) => typeof v === 'string' && v !== '' && !isV1(v)
  return (
    stale(task.title) ||
    (Array.isArray(task.subtasks) && task.subtasks.some((st) => stale(st?.title)))
  )
}
