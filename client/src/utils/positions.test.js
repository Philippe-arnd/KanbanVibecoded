import { describe, it, expect } from 'vitest'
import { computeMove, STEP } from './positions'

const t = (id, columnId, position) => ({ id, columnId, position })

describe('computeMove', () => {
  it('returns null when the dragged task is unknown', () => {
    expect(computeMove([t(1, 'today', 1000)], 9, 1, false)).toBeNull()
  })

  it('puts a task dropped between two others at their midpoint', () => {
    const tasks = [t(1, 'today', 1000), t(2, 'today', 2000), t(3, 'today', 3000)]
    // Drag 3 onto 2: 3 lands between 1 and 2
    const move = computeMove(tasks, 3, 2, false)
    expect(move.changes).toEqual([{ id: 3, position: 1500, columnId: 'today' }])
    expect(move.tasks.find((x) => x.id === 3).position).toBe(1500)
  })

  it('moves a task to another column (dropped on the column)', () => {
    const tasks = [t(1, 'today', 1000), t(2, 'week', 5000)]
    const move = computeMove(tasks, 1, 'week', true)
    expect(move.changes).toHaveLength(1)
    expect(move.changes[0].columnId).toBe('week')
    expect(move.tasks.find((x) => x.id === 1).columnId).toBe('week')
  })

  it('takes the current time in an empty column', () => {
    const move = computeMove([t(1, 'today', 1000)], 1, 'later', true, 123456)
    expect(move.changes).toEqual([{ id: 1, position: 123456, columnId: 'later' }])
  })

  it('appends after the last task with a STEP gap', () => {
    const tasks = [t(1, 'today', 1000), t(2, 'today', 2000), t(3, 'week', 1)]
    // Drag 3 onto 2 from another column: arrayMove puts it after 2
    const move = computeMove(tasks, 3, 2, false)
    const moved = move.tasks.find((x) => x.id === 3)
    expect(moved.columnId).toBe('today')
    expect(move.changes).toHaveLength(1)
  })

  it('renumbers the column when positions get too close', () => {
    const tasks = [t(1, 'today', 1), t(2, 'today', 1 + 1e-7), t(3, 'today', 5000)]
    // Drag 3 onto 2: it would land between 1 and 1+1e-7
    const move = computeMove(tasks, 3, 2, false)
    expect(move.changes).toHaveLength(3)
    const order = [...move.tasks].sort((a, b) => a.position - b.position).map((x) => x.id)
    expect(order).toEqual([1, 3, 2])
    expect(move.changes.map((c) => c.position)).toEqual([STEP, 2 * STEP, 3 * STEP])
  })
})
