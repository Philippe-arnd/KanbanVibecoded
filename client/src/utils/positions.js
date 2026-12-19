import { arrayMove } from '@dnd-kit/sortable'

// Tasks are ordered by a float `position`. A task dropped between two others
// takes the midpoint, so a move costs one update. Repeated drops at the same
// spot halve the gap each time; below MIN_GAP the column is renumbered.
export const STEP = 1000
export const MIN_GAP = 1e-6

/**
 * The board after dropping `activeId` on `overId` (a task, or a column when
 * `overIsColumn`). Returns null when nothing moves, else
 * `{ tasks, changes: [{ id, position, columnId? }] }`: one change for a plain
 * move, one per task of the column when it had to be renumbered.
 */
export function computeMove(tasks, activeId, overId, overIsColumn, now = Date.now()) {
  const oldIndex = tasks.findIndex((t) => t.id === activeId)
  const newIndex = tasks.findIndex((t) => t.id === overId)
  if (oldIndex === -1 || (!overIsColumn && newIndex === -1)) return null

  const columnId = overIsColumn ? overId : tasks[newIndex].columnId
  const reordered = arrayMove(tasks, oldIndex, newIndex)

  // The column as it will be, in board order, with the moved task in place.
  const column = reordered.filter((t) => t.columnId === columnId || t.id === activeId)
  const at = column.findIndex((t) => t.id === activeId)
  const prev = column[at - 1]
  const next = column[at + 1]

  let position
  if (column.length === 1) position = now
  else if (at === 0) position = next.position / 2
  else if (at === column.length - 1) position = prev.position + STEP
  else position = (prev.position + next.position) / 2

  const tooClose =
    (prev && position - prev.position < MIN_GAP) ||
    (next && next.position - position < MIN_GAP) ||
    position < MIN_GAP

  if (!tooClose) {
    return {
      tasks: reordered.map((t) => (t.id === activeId ? { ...t, columnId, position } : t)),
      changes: [{ id: activeId, position, columnId }],
    }
  }

  // Renumber the whole column: STEP, 2*STEP, … in its new order.
  const renumbered = new Map(column.map((t, i) => [t.id, (i + 1) * STEP]))
  return {
    tasks: reordered.map((t) =>
      renumbered.has(t.id) ? { ...t, columnId, position: renumbered.get(t.id) } : t
    ),
    changes: column.map((t) => ({
      id: t.id,
      position: renumbered.get(t.id),
      ...(t.id === activeId ? { columnId } : {}),
    })),
  }
}
