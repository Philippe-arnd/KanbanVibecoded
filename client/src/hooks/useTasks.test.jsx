import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { renderHook, act, waitFor } from '@testing-library/react'
import { useTasks, SAVE_DELAY_MS, UNDO_DELAY_MS } from './useTasks'
import { settleWork } from '../utils/pendingWork'

const session = { user: { id: 'u1' } }
const serverTasks = [
  {
    id: 1,
    title: 'one',
    columnId: 'today',
    type: 'pro',
    completed: false,
    position: 1000,
    subtasks: [],
  },
  {
    id: 2,
    title: 'two',
    columnId: 'today',
    type: 'pro',
    completed: true,
    position: 2000,
    subtasks: [],
  },
]

const json = (body, status = 200) =>
  Promise.resolve({ ok: status < 400, status, json: () => Promise.resolve(body) })

let fetchMock

beforeEach(() => {
  fetchMock = vi.fn((url, init = {}) => {
    if (url === '/api/tasks' && (init.method ?? 'GET') === 'GET') return json(serverTasks)
    return json({ ok: true })
  })
  vi.stubGlobal('fetch', fetchMock)
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

const calls = (method) =>
  fetchMock.mock.calls.filter(([, init = {}]) => (init.method ?? 'GET') === method)

async function setup(options) {
  const hook = renderHook(() => useTasks(session, options))
  await waitFor(() => expect(hook.result.current.tasks).toHaveLength(2))
  return hook
}

describe('useTasks', () => {
  it('loads the tasks of the signed-in user', async () => {
    const { result } = await setup()
    expect(result.current.tasks.map((t) => t.id)).toEqual([1, 2])
  })

  it('returns no tasks without a session', () => {
    const { result } = renderHook(() => useTasks(null))
    expect(result.current.tasks).toEqual([])
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('sends pending edits and deletions before an update, and waits for them', async () => {
    const { result } = await setup()
    const answers = []
    fetchMock.mockImplementation(
      () =>
        new Promise((resolve) => answers.push(() => resolve({ ok: true, json: async () => ({}) })))
    )
    act(() => {
      result.current.updateTask({ id: 1, title: 'one!', subtasks: [] })
      result.current.deleteTask(2)
    })
    const settled = vi.fn()
    const done = settleWork().then(settled)
    await waitFor(() => expect(answers).toHaveLength(2))
    expect(calls('PUT')).toHaveLength(1)
    expect(calls('DELETE')).toHaveLength(1)
    expect(settled).not.toHaveBeenCalled()
    answers.forEach((answer) => answer())
    await done
  })

  it('debounces modal edits into one PUT', async () => {
    const { result } = await setup()
    vi.useFakeTimers()
    act(() => {
      result.current.updateTask({ id: 1, title: 'o', subtasks: [] })
      result.current.updateTask({ id: 1, title: 'on', subtasks: [] })
      result.current.updateTask({ id: 1, title: 'one!', subtasks: [] })
    })
    expect(result.current.tasks[0].title).toBe('one!')
    expect(calls('PUT')).toHaveLength(0)
    act(() => vi.advanceTimersByTime(SAVE_DELAY_MS))
    expect(calls('PUT')).toHaveLength(1)
    expect(JSON.parse(calls('PUT')[0][1].body)).toEqual({ title: 'one!', subtasks: [] })
  })

  it('keeps the other fields when the modal sends a stale task', async () => {
    const { result } = await setup()
    await act(() => result.current.toggleTask(1))
    act(() => result.current.updateTask({ id: 1, title: 'x', subtasks: [], completed: false }))
    expect(result.current.tasks[0].completed).toBe(true)
  })

  it('flushTask sends a pending edit at once', async () => {
    const { result } = await setup()
    act(() => result.current.updateTask({ id: 1, title: 'now', subtasks: [] }))
    act(() => result.current.flushTask(1))
    expect(calls('PUT')).toHaveLength(1)
  })

  it('deletes after the undo delay, in one request', async () => {
    const { result } = await setup()
    vi.useFakeTimers()
    act(() => {
      result.current.deleteTask(1)
    })
    expect(result.current.tasks.map((t) => t.id)).toEqual([2])
    expect(calls('DELETE')).toHaveLength(0)
    act(() => vi.advanceTimersByTime(UNDO_DELAY_MS))
    expect(calls('DELETE')).toHaveLength(1)
    expect(JSON.parse(calls('DELETE')[0][1].body)).toEqual({ ids: [1] })
  })

  it('undo brings the task back and sends nothing', async () => {
    const { result } = await setup()
    vi.useFakeTimers()
    let undo
    act(() => {
      undo = result.current.deleteTask(1)
    })
    act(() => undo())
    expect(result.current.tasks.map((t) => t.id)).toEqual([1, 2])
    act(() => vi.advanceTimersByTime(UNDO_DELAY_MS))
    expect(calls('DELETE')).toHaveLength(0)
  })

  it('clears the completed tasks of a column', async () => {
    const { result } = await setup()
    vi.useFakeTimers()
    act(() => {
      result.current.clearCompletedTasks('today', 'pro')
    })
    expect(result.current.tasks.map((t) => t.id)).toEqual([1])
    act(() => vi.advanceTimersByTime(UNDO_DELAY_MS))
    expect(JSON.parse(calls('DELETE')[0][1].body)).toEqual({ ids: [2] })
  })

  it('reports a refused write and reloads the board', async () => {
    const onError = vi.fn()
    const { result } = await setup({ onError })
    fetchMock.mockImplementation((url, init = {}) =>
      (init.method ?? 'GET') === 'PUT' ? json({ error: 'nope' }, 500) : json(serverTasks)
    )
    await act(() => result.current.toggleTask(1))
    await waitFor(() => expect(onError).toHaveBeenCalledTimes(1))
    // The reload puts the server's state back
    await waitFor(() => expect(result.current.tasks[0].completed).toBe(false))
  })

  it('reports when the tasks cannot be loaded', async () => {
    const onError = vi.fn()
    fetchMock.mockImplementation(() => Promise.reject(new TypeError('offline')))
    renderHook(() => useTasks(session, { onError }))
    await waitFor(() => expect(onError).toHaveBeenCalledTimes(1))
  })

  it('does not save an empty title, only the subtasks', async () => {
    const { result } = await setup()
    vi.useFakeTimers()
    act(() => result.current.updateTask({ id: 1, title: '  ', subtasks: [] }))
    act(() => vi.advanceTimersByTime(SAVE_DELAY_MS))
    expect(JSON.parse(calls('PUT')[0][1].body)).toEqual({ subtasks: [] })
  })

  it('never writes back a task the server could not decrypt', async () => {
    fetchMock.mockImplementation((url, init = {}) =>
      (init.method ?? 'GET') === 'GET'
        ? json([
            { ...serverTasks[0], title: '(unreadable task)', unreadable: true },
            serverTasks[1],
          ])
        : json({ ok: true })
    )
    const { result } = await setup()
    vi.useFakeTimers()
    act(() => result.current.updateTask({ id: 1, title: 'typed over', subtasks: [] }))
    act(() => vi.advanceTimersByTime(SAVE_DELAY_MS))
    expect(calls('PUT')).toHaveLength(0)
  })

  it(
    'deletes a task created moments ago once its id is known',
    async () => {
      let answerPost
      fetchMock.mockImplementation((url, init = {}) => {
        const method = init.method ?? 'GET'
        if (method === 'GET') return json(serverTasks)
        if (method === 'POST')
          return new Promise((resolve) => {
            answerPost = () =>
              resolve({
                ok: true,
                status: 200,
                json: () =>
                  Promise.resolve([{ ...serverTasks[0], id: 42, title: 'new', position: 3000 }]),
              })
          })
        return json({ ok: true })
      })
      const { result } = await setup()
      let adding
      act(() => {
        adding = result.current.addTask('new', 'pro')
      })
      const tempId = result.current.tasks.find((t) => t.title === 'new').id
      act(() => {
        result.current.deleteTask(tempId)
      })
      await act(async () => {
        answerPost()
        await adding
      })
      // Not put back on the board, and deleted on the server after the undo delay
      expect(result.current.tasks.map((t) => t.id)).toEqual([1, 2])
      await waitFor(() => expect(calls('DELETE')).toHaveLength(1), {
        timeout: UNDO_DELAY_MS + 1000,
      })
      expect(JSON.parse(calls('DELETE')[0][1].body)).toEqual({ ids: [42] })
    },
    UNDO_DELAY_MS + 3000
  )
})
