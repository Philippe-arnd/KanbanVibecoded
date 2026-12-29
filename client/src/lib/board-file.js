// Export and import of the whole board (docs/board-file.schema.json).
import { createKanbanApi } from './kanban-api'

const api = createKanbanApi()

/** Downloads the board as a file; returns how many tasks could not be read. */
export async function exportBoard() {
  const file = await api.exportBoard()
  const text = JSON.stringify(file, null, 2)
  const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }))
  const link = document.createElement('a')
  link.href = url
  link.download = `kanban-${file.exportedAt.slice(0, 10)}.json`
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 10_000)
  return file.unreadable.length
}

/** Sends a file's text; with `dryRun`, only counts what would be added. */
export const importBoard = (text, { dryRun = false } = {}) =>
  api.importBoard(text, dryRun ? { dryRun: 'true' } : {})
