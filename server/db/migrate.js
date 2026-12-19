// Boot step (Dockerfile CMD) and CI: applies the versioned migrations of
// server/drizzle (written by `npm run db:generate` from schema.js).
//
// Databases created before migrations were versioned (by `drizzle-kit push`)
// already have the baseline's tables: the baseline is then recorded as applied
// instead of run, and only the migrations after it are executed.
import { sql } from 'drizzle-orm'
import { migrate } from 'drizzle-orm/node-postgres/migrator'
import { readMigrationFiles } from 'drizzle-orm/migrator'
import path from 'path'
import { fileURLToPath } from 'url'
import { adminDb } from './index.js'

const migrationsFolder = path.join(path.dirname(fileURLToPath(import.meta.url)), '../drizzle')

async function baselineExistingDatabase() {
  const [baseline] = readMigrationFiles({ migrationsFolder })
  const { rows } = await adminDb.execute(sql`SELECT to_regclass('public.tasks') AS t`)
  if (!rows[0].t) return // fresh database: the baseline runs normally

  await adminDb.execute(sql`CREATE SCHEMA IF NOT EXISTS drizzle`)
  await adminDb.execute(sql`
    CREATE TABLE IF NOT EXISTS drizzle.__drizzle_migrations (
      id SERIAL PRIMARY KEY, hash text NOT NULL, created_at bigint
    )`)
  const { rows: done } = await adminDb.execute(
    sql`SELECT 1 FROM drizzle.__drizzle_migrations WHERE created_at >= ${baseline.folderMillis} LIMIT 1`
  )
  if (done.length === 0) {
    await adminDb.execute(
      sql`INSERT INTO drizzle.__drizzle_migrations (hash, created_at) VALUES (${baseline.hash}, ${baseline.folderMillis})`
    )
    console.log('[migrate] existing database: baseline recorded as applied')
  }
}

async function run() {
  if (!adminDb) {
    console.error('[migrate] ADMIN_DATABASE_URL is not set')
    process.exit(1)
  }
  await baselineExistingDatabase()
  await migrate(adminDb, { migrationsFolder })
  console.log('[migrate] database is up to date')
  process.exit(0)
}

run().catch((e) => {
  console.error('[migrate] failed:', e.message)
  process.exit(1)
})
