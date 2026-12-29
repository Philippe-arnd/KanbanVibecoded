import { and, desc, eq } from 'drizzle-orm'
import { auth } from '../auth.js'
import { db } from '../db/index.js'
import { apikey } from '../db/schema.js'
import { ApiError } from './errors.js'

const MAX_TOKENS = 20
const DAY = 24 * 60 * 60

function toToken(row) {
  const permissions =
    typeof row.permissions === 'string' ? JSON.parse(row.permissions) : row.permissions
  return {
    id: row.id,
    name: row.name,
    start: row.start,
    access: permissions?.tasks?.includes('write') ? 'write' : 'read',
    createdAt: row.createdAt.toISOString(),
    expiresAt: row.expiresAt?.toISOString() ?? null,
    lastUsedAt: row.lastRequest?.toISOString() ?? null,
  }
}

export async function listTokens(userId) {
  const rows = await db
    .select()
    .from(apikey)
    .where(eq(apikey.referenceId, userId))
    .orderBy(desc(apikey.createdAt))
  return { items: rows.map(toToken) }
}

export async function createToken(userId, { name, access, expiresInDays }) {
  const { items } = await listTokens(userId)
  if (items.length >= MAX_TOKENS) {
    throw new ApiError(409, 'too_many_tokens', `At most ${MAX_TOKENS} tokens: revoke one first.`)
  }
  const { key, ...row } = await auth.api.createApiKey({
    body: {
      userId,
      name: name.trim(),
      permissions: { tasks: access === 'write' ? ['read', 'write'] : ['read'] },
      expiresIn: expiresInDays === null ? null : expiresInDays * DAY,
    },
  })
  return { ...toToken(row), token: key }
}

export async function revokeToken(userId, id) {
  const rows = await db
    .delete(apikey)
    .where(and(eq(apikey.referenceId, userId), eq(apikey.id, id)))
    .returning({ id: apikey.id })
  if (rows.length === 0) throw new ApiError(404, 'not_found', 'No such token.')
  return { ok: true }
}
