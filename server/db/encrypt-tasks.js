// Boot step (Dockerfile CMD, after migrate.js): encrypts any task title or
// subtask title still in clear (server/crypto.js v1 form). A safety net: the
// routes always encrypt, but a row inserted by hand or in dev without a key
// would otherwise stay readable in the database.
// Idempotent: when every row is v1 it changes nothing. Before rewriting it
// copies the rows to tasks_backup_pre_v1 (drop it once all is well, as
// migration 0001 did after the #203 deploy).
import { sql } from 'drizzle-orm'
import { adminDb } from './index.js'
import {
  encryptionEnabled,
  isV1,
  needsReencryption,
  decryptText,
  encryptTaskFields,
} from '../crypto.js'

async function run() {
  if (!adminDb) {
    console.error('[encrypt] ADMIN_DATABASE_URL is not set')
    process.exit(1)
  }
  if (!encryptionEnabled) {
    console.log('[encrypt] TASKS_ENCRYPTION_KEY not set: nothing to do')
    process.exit(0)
  }

  // Under RLS the admin role would see no task, and both checks below would pass
  // on an empty list (apply-rls.js, letOwnerRead).
  const { rows: rls } = await adminDb.execute(sql`SELECT row_security_active('tasks') AS blind`)
  if (rls[0].blind) {
    console.error(
      '[encrypt] The role of ADMIN_DATABASE_URL cannot read the tasks: row level security applies to it. ' +
        'Use a separate, restricted role in DATABASE_URL, and the owner of the tables in ADMIN_DATABASE_URL. ' +
        'See docs/self-hosting.md, "A managed database".'
    )
    process.exit(1)
  }

  const { rows } = await adminDb.execute(
    sql`SELECT id, user_id, title, subtasks FROM tasks ORDER BY id`
  )

  // Wrong key guard: a well-formed but different TASKS_ENCRYPTION_KEY would
  // let the container start, show every task as unreadable and encrypt new
  // ones with that key. Failing here stops the boot, so a rolling update
  // keeps the previous container.
  const encrypted = rows.filter((r) => isV1(r.title)).slice(0, 20)
  const undecryptable = encrypted.filter((r) => {
    try {
      decryptText(r.title, r.user_id)
      return false
    } catch {
      return true
    }
  })
  if (encrypted.length > 0 && undecryptable.length === encrypted.length) {
    console.error(
      `[encrypt] TASKS_ENCRYPTION_KEY does not decrypt any of ${encrypted.length} stored tasks: wrong key, refusing to start`
    )
    process.exit(1)
  }

  const stale = rows.filter((r) => needsReencryption(r))
  if (stale.length === 0) {
    console.log(`[encrypt] ${rows.length} tasks, all already encrypted`)
    process.exit(0)
  }

  await adminDb.transaction(async (tx) => {
    await tx.execute(
      sql`CREATE TABLE IF NOT EXISTS tasks_backup_pre_v1 AS TABLE tasks WITH NO DATA`
    )
    // It holds titles in clear: RLS on with no policy, so only its owner
    // (the admin role) reads it, not DATABASE_URL's role, which apply-rls.js
    // grants on every table.
    await tx.execute(sql`ALTER TABLE tasks_backup_pre_v1 ENABLE ROW LEVEL SECURITY`)
    // Only rows not saved yet: a second partial run keeps the first copy.
    await tx.execute(sql`
      INSERT INTO tasks_backup_pre_v1
      SELECT t.* FROM tasks t
      WHERE NOT EXISTS (SELECT 1 FROM tasks_backup_pre_v1 b WHERE b.id = t.id)
    `)
    // Re-read under lock: during a rolling update the previous container may
    // have written these rows since the first read.
    const { rows: locked } = await tx.execute(
      sql`SELECT id, user_id, title, subtasks FROM tasks ORDER BY id FOR UPDATE`
    )
    for (const row of locked.filter((r) => needsReencryption(r))) {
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
