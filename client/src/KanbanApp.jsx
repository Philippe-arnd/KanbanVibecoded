import React, { useState, useEffect, useRef, useCallback, useMemo, Suspense, lazy } from 'react'
import { Navigate, useNavigate } from 'react-router-dom'
import {
  DndContext,
  closestCorners,
  useSensor,
  useSensors,
  MouseSensor,
  TouchSensor,
  KeyboardSensor,
  DragOverlay,
  defaultDropAnimationSideEffects,
  pointerWithin,
} from '@dnd-kit/core'
import { sortableKeyboardCoordinates } from '@dnd-kit/sortable'
import { Code } from 'lucide-react'
import RetroAssistant from './components/RetroAssistant'
import { KanbanColumn } from './components/KanbanColumn'
import { TaskCard } from './components/TaskCard'
import { BoardHeader } from './components/BoardHeader'
import { useToast } from './components/toast-context'
import { SOURCE_URL } from './source'
import { useAuth } from './hooks/useAuth'
import { useTasks } from './hooks/useTasks'
import { useInstallApp } from './hooks/useInstallApp'
import { lensTrack } from './openlens.js'

// Not needed for the first paint of the board: separate chunks, fetched on demand.
const UpdatePassword = lazy(() => import('./UpdatePassword'))
const TaskDetailsModal = lazy(() =>
  import('./components/TaskDetailsModal').then((m) => ({ default: m.TaskDetailsModal }))
)
const DataDialog = lazy(() =>
  import('./components/DataDialog').then((m) => ({ default: m.DataDialog }))
)
const HistoryDialog = lazy(() =>
  import('./components/HistoryDialog').then((m) => ({ default: m.HistoryDialog }))
)
const TokensDialog = lazy(() =>
  import('./components/TokensDialog').then((m) => ({ default: m.TokensDialog }))
)

const COLUMNS = [
  { id: 'today', title: 'Today', headerBg: 'bg-[#FFC8A2]' }, // Salmon
  { id: 'tomorrow', title: 'Tomorrow', headerBg: 'bg-[#FFDF91]' }, // Yellow
  { id: 'week', title: 'This Week', headerBg: 'bg-[#89CFF0]' }, // Sky Blue
  { id: 'month', title: 'This Month', headerBg: 'bg-[#88D8B0]' }, // Mint Green
  { id: 'later', title: 'Later', headerBg: 'bg-black/10' }, // Neutral Gray
]

const dropAnimation = {
  sideEffects: defaultDropAnimationSideEffects({ styles: { active: { opacity: '0.5' } } }),
}

// Pointer first, closest corners when the pointer is over no droppable.
const collisionDetection = (args) => {
  const pointerCollisions = pointerWithin(args)
  return pointerCollisions.length > 0 ? pointerCollisions : closestCorners(args)
}

export default function KanbanApp() {
  const { session, loading: authLoading, logout } = useAuth()
  const navigate = useNavigate()
  const toast = useToast()
  const onError = useCallback((message) => toast({ message, tone: 'error' }), [toast])
  const [showChangePassword, setShowChangePassword] = useState(false)
  const [openWindow, setOpenWindow] = useState(null) // a settings window (SettingsMenu)
  const closeWindow = () => setOpenWindow(null)
  const [mode, setMode] = useState(() =>
    localStorage.getItem('kanban-mode') === 'perso' ? 'perso' : 'pro'
  )
  const [activeTask, setActiveTask] = useState(null)
  const [selectedTask, setSelectedTask] = useState(null) // For the modal
  const editedTaskRef = useRef(null)
  const {
    tasks,
    loading,
    addTask,
    deleteTask,
    toggleTask,
    updateTask,
    flushTask,
    flushPending,
    clearCompletedTasks,
    moveTask,
    reload,
  } = useTasks(session, { onError, paused: selectedTask !== null })
  const { canInstall, install: installApp } = useInstallApp()

  // The board you left is the one you come back to.
  useEffect(() => {
    localStorage.setItem('kanban-mode', mode)
  }, [mode])

  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 5 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 200, tolerance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates })
  )

  // One list per column, recomputed only when the tasks or the board change,
  // so the memoized columns do not all re-render on every parent render.
  const visibleTasks = useMemo(() => tasks.filter((t) => (t.type || 'pro') === mode), [tasks, mode])
  const tasksByColumn = useMemo(() => {
    const byColumn = Object.fromEntries(COLUMNS.map((c) => [c.id, []]))
    for (const t of visibleTasks) byColumn[t.columnId]?.push(t)
    return byColumn
  }, [visibleTasks])
  const todoCount = useMemo(() => visibleTasks.filter((t) => !t.completed).length, [visibleTasks])

  // Deleting asks no confirmation: the task goes at once, and the toast's
  // Undo brings it back for a few seconds.
  const handleDeleteTask = useCallback(
    (id) => {
      setSelectedTask((current) => (current?.id === id ? null : current))
      const undo = deleteTask(id)
      toast({
        message: 'Task deleted.',
        action: { label: 'Undo', onClick: undo, feature: 'delete-task' },
      })
    },
    [deleteTask, toast]
  )

  const handleClearCompleted = useCallback(
    (columnId) => {
      const undo = clearCompletedTasks(columnId, mode)
      toast({
        message: 'Completed tasks cleared.',
        action: { label: 'Undo', onClick: undo, feature: 'clear-completed' },
      })
    },
    [clearCompletedTasks, mode, toast]
  )

  const handleAddTask = useCallback(
    (title) => {
      addTask(title, mode)
      lensTrack('task_created')
    },
    [addTask, mode]
  )

  // Not signed in -> the login forms live on their own page, /login
  if (!session) {
    return authLoading ? null : <Navigate to="/login" replace />
  }

  const handleLogout = async () => {
    lensTrack('signed_out')
    // Pending saves and deletions first: after logout() they would get a 401.
    await flushPending()
    await logout()
    navigate('/')
  }

  const handleDragStart = ({ active }) => {
    if (active.data.current?.type === 'Task') setActiveTask(active.data.current.task)
  }

  const handleDragEnd = ({ active, over }) => {
    setActiveTask(null)
    if (over && active.id !== over.id) {
      moveTask(active, over)
      lensTrack('task_moved')
    }
  }

  return (
    <div className="p-4 md:p-8 bg-[#586A7A] min-h-screen font-sans flex flex-col">
      <Suspense fallback={null}>
        {showChangePassword && (
          <UpdatePassword
            title="Change your password"
            description="Enter a new secure password for your account."
            onDone={() => setShowChangePassword(false)}
          />
        )}

        {openWindow === 'data' && <DataDialog onClose={closeWindow} onImported={reload} />}
        {openWindow === 'history' && <HistoryDialog onClose={closeWindow} onRestored={reload} />}
        {openWindow === 'tokens' && <TokensDialog onClose={closeWindow} />}

        {selectedTask && (
          <TaskDetailsModal
            key={selectedTask.id}
            task={selectedTask}
            onClose={() => {
              // Save the last edits now rather than after the debounce.
              flushTask(selectedTask.id)
              setSelectedTask(null)
            }}
            onUpdate={(t) => {
              // One 'task_edited' per opened task, not one per keystroke.
              if (editedTaskRef.current !== selectedTask.id) {
                editedTaskRef.current = selectedTask.id
                lensTrack('task_edited')
              }
              updateTask(t)
            }}
            onDelete={handleDeleteTask}
          />
        )}
      </Suspense>

      <div className="w-full mx-auto">
        <BoardHeader
          mode={mode}
          onModeChange={setMode}
          loading={loading}
          todoCount={todoCount}
          onAddTask={handleAddTask}
          settings={{
            canInstall,
            onChangePassword: () => setShowChangePassword(true),
            onOpen: setOpenWindow,
            onInstall: installApp,
            onLogout: handleLogout,
          }}
        />

        <DndContext
          sensors={sensors}
          collisionDetection={collisionDetection}
          onDragStart={handleDragStart}
          onDragEnd={handleDragEnd}
          onDragCancel={() => setActiveTask(null)}
        >
          <div className="flex md:grid md:grid-cols-3 lg:grid-cols-5 gap-4 items-start overflow-x-auto md:overflow-visible pb-4 snap-x snap-proximity md:snap-none">
            {COLUMNS.map((col) => (
              <KanbanColumn
                key={col.id}
                col={col}
                tasks={tasksByColumn[col.id]}
                deleteTask={handleDeleteTask}
                toggleTask={toggleTask}
                openTaskModal={setSelectedTask}
                clearCompleted={handleClearCompleted}
              />
            ))}
          </div>
          <DragOverlay dropAnimation={dropAnimation}>
            {activeTask ? <TaskCard task={activeTask} isOverlay /> : null}
          </DragOverlay>
        </DndContext>

        {/* Positioned "fixed" on top of everything */}
        <RetroAssistant tasks={tasks} />
      </div>

      <footer className="mt-auto w-full p-4 text-center">
        <p className="inline-flex items-center gap-2 text-black/30 text-sm font-bold">
          <span>© {new Date().getFullYear()} - </span>
          <a
            href={SOURCE_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="flex items-center gap-1 hover:text-black/60 transition-colors"
          >
            Source code (AGPL-3.0) <Code size={16} />
          </a>
        </p>
      </footer>
    </div>
  )
}
