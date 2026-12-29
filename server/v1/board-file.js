import express from 'express'
import { asc, eq } from 'drizzle-orm'
import { withRLS } from '../db/index.js'
import { tasks } from '../db/schema.js'
import { encryptTaskFields } from '../crypto.js'
import { lensCapture } from '../openlens.js'
import { buildBoardFile, parseBoardFile } from '../board-file.js'
import { ApiError } from './errors.js'

// Far above any real board (about 100,000 short tasks), and still bounded.
export const IMPORT_LIMIT = '25mb'
// Rows per INSERT: Postgres takes at most 65,535 parameters per statement.
const CHUNK = 1000

export const boardFileRoutes = express.Router()

boardFileRoutes.get('/export', async (req, res) => {
  const rows = await withRLS(req.user.id, (tx) =>
    tx
      .select()
      .from(tasks)
      .where(eq(tasks.userId, req.user.id))
      .orderBy(asc(tasks.position), asc(tasks.uid))
  )
  const file = buildBoardFile(rows, req.user.id, {
    appVersion: (process.env.SOURCE_COMMIT || '').slice(0, 7),
    onUnreadable: (row, e) => {
      console.error(`Export: task ${row.id} does not decrypt`, e.message)
      lensCapture(e, req)
    },
  })
  res.attachment(`kanban-${file.exportedAt.slice(0, 10)}.json`)
  res.type('json').send(JSON.stringify(file, null, 2))
})

// Adds the file's tasks to the board, all or nothing. A task already there
// (same uid) is left as it is: an import never replaces or deletes.
// ?dryRun=true answers the same counts and writes nothing.
boardFileRoutes.post('/import', express.json({ limit: IMPORT_LIMIT }), async (req, res) => {
  const { file, error } = parseBoardFile(req.body)
  if (error) throw new ApiError(400, 'invalid_file', error)
  const dryRun = req.query.dryRun === 'true'
  const userId = req.user.id

  const added = await withRLS(userId, async (tx) => {
    if (dryRun) {
      const rows = await tx.select({ uid: tasks.uid }).from(tasks).where(eq(tasks.userId, userId))
      const present = new Set(rows.map((r) => r.uid))
      return file.tasks.filter((t) => !present.has(t.id.toLowerCase())).length
    }
    let count = 0
    for (let i = 0; i < file.tasks.length; i += CHUNK) {
      const values = file.tasks.slice(i, i + CHUNK).map(({ id, createdAt, ...task }) => ({
        ...encryptTaskFields(task, userId),
        uid: id,
        userId,
        createdAt: createdAt && new Date(createdAt),
      }))
      const rows = await tx
        .insert(tasks)
        .values(values)
        .onConflictDoNothing({ target: [tasks.userId, tasks.uid] })
        .returning({ id: tasks.id })
      count += rows.length
    }
    return count
  })
  res.json({
    dryRun,
    added,
    alreadyPresent: file.tasks.length - added,
    unreadable: file.unreadable.length,
  })
})
