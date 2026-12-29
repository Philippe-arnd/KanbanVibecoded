// Integration test (node:test, real Postgres, run in CI with test-rls.js):
// server/db/encrypt-tasks.js encrypts values still in clear and keeps a backup;
// so it does when the admin role is not a superuser (managed databases);
// server/db/migrate.js is idempotent on a database that already has the tables.
import { describe, it, before, after } from 'node:test'
import assert from 'node:assert'
import { execFileSync, spawnSync } from 'node:child_process'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import pg from 'pg'

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '../..')
const MASTER = Buffer.alloc(32, 7).toString('base64')
const USER = 'test-user-encrypt'

const env = {
  ...process.env,
  NODE_ENV: 'production',
  TASKS_ENCRYPTION_KEY: MASTER,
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
      ['first title', '', USER, JSON.stringify([{ id: 'a', title: 'first sub', completed: false }])]
    )
  })

  after(async () => {
    await admin.query('DELETE FROM tasks WHERE user_id = $1', [USER])
    await admin.query('DELETE FROM "user" WHERE id = $1', [USER])
    await admin.query('DROP TABLE IF EXISTS tasks_backup_pre_v1')
  })

  it('migrate.js is a no-op on an up-to-date database', () => {
    assert.match(runScript('server/db/migrate.js'), /up to date/)
    assert.match(runScript('server/db/migrate.js'), /up to date/)
  })

  it('encrypts values in clear and backs them up', async () => {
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
    assert.strictEqual(decryptText(rows[0].title, USER), 'first title')
    assert.strictEqual(decryptText(rows[0].subtasks[0].title, USER), 'first sub')
    assert.strictEqual(decryptText(rows[1].title, USER), 'plain title')
  })

  it('is idempotent', () => {
    assert.match(runScript('server/db/encrypt-tasks.js'), /all already encrypted/)
  })
})

// What many managed databases give: a role that may create roles and owns its
// database, but is neither superuser nor BYPASSRLS.
describe('managed database: the admin role cannot bypass RLS', () => {
  const DB = 'kanban_managed'
  const url = (role) => {
    const u = new URL(process.env.ADMIN_DATABASE_URL)
    Object.assign(u, { username: role, password: 'managed-pw', pathname: `/${DB}` })
    return u.href
  }
  const drop = async () => {
    // Not WITH (FORCE): it can cut a pool that is still closing, which fails the run.
    // Postgres waits a few seconds for the last connections to go.
    await admin.query(`DROP DATABASE IF EXISTS ${DB}`)
    await admin.query('DROP ROLE IF EXISTS managed_app')
    await admin.query('DROP ROLE IF EXISTS managed_owner')
  }
  const run = (file, extra = {}) => {
    const urls = { DATABASE_URL: url('managed_app'), ADMIN_DATABASE_URL: url('managed_owner') }
    const r = spawnSync('node', [path.join(root, file)], {
      env: { ...env, ...urls, ...extra },
      cwd: root,
      encoding: 'utf8',
    })
    return { code: r.status, out: r.stdout + r.stderr }
  }
  const succeed = (file) => {
    const { code, out } = run(file)
    assert.strictEqual(code, 0, out)
    return out
  }
  let owner
  let app

  before(async () => {
    await drop()
    await admin.query(`CREATE ROLE managed_owner LOGIN CREATEROLE PASSWORD 'managed-pw'`)
    await admin.query(`CREATE DATABASE ${DB} OWNER managed_owner`)
    owner = new pg.Pool({ connectionString: url('managed_owner') })
    app = new pg.Pool({ connectionString: url('managed_app') })
  })

  after(async () => {
    await owner?.end()
    await app?.end()
    await drop()
    await admin.end()
  })

  it('starts, and encrypts what is in clear', async () => {
    succeed('server/db/migrate.js')
    assert.match(succeed('server/db/apply-rls.js'), /owner exempted/)
    await owner.query(
      `INSERT INTO "user" (id, name, email, email_verified, created_at, updated_at)
       VALUES ('m', 'M', 'm@example.com', true, now(), now())`
    )
    await owner.query(`INSERT INTO tasks (title, user_id, position) VALUES ('in clear', 'm', 1)`)
    assert.match(succeed('server/db/encrypt-tasks.js'), /1\/1 tasks re-encrypted/)
    const { rows } = await owner.query('SELECT title FROM tasks')
    assert.ok(rows[0].title.startsWith('v1:'))
  })

  it('still isolates the app role, and hides the backup from it', async () => {
    succeed('server/db/apply-rls.js') // as on the next start: grants cover the backup too
    assert.strictEqual((await app.query('SELECT * FROM tasks')).rowCount, 0)
    assert.strictEqual((await app.query('SELECT * FROM tasks_backup_pre_v1')).rowCount, 0)
  })

  it('refuses the wrong key', () => {
    const { code, out } = run('server/db/encrypt-tasks.js', {
      TASKS_ENCRYPTION_KEY: Buffer.alloc(32, 9).toString('base64'),
    })
    assert.strictEqual(code, 1)
    assert.match(out, /wrong key/)
  })

  it('refuses a single role for both connections, rather than checking nothing', () => {
    const single = { DATABASE_URL: url('managed_owner') }
    assert.strictEqual(run('server/db/apply-rls.js', single).code, 0)
    const { code, out } = run('server/db/encrypt-tasks.js', single)
    assert.strictEqual(code, 1)
    assert.match(out, /cannot read the tasks/)
  })
})
