import { drizzle } from 'drizzle-orm/node-postgres'
import { sql } from 'drizzle-orm'
import pg from 'pg'
import * as schema from './schema.js'
import { lens } from '../openlens.js'
import dotenv from 'dotenv'

dotenv.config()

const adminUrl = process.env.ADMIN_DATABASE_URL
const standardUrl = process.env.DATABASE_URL

// The database user of a connection string, never its password.
const userOf = (url) => {
  if (!url) return 'not set'
  const match = url.match(/^postgres(?:ql)?:\/\/([^:@/]+)/)
  return match ? match[1] : 'unparsable URL'
}

console.log(`[DB] standard user: ${userOf(standardUrl)}, admin user: ${userOf(adminUrl)}`)
if (adminUrl && adminUrl === standardUrl) {
  console.warn('[DB] ADMIN_DATABASE_URL equals DATABASE_URL: RLS is only as strong as that role')
}

const poolOptions = {
  max: Number(process.env.DB_POOL_MAX) || 10,
  idleTimeoutMillis: 30_000,
  connectionTimeoutMillis: 5_000,
}

// Standard connection: RLS enforced, used by every task route.
const pool = new pg.Pool({ connectionString: standardUrl, ...poolOptions })
// An idle client that loses its connection (Postgres restart) emits 'error':
// without a listener that crashes the process.
pool.on('error', (e) => console.error('[DB] idle client error', e.message))
// OpenLens: queries, their time and the wait for a connection per route
// (counts only, never the SQL). No-op without OpenLens or under tests.
lens?.instrumentPg(pool)
export const db = drizzle(pool, { schema })

// Admin connection: migrations, RLS policies and the seed only. Never falls back
// to DATABASE_URL, so apply-rls.js fails loudly when it is missing.
const adminPool = adminUrl ? new pg.Pool({ connectionString: adminUrl, max: 2 }) : null
if (adminPool) {
  adminPool.on('error', (e) => console.error('[DB] admin idle client error', e.message))
  lens?.instrumentPg(adminPool)
}
export const adminDb = adminPool ? drizzle(adminPool, { schema }) : null

// Health probe: one round trip on the app's own pool (its role and password),
// bounded so a hung database fails the check instead of hanging it.
export async function pingDb(timeoutMs = 2000) {
  let timer
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error('database ping timed out')), timeoutMs)
  })
  try {
    await Promise.race([pool.query('SELECT 1'), timeout])
  } finally {
    clearTimeout(timer)
  }
}

export async function withRLS(userId, callback) {
  return await db.transaction(async (tx) => {
    await tx.execute(sql`SELECT set_config('app.current_user_id', ${userId}, true)`)
    return await callback(tx)
  })
}

export async function closeDb() {
  await Promise.allSettled([pool.end(), adminPool?.end()])
}
