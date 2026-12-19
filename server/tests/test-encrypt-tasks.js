// Integration test (node:test, real Postgres, run in CI with test-rls.js):
// server/db/encrypt-tasks.js rewrites old values to v1 and keeps a backup;
// server/db/migrate.js is idempotent on a database that already has the tables.
import { describe, it, before, after } from 'node:test'
import assert from 'node:assert'
import { execFileSync } from 'node:child_process'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import pg from 'pg'
import AES from 'crypto-js/aes.js'

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '../..')
const MASTER = Buffer.alloc(32, 7).toString('base64')
const LEGACY = 'legacy-test-key'
const USER = 'test-user-encrypt'

const env = {
  ...process.env,
  NODE_ENV: 'production',
  TASKS_ENCRYPTION_KEY: MASTER,
  LEGACY_ENCRYPTION_KEY: LEGACY,
  BETTER_AUTH_SECRET: process.env.BETTER_AUTH_SECRET || 'x'.repeat(40),
}
const runScript = (file) =>
  execFileSync('node', [path.join(root, file)], { env, cwd: root, encoding: 'utf8' })

const admin = new pg.Pool({ connectionString: process.env.ADMIN_DATABASE_URL })

describe('encrypt-tasks.js and migrate.js', () => {
  before(async () => {
    await admin.query('DROP TABLE IF EXISTS tasks_backup_pre_v1')
    await admin.query('DELETE FROM tasks WHERE user_id = $1', [USER])
    await admin.query('DELETE FROM "user" WHERE id = $1', [USER])
    await admin.query(
      `INSERT INTO "user" (id, name, email, email_verified, created_at, updated_at)
       VALUES ($1, 'Enc', 'enc@example.com', true, now(), now())`,
      [USER]
    )
    await admin.query(
      `INSERT INTO tasks (title, user_id, position, subtasks) VALUES
       ($1, $3, 1, $4::jsonb),
       ('plain title', $3, 2, '[]'::jsonb),
       ($2, $3, 3, '[]'::jsonb)`,
      [
        AES.encrypt('legacy title', LEGACY).toString(),
        '',
        USER,
        JSON.stringify([
          { id: 'a', title: AES.encrypt('legacy sub', LEGACY).toString(), completed: false },
        ]),
      ]
    )
  })

  after(async () => {
    await admin.query('DELETE FROM tasks WHERE user_id = $1', [USER])
    await admin.query('DELETE FROM "user" WHERE id = $1', [USER])
    await admin.query('DROP TABLE IF EXISTS tasks_backup_pre_v1')
    await admin.end()
  })

  it('migrate.js is a no-op on an up-to-date database', () => {
    assert.match(runScript('server/db/migrate.js'), /up to date/)
    assert.match(runScript('server/db/migrate.js'), /up to date/)
  })

  it('rewrites old values to v1 and backs them up', async () => {
    const out = runScript('server/db/encrypt-tasks.js')
    assert.match(out, /re-encrypted/)

    const { rows } = await admin.query(
      'SELECT title, subtasks FROM tasks WHERE user_id = $1 ORDER BY position',
      [USER]
    )
    assert.ok(rows[0].title.startsWith('v1:'))
    assert.ok(rows[0].subtasks[0].title.startsWith('v1:'))
    assert.ok(rows[1].title.startsWith('v1:'))
    assert.strictEqual(rows[2].title, '') // empty stays empty

    const backup = await admin.query(
      'SELECT title FROM tasks_backup_pre_v1 WHERE user_id = $1 ORDER BY position',
      [USER]
    )
    assert.strictEqual(backup.rows[1].title, 'plain title')
  })

  it('decrypts back to the original text', async () => {
    process.env.TASKS_ENCRYPTION_KEY = MASTER
    const { decryptText } = await import('../crypto.js')
    const { rows } = await admin.query(
      'SELECT title, subtasks FROM tasks WHERE user_id = $1 ORDER BY position',
      [USER]
    )
    assert.strictEqual(decryptText(rows[0].title, USER), 'legacy title')
    assert.strictEqual(decryptText(rows[0].subtasks[0].title, USER), 'legacy sub')
    assert.strictEqual(decryptText(rows[1].title, USER), 'plain title')
  })

  it('is idempotent', () => {
    assert.match(runScript('server/db/encrypt-tasks.js'), /all already encrypted/)
  })
})
