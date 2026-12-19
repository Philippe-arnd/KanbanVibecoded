// Boot step (Dockerfile CMD, after migrate.js): encrypts any task title or
// subtask title still in clear (server/crypto.js v1 form). A safety net: the
// routes always encrypt, but a row inserted by hand or in dev without a key
// would otherwise stay readable in the database.
// Idempotent: when every row is v1 it changes nothing. Before rewriting it
// copies the rows to tasks_backup_pre_v1 (drop it once all is well, as
// migration 0001 did after the #203 deploy).
import { sql } from 'drizzle-orm'
import { adminDb } from './index.js'
import { encryptionEnabled, needsReencryption, decryptText, encryptTaskFields } from '../crypto.js'

async function run() {
  if (!adminDb) {
    console.error('[encrypt] ADMIN_DATABASE_URL is not set')
    process.exit(1)
  }
  if (!encryptionEnabled) {
    console.log('[encrypt] TASKS_ENCRYPTION_KEY not set: nothing to do')
    process.exit(0)
  }

  const { rows } = await adminDb.execute(
    sql`SELECT id, user_id, title, subtasks FROM tasks ORDER BY id`
  )
  const stale = rows.filter((r) => needsReencryption(r))
  if (stale.length === 0) {
    console.log(`[encrypt] ${rows.length} tasks, all already encrypted`)
    process.exit(0)
  }

  await adminDb.transaction(async (tx) => {
    await tx.execute(
      sql`CREATE TABLE IF NOT EXISTS tasks_backup_pre_v1 AS TABLE tasks WITH NO DATA`
    )
    // Only rows not saved yet: a second partial run keeps the first copy.
    await tx.execute(sql`
      INSERT INTO tasks_backup_pre_v1
      SELECT t.* FROM tasks t
      WHERE NOT EXISTS (SELECT 1 FROM tasks_backup_pre_v1 b WHERE b.id = t.id)
    `)
    for (const row of stale) {
      const plain = {
        title: decryptText(row.title, row.user_id),
        subtasks: Array.isArray(row.subtasks)
          ? row.subtasks.map((st) => ({ ...st, title: decryptText(st.title, row.user_id) }))
          : row.subtasks,
      }
      const enc = encryptTaskFields(plain, row.user_id)
      await tx.execute(
        sql`UPDATE tasks SET title = ${enc.title}, subtasks = ${JSON.stringify(enc.subtasks ?? [])}::jsonb WHERE id = ${row.id}`
      )
    }
  })
  console.log(
    `[encrypt] ${stale.length}/${rows.length} tasks re-encrypted (backup: tasks_backup_pre_v1)`
  )
  process.exit(0)
}

run().catch((e) => {
  console.error('[encrypt] failed, nothing was changed:', e.message)
  process.exit(1)
})
