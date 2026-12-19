import { useState, useEffect, useLayoutEffect, useTransition, useCallback, useRef } from 'react'
import { encrypt, decrypt } from '../utils/crypto'
import { computeMove } from '../utils/positions'
import { lensTrack } from '../openlens.js'

const API_URL = '/api'
// Edits in the details modal are saved this long after the last keystroke,
// not once per keystroke.
export const SAVE_DELAY_MS = 600
// A deletion is sent this long after the click, so it can be undone.
export const UNDO_DELAY_MS = 5000

const decryptTask = (task) => ({
  ...task,
  title: decrypt(task.title),
  subtasks: (task.subtasks || []).map((st) => ({ ...st, title: decrypt(st.title) })),
})

const encryptSubtasks = (subtasks) =>
  (subtasks || []).map((st) => ({ id: st.id, title: encrypt(st.title), completed: !!st.completed }))

// fetch() only rejects on network errors: an HTTP error must throw too, so the
// optimistic update is undone.
async function api(path, { method = 'GET', body, keepalive } = {}) {
  const res = await fetch(`${API_URL}${path}`, {
    method,
    credentials: 'include',
    keepalive,
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  })
  if (!res.ok) throw new Error(`${method} ${path}: HTTP ${res.status}`)
  return res.json()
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

  const fetchTasks = useCallback(async () => {
    try {
      const data = await api('/tasks')
      // Tasks whose deletion is still undoable stay hidden.
      const hidden = new Set([...pendingDeletes.current.values()].flatMap((d) => d.ids))
      setTasks((data || []).filter((t) => !hidden.has(t.id)).map(decryptTask))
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
      api(`/tasks/${id}`, { method: 'PUT', body: pending.body, keepalive }).catch(
        resync('editing task')
      )
    },
    [resync]
  )

  const commitDelete = useCallback(
    (token, { keepalive = false } = {}) => {
      const pending = pendingDeletes.current.get(token)
      if (!pending) return
      clearTimeout(pending.timer)
      pendingDeletes.current.delete(token)
      api('/tasks', { method: 'DELETE', body: { ids: pending.ids }, keepalive })
        .then(() => lensTrack(pending.event))
        .catch(resync('deleting'))
    },
    [resync]
  )

  // Leaving the page or the board: send what is still waiting.
  useEffect(() => {
    const saves = pendingSaves.current
    const deletes = pendingDeletes.current
    const flushAll = () => {
      ;[...saves.keys()].forEach((id) => flushSave(id, { keepalive: true }))
      ;[...deletes.keys()].forEach((token) => commitDelete(token, { keepalive: true }))
    }
    window.addEventListener('pagehide', flushAll)
    return () => {
      window.removeEventListener('pagehide', flushAll)
      flushAll()
    }
  }, [flushSave, commitDelete])

  const scheduleSave = useCallback(
    (id, body) => {
      if (typeof id !== 'number') return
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
      // A task still being created has no server id yet: nothing to update.
      if (typeof id !== 'number') return Promise.resolve()
      // A debounced edit of the same task goes first, so it cannot overwrite this one.
      flushSave(id)
      return api(`/tasks/${id}`, { method: 'PUT', body }).catch(resync(label))
    },
    [flushSave, resync]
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

      try {
        const [saved] = await api('/tasks', {
          method: 'POST',
          body: { title: encrypt(title), columnId: 'today', type: mode, subtasks: [], position },
        })
        if (saved) {
          setTasks((prev) =>
            prev.map((t) => (t.id === tempId ? { ...saved, title, subtasks: [] } : t))
          )
        }
      } catch (error) {
        console.error('Error adding task:', error)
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
      // Tasks still being created (temporary id) have nothing to delete server-side.
      const serverIds = removedIds.filter((id) => typeof id === 'number')
      setTasks((prev) => prev.filter((t) => !removedIds.includes(t.id)))

      const token = Symbol('delete')
      if (serverIds.length > 0) {
        pendingDeletes.current.set(token, {
          ids: serverIds,
          event,
          timer: setTimeout(() => commitDelete(token), UNDO_DELAY_MS),
        })
      }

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
      setTasks((prev) => prev.map((t) => (t.id === id ? { ...t, title, subtasks } : t)))
      scheduleSave(id, { title: encrypt(title), subtasks: encryptSubtasks(subtasks) })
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
        const positions = move.changes.filter((c) => typeof c.id === 'number')
        positions.forEach((c) => flushSave(c.id))
        api('/tasks/positions', { method: 'PUT', body: { positions } }).catch(resync('moving task'))
      }
    },
    [updateRemote, flushSave, resync]
  )

  return {
    tasks: userId ? tasks : [],
    loading,
    addTask,
    deleteTask,
    clearCompletedTasks,
    toggleTask,
    updateTask,
    flushTask: flushSave,
    moveTask,
  }
}
