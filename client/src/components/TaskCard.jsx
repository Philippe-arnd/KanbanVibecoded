import React from 'react'
import { useSortable } from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import { Circle, Trash2, CheckCircle2, ListTodo } from 'lucide-react'
import { lensTrack } from '../openlens.js'

export const TaskCard = React.memo(function TaskCard({
  task,
  toggleTask,
  isOverlay,
  openTaskModal,
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: task.id,
    data: { type: 'Task', task },
    // Not the default "button": a screen reader ignores the real buttons inside one.
    attributes: { role: 'group' },
  })

  const style = {
    transform: CSS.Translate.toString(transform),
    transition,
    opacity: isDragging ? 0.3 : 1,
  }

  if (isOverlay) {
    return (
      <div className="bg-white p-3 rounded-none shadow-none border-2 border-black cursor-grabbing rotate-3 scale-105 z-50 flex flex-col gap-2">
        <div className="flex justify-between items-start">
          <span className="text-sm text-black font-medium break-words">{task.title}</span>
        </div>
      </div>
    )
  }

  const subtasksCount = Array.isArray(task.subtasks) ? task.subtasks.length : 0
  const completedSubtasksCount =
    subtasksCount > 0 ? task.subtasks.filter((st) => st.completed).length : 0
  const allSubtasksDone = subtasksCount > 0 && completedSubtasksCount === subtasksCount
  const SubtasksIcon = allSubtasksDone ? CheckCircle2 : ListTodo

  return (
    <div
      ref={setNodeRef}
      style={style}
      {...attributes}
      {...listeners}
      data-feature="move-task"
      className="bg-white p-3 mb-3 rounded-none shadow-[2px_2px_0px_0px_rgba(0,0,0,1)] border-2 border-black active:translate-x-[1px] active:translate-y-[1px] active:shadow-none transition-none group relative touch-manipulation"
    >
      <div className="flex items-center gap-3">
        <button
          onClick={() => {
            toggleTask(task.id)
            lensTrack('task_completed')
          }}
          data-feature="complete-task"
          aria-label="Complete task"
          className="text-black/60 hover:text-black transition-colors flex-shrink-0"
        >
          <Circle size={20} />
        </button>
        <div className="flex-1 min-h-[24px]">
          <div className="flex justify-between items-center gap-2">
            <button
              type="button"
              onClick={() => openTaskModal(task)}
              data-feature="task-details"
              className="text-left text-sm text-black font-medium break-words block cursor-pointer hover:text-indigo-600 transition-colors"
              title="Click to view details"
            >
              {task.title}
            </button>
            {subtasksCount > 0 && (
              <div
                onClick={() => openTaskModal(task)}
                data-feature="task-details"
                className={`flex items-center gap-1 text-[10px] font-bold px-1.5 py-0.5 border rounded-sm flex-shrink-0 h-fit cursor-pointer transition-colors ${
                  allSubtasksDone
                    ? 'text-black bg-[#88D8B0] border-black hover:brightness-95'
                    : 'text-black/70 bg-black/5 border-black/10 hover:bg-black/10 hover:text-black'
                }`}
                title="View details"
              >
                <SubtasksIcon size={12} />
                <span>
                  {completedSubtasksCount}/{subtasksCount}
                </span>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  )
})

export const CompletedTaskCard = React.memo(function CompletedTaskCard({
  task,
  deleteTask,
  toggleTask,
}) {
  return (
    <div className="bg-black/5 p-3 mb-2 rounded-none border-2 border-dashed border-black/20 group flex items-center gap-3">
      <button
        onClick={() => {
          toggleTask(task.id)
          lensTrack('task_reopened')
        }}
        data-feature="reopen-task"
        aria-label="Reopen task"
        className="text-green-600 hover:text-black transition-colors flex-shrink-0"
      >
        <CheckCircle2 size={20} />
      </button>
      <div className="flex-1">
        <span className="text-sm text-black/70 font-medium break-words line-through decoration-black/40">
          {task.title}
        </span>
      </div>
      <button
        onClick={() => deleteTask(task.id)}
        data-feature="delete-task"
        aria-label="Delete task"
        className="text-black/60 hover:text-red-600"
      >
        <Trash2 size={16} />
      </button>
    </div>
  )
})
