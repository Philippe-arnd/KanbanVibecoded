import { useState, useEffect, useLayoutEffect, useTransition, useCallback, useRef } from 'react'
import { arrayMove } from '@dnd-kit/sortable'
import { encrypt, decrypt } from '../utils/crypto'
import { lensTrack } from '../openlens.js'

const API_URL = '/api'
// Edits in the details modal are saved this long after the last keystroke,
// not once per keystroke.
const SAVE_DELAY_MS = 600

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

export function useTasks(session) {
  const userId = session?.user?.id
  const [tasks, setTasks] = useState([])
  const [loading, startTransition] = useTransition()
  // Latest tasks for the callbacks below, which stay stable across renders
  // (KanbanColumn and TaskCard are memoized on them).
  const tasksRef = useRef(tasks)
  useLayoutEffect(() => {
    tasksRef.current = tasks
  }, [tasks])
  // Debounced saves: task id -> { timer, body }
  const pendingSaves = useRef(new Map())

  const fetchTasks = useCallback(async () => {
    try {
      const data = await api('/tasks')
      setTasks((data || []).map(decryptTask))
      // OpenLens: the board's success event (openlens.features.yaml, `board`)
      lensTrack('board_loaded')
    } catch (error) {
      console.error('Error loading tasks:', error.message)
    }
  }, [])

  // After a failed write, the server's state is the truth.
  const resync = useCallback(
    (label) => (error) => {
      console.error(`Error ${label}:`, error)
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
        resync('saving task')
      )
    },
    [resync]
  )

  // Leaving the page or the board: send what is still waiting.
  useEffect(() => {
    const saves = pendingSaves.current
    const flushAll = () => [...saves.keys()].forEach((id) => flushSave(id, { keepalive: true }))
    window.addEventListener('pagehide', flushAll)
    return () => {
      window.removeEventListener('pagehide', flushAll)
      flushAll()
    }
  }, [flushSave])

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
      }
    },
    [userId]
  )

  const deleteTask = useCallback(
    async (id) => {
      const pending = pendingSaves.current.get(id)
      if (pending) {
        clearTimeout(pending.timer)
        pendingSaves.current.delete(id)
      }
      setTasks((prev) => prev.filter((t) => t.id !== id))
      await api(`/tasks/${id}`, { method: 'DELETE' }).catch(resync('deleting task'))
    },
    [resync]
  )

  const deleteSubtask = useCallback(
    async (taskId, subtaskId) => {
      const task = tasksRef.current.find((t) => t.id === taskId)
      if (!task) return
      const subtasks = (task.subtasks || []).filter((st) => st.id !== subtaskId)
      setTasks((prev) => prev.map((t) => (t.id === taskId ? { ...t, subtasks } : t)))
      await updateRemote(taskId, { subtasks: encryptSubtasks(subtasks) }, 'deleting subtask')
    },
    [updateRemote]
  )

  const toggleTask = useCallback(
    async (id) => {
      const task = tasksRef.current.find((t) => t.id === id)
      if (!task) return
      const completed = !task.completed
      setTasks((prev) => prev.map((t) => (t.id === id ? { ...t, completed } : t)))
      await updateRemote(id, { completed }, 'toggling task')
    },
    [updateRemote]
  )

  const updateTaskTitle = useCallback(
    async (id, title) => {
      setTasks((prev) => prev.map((t) => (t.id === id ? { ...t, title } : t)))
      await updateRemote(id, { title: encrypt(title) }, 'updating title')
    },
    [updateRemote]
  )

  // From the details modal, on every keystroke: the board updates at once,
  // the server after SAVE_DELAY_MS of quiet.
  const updateTask = useCallback(
    (updatedTask) => {
      setTasks((prev) => prev.map((t) => (t.id === updatedTask.id ? updatedTask : t)))
      scheduleSave(updatedTask.id, {
        title: encrypt(updatedTask.title),
        subtasks: encryptSubtasks(updatedTask.subtasks),
      })
    },
    [scheduleSave]
  )

  const clearCompletedTasks = useCallback(
    async (columnId, mode) => {
      const ids = tasksRef.current
        .filter((t) => (t.type || 'pro') === mode && t.columnId === columnId && t.completed)
        .map((t) => t.id)
      if (ids.length === 0) return
      const toDelete = new Set(ids)
      setTasks((prev) => prev.filter((t) => !toDelete.has(t.id)))
      await Promise.all(ids.map((id) => api(`/tasks/${id}`, { method: 'DELETE' }))).catch(
        resync('clearing completed tasks')
      )
    },
    [resync]
  )

  const moveTask = useCallback(
    (active, over) => {
      const current = tasksRef.current
      const activeId = active.id
      const overId = over.id

      const oldIndex = current.findIndex((t) => t.id === activeId)
      const newIndex = current.findIndex((t) => t.id === overId)
      const isOverAColumn = over.data.current?.type === 'Column'

      if (oldIndex === -1 || (!isOverAColumn && newIndex === -1)) return

      // 1. The new column, and the reorder for the optimistic UI
      const newColumnId = isOverAColumn ? overId : current[newIndex].columnId
      const reordered = arrayMove(current, oldIndex, newIndex)

      // 2. The new position: between its new neighbours in that column
      const inColumn = reordered.filter((t) => t.columnId === newColumnId || t.id === activeId)
      const at = inColumn.findIndex((t) => t.id === activeId)
      const prevTask = inColumn[at - 1]
      const nextTask = inColumn[at + 1]

      let position
      if (inColumn.length === 1) position = Date.now()
      else if (at === 0) position = nextTask.position / 2
      else if (at === inColumn.length - 1) position = prevTask.position + 1000
      else position = (prevTask.position + nextTask.position) / 2

      // 3. Optimistic update, then persist (a failure reloads the board)
      setTasks(
        reordered.map((t) => (t.id === activeId ? { ...t, columnId: newColumnId, position } : t))
      )
      updateRemote(activeId, { columnId: newColumnId, position }, 'moving task')
    },
    [updateRemote]
  )

  return {
    tasks: userId ? tasks : [],
    setTasks,
    loading,
    addTask,
    deleteSubtask,
    deleteTask,
    toggleTask,
    updateTaskTitle,
    updateTask,
    flushTask: flushSave,
    clearCompletedTasks,
    moveTask,
  }
}
