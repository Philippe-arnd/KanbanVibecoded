import React, { useCallback, useEffect, useState } from 'react'
import { History, Undo2 } from 'lucide-react'
import { Button, Dialog } from './Dialog'
import { createKanbanApi } from '../lib/kanban-api'
import { lensTrack } from '../openlens.js'
import { settleWork } from '../utils/pendingWork'

const api = createKanbanApi()
const when = (iso) =>
  new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })

const ACTIONS = {
  create: 'added',
  update: 'edited',
  move: 'moved',
  delete: 'deleted',
  clear_completed: 'cleared',
  restore: 'restored',
  import: 'imported',
}
const UNDOABLE = new Set(['delete', 'clear_completed'])
const plural = (n) => `${n} task${n === 1 ? '' : 's'}`

function who({ channel, tokenName, client }) {
  if (channel === 'web') return 'You'
  return [tokenName, client && `(${client})`].filter(Boolean).join(' ') || 'A token'
}

// "Trash and activity": what was deleted, by whom, and how to get it back.
export function HistoryDialog({ onClose, onRestored }) {
  const [trash, setTrash] = useState(null)
  const [activity, setActivity] = useState([])
  const [cursor, setCursor] = useState(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    const [deleted, log] = await Promise.all([api.listTrash({ limit: 500 }), api.listActivity()])
    setTrash(deleted.items)
    setActivity(log.items)
    setCursor(log.nextCursor)
  }, [])
  const act = async (action) => {
    setBusy(true)
    setError('')
    try {
      await action()
    } catch (e) {
      setError(e.message)
    } finally {
      setBusy(false)
    }
  }
  useEffect(() => {
    // Deletions still waiting for their undo delay go first, to be listed.
    settleWork(3000)
      .then(load)
      .catch((e) => setError(e.message))
  }, [load])

  const restore = (ids) =>
    act(async () => {
      for (let i = 0; i < ids.length; i += 500) {
        await api.restoreTasks({ ids: ids.slice(i, i + 500) })
      }
      lensTrack('tasks_restored')
      onRestored()
      await load()
    })

  const more = () =>
    act(async () => {
      const page = await api.listActivity({ cursor })
      setActivity((list) => [...list, ...page.items])
      setCursor(page.nextCursor)
    })

  const inTrash = new Set(trash?.map((t) => t.id))

  return (
    <Dialog
      title="Trash and activity"
      Icon={History}
      color="bg-[#FFC8A2]"
      onClose={onClose}
      feature="trash"
    >
      {error && (
        <p role="alert" className="text-red-700 font-bold text-sm">
          {error}
        </p>
      )}
      <section className="space-y-3 text-sm">
        <h3 className="font-bold text-base">Trash</h3>
        <p>Deleted tasks stay here for 30 days.</p>
        {trash?.length === 0 && <p className="text-black/60">The trash is empty.</p>}
        <ul className="space-y-2">
          {trash?.map((t) => (
            <li key={t.id} className="flex items-center gap-3 bg-white border-2 border-black p-2">
              <div className="flex-1 min-w-0">
                <p className="font-bold break-words">{t.title}</p>
                <p className="text-black/70">Deleted {when(t.deletedAt)}</p>
              </div>
              <Button onClick={() => restore([t.id])} disabled={busy} data-feature="trash">
                Restore
              </Button>
            </li>
          ))}
        </ul>
      </section>

      <section className="space-y-3 text-sm border-t-2 border-black pt-4">
        <h3 className="font-bold text-base">Activity</h3>
        <p>What you, your scripts and your agents changed in the last 90 days.</p>
        <ul className="divide-y-2 divide-black/10">
          {activity.map((a) => {
            const lost = UNDOABLE.has(a.action) ? a.taskIds.filter((id) => inTrash.has(id)) : []
            return (
              <li key={a.id} className="py-2 flex items-center gap-3">
                <div className="flex-1 min-w-0">
                  <p className="break-words">
                    <strong>{who(a)}</strong> {ACTIONS[a.action] ?? a.action} {plural(a.count)}
                  </p>
                  <p className="text-black/60">{when(a.at)}</p>
                </div>
                {lost.length > 0 && (
                  <Button onClick={() => restore(lost)} disabled={busy} data-feature="trash">
                    <Undo2 size={16} aria-hidden="true" /> Undo
                  </Button>
                )}
              </li>
            )
          })}
        </ul>
        {cursor && (
          <Button onClick={more} disabled={busy} color="bg-white">
            Show more
          </Button>
        )}
      </section>
    </Dialog>
  )
}
