// A database made by `drizzle-kit push` (CI, old installs) already has the
// whole schema when migrate.js runs every migration after the baseline: each of
// them must pass on a database that already has what it creates.
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { readMigrationFiles } from 'drizzle-orm/migrator'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { startMemoryDb } from '../../scripts/memory-db.js'

const migrationsFolder = path.join(path.dirname(fileURLToPath(import.meta.url)), '../drizzle')
const [, ...afterBaseline] = readMigrationFiles({ migrationsFolder })

describe('migrations', () => {
  let db
  beforeAll(async () => {
    db = await startMemoryDb() // every migration already applied
  })
  afterAll(() => db.stop())

  it.each(afterBaseline.map((m, i) => [i + 1, m]))(
    'migration %i can run again on an up-to-date schema',
    async (_, migration) => {
      for (const statement of migration.sql) {
        await expect(db.pg.exec(statement), statement).resolves.toBeDefined()
      }
    }
  )
})
