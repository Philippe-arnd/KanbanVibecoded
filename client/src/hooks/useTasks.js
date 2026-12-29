import { useState, useEffect, useLayoutEffect, useTransition, useCallback, useRef } from 'react'
import { computeMove } from '../utils/positions'
import { lensTrack } from '../openlens.js'
import { FLUSH_EVENT, trackWork } from '../utils/pendingWork'

const API_URL = '/api'
// Edits in the details modal are saved this long after the last keystroke,
// not once per keystroke.
export const SAVE_DELAY_MS = 600
// A deletion is sent this long after the click, so it can be undone.
export const UNDO_DELAY_MS = 5000

// Titles travel in clear over HTTPS: the server encrypts them at rest
// (server/crypto.js), with a key the browser never sees.
const normalize = (task) => ({ ...task, subtasks: task.subtasks || [] })

const subtasksBody = (subtasks) =>
  (subtasks || []).map((st) => ({ id: st.id, title: st.title, completed: !!st.completed }))

// fetch() only rejects on network errors: an HTTP error must throw too, so the
// optimistic update is undone.
// Browsers refuse keepalive requests above 64 KB: a larger body goes as a
// normal request (it may not finish if the page is closing, but it is not dropped).
const KEEPALIVE_MAX = 60_000

async function request(path, { method = 'GET', body, keepalive } = {}) {
  const json = body ? JSON.stringify(body) : undefined
  const res = await fetch(`${API_URL}${path}`, {
    method,
    credentials: 'include',
    keepalive: keepalive && (json?.length ?? 0) <= KEEPALIVE_MAX,
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: json,
  })
  if (!res.ok) throw new Error(`${method} ${path}: HTTP ${res.status}`)
  return res.json()
}

// Writes are tracked: the update banner waits for them before reloading.
const api = (path, options) => {
  const sent = request(path, options)
  return (options?.method ?? 'GET') === 'GET' ? sent : trackWork(sent)
}

/**
 * All task state and API calls of the board.
 * `onError(message)` is called when a write fails (the board is then reloaded
 * from the server) or the tasks cannot be loaded.
 */
export function useTasks(session, { onError } = {}) {
  const userId = session?.user?.id
  const [tasks, setTasks] = useState([])
  const [loading, startTransition] = useTransition()
  // Latest tasks for the callbacks below, which stay stable across renders
  // (KanbanColumn and TaskCard are memoized on them).
  const tasksRef = useRef(tasks)
  useLayoutEffect(() => {
    tasksRef.current = tasks
  }, [tasks])
  const onErrorRef = useRef(onError)
  useLayoutEffect(() => {
    onErrorRef.current = onError
  }, [onError])
  // Debounced saves: task id -> { timer, body }
  const pendingSaves = useRef(new Map())
  // Deletions waiting for their undo delay: token -> { ids, event, timer }
  const pendingDeletes = useRef(new Map())
  // Tasks being created: temporary id -> promise of the server id (null if the
  // create failed). Actions on a task before its POST answers wait on it.
  const pendingCreates = useRef(new Map())
  // Server ids: a number at once; a temporary id once its POST has answered.
  // Known ids stay synchronous, so a request leaves in the same tick.
  const withServerIds = useCallback((ids, fn) => {
    if (ids.every((id) => typeof id === 'number')) return Promise.resolve(fn(ids))
    return Promise.all(
      ids.map((id) => (typeof id === 'number' ? id : (pendingCreates.current.get(id) ?? null)))
    ).then(fn) // null where a create failed, in the order of ids
  }, [])

  const fetchTasks = useCallback(async () => {
    try {
      const data = await api('/tasks')
      // Tasks whose deletion is still undoable stay hidden.
      const hidden = new Set([...pendingDeletes.current.values()].flatMap((d) => d.ids))
      setTasks((data || []).filter((t) => !hidden.has(t.id)).map(normalize))
      // OpenLens: the board's success event (openlens.features.yaml, `board`)
      lensTrack('board_loaded')
    } catch (error) {
      console.error('Error loading tasks:', error.message)
      onErrorRef.current?.("Couldn't load your tasks. Check your connection.")
    }
  }, [])

  // After a failed write, the server's state is the truth.
  const resync = useCallback(
    (label) => (error) => {
      console.error(`Error ${label}:`, error)
      onErrorRef.current?.(`Couldn't save (${label}). The board was reloaded.`)
      fetchTasks()
    },
    [fetchTasks]
  )

  // Keyed on the user id, not the session object: better-auth refetches the
  // session on window focus, which used to reload every task each time.
  useEffect(() => {
    if (userId) startTransition(fetchTasks)
  }, [userId, fetchTasks])

  const flushSave = useCallback(
    (id, { keepalive = false } = {}) => {
      const pending = pendingSaves.current.get(id)
      if (!pending) return
      clearTimeout(pending.timer)
      pendingSaves.current.delete(id)
      return withServerIds(
        [id],
        ([sid]) => sid && api(`/tasks/${sid}`, { method: 'PUT', body: pending.body, keepalive })
      ).catch(resync('editing task'))
    },
    [resync, withServerIds]
  )

  const commitDelete = useCallback(
    (token, { keepalive = false } = {}) => {
      const pending = pendingDeletes.current.get(token)
      if (!pending) return
      clearTimeout(pending.timer)
      pendingDeletes.current.delete(token)
      return withServerIds(pending.ids, (resolved) => {
        const ids = resolved.filter((id) => id !== null)
        return ids.length > 0 && api('/tasks', { method: 'DELETE', body: { ids }, keepalive })
      })
        .then(() => lensTrack(pending.event))
        .catch(resync('deleting'))
    },
    [resync, withServerIds]
  )

  // Sends every pending save and deletion now. Awaited before logging out:
  // once the session cookie is gone they would be refused (401).
  const flushPending = useCallback(
    ({ keepalive = false } = {}) =>
      Promise.allSettled([
        ...[...pendingSaves.current.keys()].map((id) => flushSave(id, { keepalive })),
        ...[...pendingDeletes.current.keys()].map((token) => commitDelete(token, { keepalive })),
      ]),
    [flushSave, commitDelete]
  )

  // Leaving the page or the board, or about to update: send what is still waiting.
  useEffect(() => {
    const flushAll = () => flushPending({ keepalive: true })
    window.addEventListener('pagehide', flushAll)
    window.addEventListener(FLUSH_EVENT, flushAll)
    return () => {
      window.removeEventListener('pagehide', flushAll)
      window.removeEventListener(FLUSH_EVENT, flushAll)
      flushAll()
    }
  }, [flushPending])

  const scheduleSave = useCallback(
    (id, body) => {
      const saves = pendingSaves.current
      const previous = saves.get(id)
      if (previous) clearTimeout(previous.timer)
      const merged = { ...previous?.body, ...body }
      saves.set(id, { body: merged, timer: setTimeout(() => flushSave(id), SAVE_DELAY_MS) })
    },
    [flushSave]
  )

  const updateRemote = useCallback(
    (id, body, label) => {
      // A debounced edit of the same task goes first, so it cannot overwrite this one.
      flushSave(id)
      // A task still being created waits for its server id.
      return withServerIds(
        [id],
        ([sid]) => sid && api(`/tasks/${sid}`, { method: 'PUT', body })
      ).catch(resync(label))
    },
    [flushSave, resync, withServerIds]
  )

  const addTask = useCallback(
    async (title, mode) => {
      if (!title.trim() || !userId) return

      const tempId = `tmp-${Date.now()}`
      const position = Date.now()
      const newTask = {
        id: tempId,
        title,
        columnId: 'today',
        completed: false,
        type: mode,
        userId,
        subtasks: [],
        position,
      }
      setTasks((prev) => [...prev, newTask])

      const created = api('/tasks', {
        method: 'POST',
        body: { title, columnId: 'today', type: mode, subtasks: [], position },
      }).then(
        ([saved]) => saved ?? null,
        (error) => {
          console.error('Error adding task:', error)
          return null
        }
      )
      pendingCreates.current.set(
        tempId,
        created.then((saved) => saved?.id ?? null)
      )
      const saved = await created
      if (saved) {
        // Keep the local row (it may have been edited, moved or completed in
        // the meantime: those changes are sent once the id is known).
        setTasks((prev) =>
          prev.map((t) => (t.id === tempId ? { ...normalize(saved), ...t, id: saved.id } : t))
        )
      } else {
        setTasks((prev) => prev.filter((t) => t.id !== tempId))
        onErrorRef.current?.("Couldn't add the task.")
      }
    },
    [userId]
  )

  /**
   * Removes tasks from the board now and from the server after UNDO_DELAY_MS.
   * Returns `undo()`, which puts them back if the delay has not run out.
   * `event` is the OpenLens event sent once the deletion is done.
   */
  const deleteTasks = useCallback(
    (ids, event) => {
      const removed = tasksRef.current.filter((t) => ids.includes(t.id))
      if (removed.length === 0) return () => {}
      const removedIds = removed.map((t) => t.id)
      // Pending edits of these tasks have nothing left to save.
      removedIds.forEach((id) => {
        const save = pendingSaves.current.get(id)
        if (save) {
          clearTimeout(save.timer)
          pendingSaves.current.delete(id)
        }
      })
      setTasks((prev) => prev.filter((t) => !removedIds.includes(t.id)))

      // Tasks still being created (temporary id) are deleted once their
      // server id is known (commitDelete waits for it).
      const token = Symbol('delete')
      pendingDeletes.current.set(token, {
        ids: removedIds,
        event,
        timer: setTimeout(() => commitDelete(token), UNDO_DELAY_MS),
      })

      return () => {
        const pending = pendingDeletes.current.get(token)
        if (!pending) return
        clearTimeout(pending.timer)
        pendingDeletes.current.delete(token)
        setTasks((prev) => {
          const present = new Set(prev.map((t) => t.id))
          return [...prev, ...removed.filter((t) => !present.has(t.id))].sort(
            (a, b) => a.position - b.position
          )
        })
        lensTrack('task_delete_undone')
      }
    },
    [commitDelete]
  )

  const deleteTask = useCallback((id) => deleteTasks([id], 'task_deleted'), [deleteTasks])

  const clearCompletedTasks = useCallback(
    (columnId, mode) => {
      const ids = tasksRef.current
        .filter((t) => (t.type || 'pro') === mode && t.columnId === columnId && t.completed)
        .map((t) => t.id)
      return deleteTasks(ids, 'completed_cleared')
    },
    [deleteTasks]
  )

  const toggleTask = useCallback(
    async (id) => {
      const task = tasksRef.current.find((t) => t.id === id)
      if (!task) return
      const completed = !task.completed
      setTasks((prev) => prev.map((t) => (t.id === id ? { ...t, completed } : t)))
      await updateRemote(id, { completed }, 'completing task')
    },
    [updateRemote]
  )

  // From the details modal, on every keystroke: the board updates at once,
  // the server after SAVE_DELAY_MS of quiet. Only the title and subtasks are
  // taken from the modal: its copy of the other fields may be stale (the task
  // can be completed or moved while the modal is open).
  const updateTask = useCallback(
    ({ id, title, subtasks }) => {
      const task = tasksRef.current.find((t) => t.id === id)
      setTasks((prev) => prev.map((t) => (t.id === id ? { ...t, title, subtasks } : t)))
      // A task the server could not decrypt is never written back: its stored
      // ciphertext is recoverable, the placeholder title is not.
      if (task?.unreadable) return
      // A title being retyped is empty for a moment: the server refuses an
      // empty title, so only the subtasks are saved until there is one.
      const body = { subtasks: subtasksBody(subtasks) }
      if (title.trim()) body.title = title
      scheduleSave(id, body)
    },
    [scheduleSave]
  )

  const moveTask = useCallback(
    (active, over) => {
      const move = computeMove(
        tasksRef.current,
        active.id,
        over.id,
        over.data.current?.type === 'Column'
      )
      if (!move) return
      setTasks(move.tasks)
      if (move.changes.length === 1) {
        const [{ id, columnId, position }] = move.changes
        updateRemote(id, { columnId, position }, 'moving task')
      } else {
        // The column was renumbered: every position in one request.
        move.changes.forEach((c) => flushSave(c.id))
        const ids = move.changes.map((c) => c.id)
        withServerIds(ids, (resolved) => {
          // Same order as ids; a task whose create failed is left out.
          const byTemp = new Map(ids.map((id, i) => [id, resolved[i]]))
          const positions = move.changes
            .map((c) => ({ ...c, id: typeof c.id === 'number' ? c.id : byTemp.get(c.id) }))
            .filter((c) => typeof c.id === 'number')
          return (
            positions.length > 0 && api('/tasks/positions', { method: 'PUT', body: { positions } })
          )
        }).catch(resync('moving task'))
      }
    },
    [updateRemote, flushSave, resync, withServerIds]
  )

  // For components: fire and forget (flushSave's promise is for flushPending).
  const flushTask = useCallback((id) => void flushSave(id), [flushSave])

  return {
    tasks: userId ? tasks : [],
    loading,
    addTask,
    deleteTask,
    clearCompletedTasks,
    toggleTask,
    updateTask,
    flushTask,
    flushPending,
    moveTask,
    reload: fetchTasks,
  }
}
