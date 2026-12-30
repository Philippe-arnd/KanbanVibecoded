import { afterEach, expect, it, vi } from 'vitest'
import { act, cleanup, render, screen } from '@testing-library/react'
import { DndContext } from '@dnd-kit/core'
import { KanbanColumn } from './KanbanColumn'

vi.mock('react', async (original) => {
  const react = await original()
  return { ...react, startTransition: (fn) => later.push(fn) }
})
const later = vi.hoisted(() => [])
afterEach(cleanup)

const list = (n) =>
  Array.from({ length: n }, (_, i) => ({ id: `t${i}`, title: `task ${i}`, columnId: 'today' }))
const column = (tasks) => (
  <DndContext>
    <KanbanColumn col={{ id: 'today', title: 'Today', headerBg: '' }} tasks={tasks} />
  </DndContext>
)
const cards = () => screen.getAllByLabelText('Complete task').length

it('draws the top of a long column first, then all of it', () => {
  const { rerender } = render(column(list(200)))
  expect(cards()).toBe(20)
  screen.getByText('200') // the count is the real one from the start
  act(() => later.splice(0).forEach((fn) => fn()))
  expect(cards()).toBe(200)
  rerender(column(list(201))) // a task added by hand is there at once
  expect(cards()).toBe(201)
})
