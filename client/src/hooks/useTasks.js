import { useState, useEffect, useLayoutEffect, useTransition, useCallback, useRef } from 'react'
import { computeMove } from '../utils/positions'
import { lensTrack } from '../openlens.js'
import { FLUSH_EVENT, trackWork } from '../utils/pendingWork'
import { createKanbanApi } from '../lib/kanban-api'

// Edits in the details modal are saved this long after the last keystroke,
// not once per keystroke.
export const SAVE_DELAY_MS = 600
// A deletion is sent this long after the click, so it can be undone.
export const UNDO_DELAY_MS = 5000
// While the app is on screen, changes made elsewhere (another device, a script,
// an agent) are fetched this often, and when it comes back to the front.
export const REFRESH_MS = 60_000
// DELETE /api/v1/tasks takes at most this many ids.
const MAX_IDS = 500

// Titles travel in clear over HTTPS: the server encrypts them at rest
// (server/crypto.js), with a key the browser never sees.
const normalize = (task) => ({ ...task, subtasks: task.subtasks || [] })

const subtasksBody = (subtasks) =>
  (subtasks || []).map((st) => ({ id: String(st.id), title: st.title, completed: !!st.completed }))

// Browsers refuse keepalive requests above 64 KB: a larger body goes as a
// normal request (it may not finish if the page is closing, but it is not dropped).
const KEEPALIVE_MAX = 60_000
const small = (body) => JSON.stringify(body).length <= KEEPALIVE_MAX

const api = createKanbanApi()
// Writes are tracked: the update banner waits for them before reloading.
const write = {
  create: (body) => trackWork(api.createTask(body)),
  update: (id, body, keepalive) =>
    trackWork(api.updateTask(id, body, { keepalive: keepalive && small(body) })),
  move: (id, body) => trackWork(api.moveTask(id, body)),
  delete: (ids, keepalive) => trackWork(api.deleteTasks({ ids }, { keepalive })),
}

// A task being created has a temporary id until the server gives its own.
const isServerId = (id) => !String(id).startsWith('tmp-')
const byPosition = (a, b) => a.position - b.position

/**
 * All task state and API calls of the board.
 * `onError(message)` is called when a write fails (the board is then reloaded
 * from the server) or the tasks cannot be loaded.
 */
export function useTasks(session, { onError, paused = false } = {}) {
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
  // Where the last sync stopped, and what tells that a refresh would undo
  // something the user just did: writes on their way, and local changes.
  const cursor = useRef(null)
  const openWrites = useRef(0)
  const localChanges = useRef(0)
  const loads = useRef(0) // of the whole board: only the latest one counts
  const guarded = useCallback((promise) => {
    openWrites.current++
    localChanges.current++
    const done = () => void openWrites.current--
    Promise.resolve(promise).then(done, done)
    return promise
  }, [])
  // Server ids: known at once; a temporary id once its POST has answered.
  // Known ids stay synchronous, so a request leaves in the same tick.
  const withServerIds = useCallback((ids, fn) => {
    if (ids.every(isServerId)) return Promise.resolve(fn(ids))
    return Promise.all(
      ids.map((id) => (isServerId(id) ? id : (pendingCreates.current.get(id) ?? null)))
    ).then(fn) // null where a create failed, in the order of ids
  }, [])

  // Tasks whose deletion is still undoable stay hidden.
  const hiddenIds = () => new Set([...pendingDeletes.current.values()].flatMap((d) => d.ids))

  // Every page of what changed since `from` (the whole board when null).
  // `onPage(changed, cursor)`: what is known so far, when more pages follow.
  const pull = useCallback(async (from, onPage) => {
    const changed = new Map()
    let page = { cursor: from }
    do {
      page = await api.syncTasks(page.cursor ? { cursor: page.cursor } : {})
      page.changed.forEach((t) => changed.set(t.id, normalize(t)))
      if (page.hasMore) onPage?.(changed, page.cursor)
    } while (page.hasMore)
    return { changed, ids: new Set(page.ids), cursor: page.cursor }
  }, [])

  const fetchTasks = useCallback(async () => {
    const load = ++loads.current
    const before = localChanges.current
    const opening = tasksRef.current.length === 0
    // Ids already put on the board by a page of this load, and where it ended.
    const shown = new Set()
    let firstCursor = null
    // The user can act on what is there while the rest arrives: from then on, a
    // task on the board stays as it is, and one taken off it does not come back.
    const acted = () => shown.size > 0 && localChanges.current !== before
    const show = (tasks) => {
      const hidden = hiddenIds()
      const keep = acted()
      const fresh = tasks.filter((t) => !hidden.has(t.id) && !(keep && shown.has(t.id)))
      tasks.forEach((t) => shown.add(t.id))
      setTasks((prev) => (keep ? [...prev, ...fresh] : fresh).sort(byPosition))
    }
    try {
      const board = await pull(null, (changed, pageCursor) => {
        // An opening shows each page as it comes; a reload replaces the board at the end.
        if (!opening || load !== loads.current) return
        firstCursor ??= pageCursor
        show([...changed.values()])
      })
      if (load !== loads.current) return // a newer load has the last word
      // Changes made elsewhere to a task that stayed as it is come with the next refresh.
      cursor.current = acted() ? firstCursor : board.cursor
      show([...board.changed.values()].filter((t) => board.ids.has(t.id)))
      // OpenLens: the board's success event (openlens.features.yaml, `board`)
      lensTrack('board_loaded')
    } catch (error) {
      if (load !== loads.current) return
      console.error('Error loading tasks:', error.message)
      onErrorRef.current?.(
        shown.size > 0
          ? 'Some of your tasks are missing: check your connection, then reload the page.'
          : "Couldn't load your tasks. Check your connection."
      )
    }
  }, [pull])

  // Brings in what other clients changed. Gives up, until next time, whenever
  // something typed or clicked here has not reached the server yet.
  const refresh = useCallback(async () => {
    const busy = () => openWrites.current > 0 || pendingSaves.current.size > 0
    if (!cursor.current || busy()) return
    const before = localChanges.current
    try {
      const news = await pull(cursor.current)
      if (busy() || localChanges.current !== before) return
      cursor.current = news.cursor
      const hidden = hiddenIds()
      setTasks((prev) => {
        const kept = prev.filter((t) => news.ids.has(t.id) && !news.changed.has(t.id))
        const fresh = [...news.changed.values()].filter(
          (t) => news.ids.has(t.id) && !hidden.has(t.id)
        )
        // Same board: same array, so nothing renders again.
        if (fresh.length === 0 && kept.length === prev.length) return prev
        return [...kept, ...fresh].sort(byPosition)
      })
    } catch {
      // Offline, or signed out: the next user action will say so.
    }
  }, [pull])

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

  // `paused`: a task is open in the details window, which holds its own copy.
  useEffect(() => {
    if (!userId || paused) return
    const ifVisible = () => document.visibilityState === 'visible' && refresh()
    const timer = setInterval(ifVisible, REFRESH_MS)
    document.addEventListener('visibilitychange', ifVisible)
    window.addEventListener('focus', ifVisible)
    return () => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', ifVisible)
      window.removeEventListener('focus', ifVisible)
    }
  }, [userId, paused, refresh])

  const flushSave = useCallback(
    (id, { keepalive = false } = {}) => {
      const pending = pendingSaves.current.get(id)
      if (!pending) return
      clearTimeout(pending.timer)
      pendingSaves.current.delete(id)
      return guarded(
        withServerIds([id], ([sid]) => sid && write.update(sid, pending.body, keepalive))
      ).catch(resync('editing task'))
    },
    [guarded, resync, withServerIds]
  )

  const commitDelete = useCallback(
    (token, { keepalive = false } = {}) => {
      const pending = pendingDeletes.current.get(token)
      if (!pending) return
      clearTimeout(pending.timer)
      pendingDeletes.current.delete(token)
      return guarded(
        withServerIds(pending.ids, (resolved) => {
          const ids = resolved.filter((id) => id !== null)
          const chunks = []
          for (let i = 0; i < ids.length; i += MAX_IDS) chunks.push(ids.slice(i, i + MAX_IDS))
          return Promise.all(chunks.map((chunk) => write.delete(chunk, keepalive)))
        })
      )
        .then(() => lensTrack(pending.event))
        .catch(resync('deleting'))
    },
    [guarded, resync, withServerIds]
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
      localChanges.current++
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
      return guarded(withServerIds([id], ([sid]) => sid && write.update(sid, body))).catch(
        resync(label)
      )
    },
    [flushSave, guarded, resync, withServerIds]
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

      // The server puts it at the end of Today.
      const created = guarded(write.create({ title, type: mode })).catch((error) => {
        console.error('Error adding task:', error)
        return null
      })
      pendingCreates.current.set(
        tempId,
        created.then((saved) => saved?.id ?? null)
      )
      const saved = await created
      if (saved) {
        // Keep the local row (it may have been edited, moved or completed in
        // the meantime: those changes are sent once the id is known).
        setTasks((prev) =>
          prev.map((t) =>
            t.id === tempId
              ? {
                  ...normalize(saved),
                  ...t,
                  id: saved.id,
                  position: t.position === position ? saved.position : t.position,
                }
              : t
          )
        )
      } else {
        setTasks((prev) => prev.filter((t) => t.id !== tempId))
        onErrorRef.current?.("Couldn't add the task.")
      }
    },
    [userId, guarded]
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
      localChanges.current++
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
        localChanges.current++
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
      // The server works out the position from the neighbour (docs/api.md).
      const { columnId } = move.tasks.find((t) => t.id === active.id)
      const column = move.tasks.filter((t) => t.columnId === columnId)
      const at = column.findIndex((t) => t.id === active.id)
      const [side, neighbour] =
        at > 0 ? ['after', column[at - 1]] : ['before', column[at + 1] ?? null]
      flushSave(active.id)
      const ids = neighbour ? [active.id, neighbour.id] : [active.id]
      guarded(
        withServerIds(
          ids,
          ([sid, other]) => sid && write.move(sid, { columnId, ...(other && { [side]: other }) })
        )
      )
        .then((saved) => {
          if (!saved) return
          setTasks((prev) =>
            prev.map((t) =>
              t.id === saved.id && t.columnId === saved.columnId
                ? { ...t, position: saved.position }
                : t
            )
          )
        })
        .catch(resync('moving task'))
    },
    [flushSave, guarded, resync, withServerIds]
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
