// Checks a restored database (called by scripts/restore-test.sh): the tables and
// their row level security are there, and TASKS_ENCRYPTION_KEY opens every task.
// Prints counts only, never a title or an email.
import pg from 'pg'
import { decryptTask, encryptionEnabled, needsReencryption } from '../server/crypto.js'

const fail = (message) => {
  console.error(`RESTORE TEST FAILED: ${message}`)
  process.exit(1)
}
if (!encryptionEnabled) fail('TASKS_ENCRYPTION_KEY is not set.')

const client = new pg.Client({ connectionString: process.env.RESTORED_DATABASE_URL })
try {
  await client.connect()
  const { rows: tables } = await client.query(
    `SELECT c.relname AS name, c.relrowsecurity AND c.relforcerowsecurity AS rls,
            (SELECT count(*)::int FROM pg_policies p
             WHERE p.schemaname = 'public' AND p.tablename = c.relname) AS policies
     FROM pg_class c WHERE c.relnamespace = 'public'::regnamespace AND c.relkind = 'r'`
  )
  const table = (name) => tables.find((t) => t.name === name)
  for (const name of ['user', 'account', 'tasks']) {
    if (!table(name)) fail(`table "${name}" is missing.`)
  }
  // "activity" is absent from dumps older than 2026-12-29
  for (const t of [table('tasks'), table('activity')].filter(Boolean)) {
    if (!t.rls || t.policies === 0) fail(`row level security is missing on "${t.name}".`)
  }

  const { rows: tasks } = await client.query('SELECT user_id, title, subtasks FROM tasks')
  const { rows: users } = await client.query('SELECT count(*)::int AS n FROM "user"')
  if (users[0].n === 0) fail('there is no account in it.')
  if (tasks.length === 0) fail('there is no task in it.')
  let unreadable = 0
  let clear = 0
  for (const task of tasks) {
    if (needsReencryption(task)) clear++
    try {
      decryptTask(task, task.user_id)
    } catch {
      unreadable++
    }
  }
  if (unreadable > 0) {
    fail(`${unreadable} of ${tasks.length} tasks do not open with this TASKS_ENCRYPTION_KEY.`)
  }
  if (clear > 0) fail(`${clear} of ${tasks.length} tasks are not encrypted.`)
  console.log(`Restored: ${users[0].n} accounts, ${tasks.length} tasks, all readable with the key.`)
} catch (e) {
  fail(e.message)
} finally {
  await client.end().catch(() => {})
}
