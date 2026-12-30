import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { renderHook, act, cleanup, waitFor } from '@testing-library/react'
import { useTasks, REFRESH_MS, SAVE_DELAY_MS, UNDO_DELAY_MS } from './useTasks'
import { settleWork } from '../utils/pendingWork'

const session = { user: { id: 'u1' } }
const ONE = '00000000-0000-4000-8000-000000000001'
const TWO = '00000000-0000-4000-8000-000000000002'
const NEW = '00000000-0000-4000-8000-000000000042'
const serverTasks = [
  {
    id: ONE,
    title: 'one',
    columnId: 'today',
    type: 'pro',
    completed: false,
    position: 1000,
    subtasks: [],
  },
  {
    id: TWO,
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

// GET /api/v1/sync: the whole board, or what `changed` says
const board = (tasks, changed = tasks) =>
  json({ changed, ids: tasks.map((t) => t.id), hasMore: false, cursor: 'c1' })

let fetchMock

beforeEach(() => {
  fetchMock = vi.fn((url, init = {}) => {
    if (url === '/api/v1/sync' && (init.method ?? 'GET') === 'GET') return board(serverTasks)
    return json({ ok: true })
  })
  vi.stubGlobal('fetch', fetchMock)
})

afterEach(() => {
  cleanup()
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
    expect(result.current.tasks.map((t) => t.id)).toEqual([ONE, TWO])
  })

  describe('a board of several pages', () => {
    const THREE = '00000000-0000-4000-8000-000000000003'
    const third = { ...serverTasks[0], id: THREE, title: 'three', position: 1500 }
    const everything = [...serverTasks, third]
    let answerSecond
    // The first page is there; the second one waits for answerSecond().
    async function halfway(options) {
      fetchMock.mockImplementation((url, init = {}) => {
        if ((init.method ?? 'GET') !== 'GET') return json({ ok: true })
        if (url === '/api/v1/sync')
          return json({ changed: serverTasks, ids: [], hasMore: true, cursor: 'p1' })
        return new Promise((resolve) => {
          answerSecond = (page) =>
            resolve(
              page ??
                json({
                  changed: [third],
                  ids: everything.map((t) => t.id),
                  hasMore: false,
                  cursor: 'c1',
                })
            )
        })
      })
      const hook = await setup(options)
      expect(hook.result.current.loading).toBe(true)
      return hook
    }
    const refocus = () => act(async () => void window.dispatchEvent(new Event('focus')))

    it('shows the first page before the second one arrives', async () => {
      const { result } = await halfway()
      await act(async () => answerSecond())
      expect(result.current.tasks.map((t) => t.id)).toEqual([ONE, THREE, TWO])
      expect(result.current.loading).toBe(false)
      await refocus()
      expect(fetchMock.mock.lastCall[0]).toBe('/api/v1/sync?cursor=c1')
    })

    it('keeps what the user does meanwhile', async () => {
      const { result } = await halfway()
      await act(() => result.current.toggleTask(ONE))
      act(() => void result.current.deleteTask(TWO))
      await act(async () => answerSecond())
      expect(result.current.tasks.map((t) => [t.id, t.completed])).toEqual([
        [ONE, true],
        [THREE, false],
      ])
      // The next refresh starts again from the first page: nothing changed elsewhere is lost.
      vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible')
      await refocus()
      expect(fetchMock.mock.lastCall[0]).toBe('/api/v1/sync?cursor=p1')
    })

    it('does not bring back a task deleted for good meanwhile', async () => {
      const { result } = await halfway()
      act(() => void result.current.deleteTask(TWO))
      await act(() => result.current.flushPending())
      expect(calls('DELETE')).toHaveLength(1)
      await act(async () => answerSecond())
      expect(result.current.tasks.map((t) => t.id)).toEqual([ONE, THREE])
    })

    it('says so when the rest does not arrive', async () => {
      const onError = vi.fn()
      const { result } = await halfway({ onError })
      await act(async () => answerSecond(json({ error: { message: 'down' } }, 500)))
      expect(onError).toHaveBeenCalledWith(expect.stringMatching(/Some of your tasks are missing/))
      expect(result.current.tasks).toHaveLength(2)
    })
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
      result.current.updateTask({ id: ONE, title: 'one!', subtasks: [] })
      result.current.deleteTask(TWO)
    })
    const settled = vi.fn()
    const done = settleWork().then(settled)
    await waitFor(() => expect(answers).toHaveLength(2))
    expect(calls('PATCH')).toHaveLength(1)
    expect(calls('DELETE')).toHaveLength(1)
    expect(settled).not.toHaveBeenCalled()
    answers.forEach((answer) => answer())
    await done
  })

  it('debounces modal edits into one PATCH', async () => {
    const { result } = await setup()
    vi.useFakeTimers()
    act(() => {
      result.current.updateTask({ id: ONE, title: 'o', subtasks: [] })
      result.current.updateTask({ id: ONE, title: 'on', subtasks: [] })
      result.current.updateTask({ id: ONE, title: 'one!', subtasks: [] })
    })
    expect(result.current.tasks[0].title).toBe('one!')
    expect(calls('PATCH')).toHaveLength(0)
    act(() => vi.advanceTimersByTime(SAVE_DELAY_MS))
    expect(calls('PATCH')).toHaveLength(1)
    expect(JSON.parse(calls('PATCH')[0][1].body)).toEqual({ title: 'one!', subtasks: [] })
  })

  it('keeps the other fields when the modal sends a stale task', async () => {
    const { result } = await setup()
    await act(() => result.current.toggleTask(ONE))
    act(() => result.current.updateTask({ id: ONE, title: 'x', subtasks: [], completed: false }))
    expect(result.current.tasks[0].completed).toBe(true)
  })

  it('flushTask sends a pending edit at once', async () => {
    const { result } = await setup()
    act(() => result.current.updateTask({ id: ONE, title: 'now', subtasks: [] }))
    act(() => result.current.flushTask(ONE))
    expect(calls('PATCH')).toHaveLength(1)
  })

  it('deletes after the undo delay, in one request', async () => {
    const { result } = await setup()
    vi.useFakeTimers()
    act(() => {
      result.current.deleteTask(ONE)
    })
    expect(result.current.tasks.map((t) => t.id)).toEqual([TWO])
    expect(calls('DELETE')).toHaveLength(0)
    act(() => vi.advanceTimersByTime(UNDO_DELAY_MS))
    expect(calls('DELETE')).toHaveLength(1)
    expect(JSON.parse(calls('DELETE')[0][1].body)).toEqual({ ids: [ONE] })
  })

  it('undo brings the task back and sends nothing', async () => {
    const { result } = await setup()
    vi.useFakeTimers()
    let undo
    act(() => {
      undo = result.current.deleteTask(ONE)
    })
    act(() => undo())
    expect(result.current.tasks.map((t) => t.id)).toEqual([ONE, TWO])
    act(() => vi.advanceTimersByTime(UNDO_DELAY_MS))
    expect(calls('DELETE')).toHaveLength(0)
  })

  it('clears the completed tasks of a column', async () => {
    const { result } = await setup()
    vi.useFakeTimers()
    act(() => {
      result.current.clearCompletedTasks('today', 'pro')
    })
    expect(result.current.tasks.map((t) => t.id)).toEqual([ONE])
    act(() => vi.advanceTimersByTime(UNDO_DELAY_MS))
    expect(JSON.parse(calls('DELETE')[0][1].body)).toEqual({ ids: [TWO] })
  })

  it('reports a refused write and reloads the board', async () => {
    const onError = vi.fn()
    const { result } = await setup({ onError })
    fetchMock.mockImplementation((url, init = {}) =>
      (init.method ?? 'GET') === 'PATCH' ? json({ error: 'nope' }, 500) : board(serverTasks)
    )
    await act(() => result.current.toggleTask(ONE))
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
    act(() => result.current.updateTask({ id: ONE, title: '  ', subtasks: [] }))
    act(() => vi.advanceTimersByTime(SAVE_DELAY_MS))
    expect(JSON.parse(calls('PATCH')[0][1].body)).toEqual({ subtasks: [] })
  })

  it('never writes back a task the server could not decrypt', async () => {
    fetchMock.mockImplementation((url, init = {}) =>
      (init.method ?? 'GET') === 'GET'
        ? board([
            { ...serverTasks[0], title: '(unreadable task)', unreadable: true },
            serverTasks[1],
          ])
        : json({ ok: true })
    )
    const { result } = await setup()
    vi.useFakeTimers()
    act(() => result.current.updateTask({ id: ONE, title: 'typed over', subtasks: [] }))
    act(() => vi.advanceTimersByTime(SAVE_DELAY_MS))
    expect(calls('PATCH')).toHaveLength(0)
  })

  it(
    'deletes a task created moments ago once its id is known',
    async () => {
      let answerPost
      fetchMock.mockImplementation((url, init = {}) => {
        const method = init.method ?? 'GET'
        if (method === 'GET') return board(serverTasks)
        if (method === 'POST')
          return new Promise((resolve) => {
            answerPost = () =>
              resolve({
                ok: true,
                status: 200,
                json: () =>
                  Promise.resolve({ ...serverTasks[0], id: NEW, title: 'new', position: 3000 }),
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
      expect(result.current.tasks.map((t) => t.id)).toEqual([ONE, TWO])
      await waitFor(() => expect(calls('DELETE')).toHaveLength(1), {
        timeout: UNDO_DELAY_MS + 1000,
      })
      expect(JSON.parse(calls('DELETE')[0][1].body)).toEqual({ ids: [NEW] })
    },
    UNDO_DELAY_MS + 3000
  )

  it('moves a task next to its new neighbour, and takes the server’s position', async () => {
    const { result } = await setup()
    fetchMock.mockImplementation(() => json({ ...serverTasks[0], position: 7000 }))
    act(() => result.current.moveTask({ id: ONE }, { id: TWO, data: { current: {} } }))
    expect(result.current.tasks.map((t) => t.id)).toEqual([TWO, ONE])
    await waitFor(() => expect(result.current.tasks[1].position).toBe(7000))
    const [url, init] = calls('POST')[0]
    expect(url).toBe(`/api/v1/tasks/${ONE}/move`)
    expect(JSON.parse(init.body)).toEqual({ columnId: 'today', after: TWO })
  })

  describe('changes made elsewhere', () => {
    const refocus = () => act(async () => void window.dispatchEvent(new Event('focus')))
    const elsewhere = [{ ...serverTasks[0], title: 'changed by an agent' }]

    it('come in when the app is back in front, and after a while', async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true })
      const { result } = await setup()
      fetchMock.mockImplementation(() => board(elsewhere))
      await refocus()
      expect(fetchMock.mock.lastCall[0]).toBe('/api/v1/sync?cursor=c1')
      expect(result.current.tasks.map((t) => t.title)).toEqual(['changed by an agent'])
      fetchMock.mockImplementation(() => board([...elsewhere, serverTasks[1]], [serverTasks[1]]))
      await act(async () => void (await vi.advanceTimersByTimeAsync(REFRESH_MS)))
      expect(result.current.tasks).toHaveLength(2)
    })

    it('never overwrite an edit that is not saved yet', async () => {
      const { result } = await setup()
      fetchMock.mockClear()
      act(() => result.current.updateTask({ id: ONE, title: 'typing', subtasks: [] }))
      await refocus()
      expect(fetchMock).not.toHaveBeenCalled()
    })

    it('are dropped when the user acts while they are on their way', async () => {
      const { result } = await setup()
      let answer
      fetchMock.mockImplementation((url) =>
        url.includes('sync')
          ? new Promise((resolve) => (answer = () => resolve(board(elsewhere))))
          : json({ ok: true })
      )
      await refocus()
      await act(() => result.current.toggleTask(ONE))
      await act(async () => answer())
      expect(result.current.tasks[0]).toMatchObject({ title: 'one', completed: true })
      expect(result.current.tasks).toHaveLength(2)
    })

    it('do not bring back a task whose deletion can still be undone', async () => {
      const { result } = await setup()
      act(() => void result.current.deleteTask(ONE))
      fetchMock.mockImplementation(() => board(serverTasks))
      await refocus()
      expect(result.current.tasks.map((t) => t.id)).toEqual([TWO])
    })

    it('wait while a task is open', async () => {
      await setup({ paused: true })
      fetchMock.mockClear()
      await refocus()
      expect(fetchMock).not.toHaveBeenCalled()
    })
  })
})
