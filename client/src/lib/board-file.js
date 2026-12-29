// Export and import of the whole board (docs/board-file.schema.json).

async function failure(res) {
  const body = await res.json().catch(() => null)
  return new Error(body?.error?.message || `The server answered an error (HTTP ${res.status}).`)
}

/** Downloads the board as a file; returns how many tasks could not be read. */
export async function exportBoard() {
  const res = await fetch('/api/v1/export', { credentials: 'include' })
  if (!res.ok) throw await failure(res)
  const text = await res.text()
  const { exportedAt, unreadable } = JSON.parse(text)
  const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }))
  const link = document.createElement('a')
  link.href = url
  link.download = `kanban-${exportedAt.slice(0, 10)}.json`
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 10_000)
  return unreadable.length
}

/** Sends a file's text; with `dryRun`, only counts what would be added. */
export async function importBoard(text, { dryRun = false } = {}) {
  const res = await fetch(`/api/v1/import${dryRun ? '?dryRun=true' : ''}`, {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: text,
  })
  if (!res.ok) throw await failure(res)
  return res.json()
}
