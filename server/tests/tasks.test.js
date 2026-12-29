import { describe, it, expect, vi, beforeEach } from 'vitest'
import request from 'supertest'

// Mock db/index.js so withRLS is controllable and no real PG connection is needed
vi.mock('../db/index.js', () => ({
  db: {},
  adminDb: null,
  withRLS: vi.fn(),
}))

// Mock auth to control getSession
vi.mock('../auth.js', async (importOriginal) => {
  const original = await importOriginal()
  return {
    ...original,
    auth: {
      ...original.auth,
      api: {
        ...original.auth.api,
        getSession: vi.fn(),
      },
    },
  }
})

import { app } from '../index.js'
import { auth } from '../auth.js'
import { withRLS } from '../db/index.js'

const mockUser = { id: 'user-123', email: 'test@example.com' }
const mockTask = {
  id: 1,
  title: 'Test Task',
  userId: 'user-123',
  position: 1.0,
  columnId: 'today',
  completed: false,
}

/**
 * Creates a chainable mock Drizzle transaction that actually invokes the withRLS
 * callback, covering the tx callback bodies in index.js for function/line coverage.
 *
 * - For SELECT chains: `tx.select().from().where()` — chain is thenable, resolves to result
 * - For INSERT/UPDATE/DELETE chains: `.returning()` returns a Promise resolving to result
 */
const makeChainableMockTx = (result) => {
  const resolved = Promise.resolve(result)
  const chain = {
    select: vi.fn(() => chain),
    from: vi.fn(() => chain),
    where: vi.fn(() => chain),
    orderBy: vi.fn(() => chain),
    insert: vi.fn(() => chain),
    values: vi.fn(() => chain),
    returning: vi.fn(() => resolved),
    update: vi.fn(() => chain),
    set: vi.fn(() => chain),
    delete: vi.fn(() => chain),
    // Make the chain itself awaitable so `await tx.select().from().where()` works
    then: (resolve, reject) => resolved.then(resolve, reject),
    catch: (reject) => resolved.catch(reject),
  }
  return chain
}

describe('Tasks CRUD API', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    auth.api.getSession.mockResolvedValue({ user: mockUser })
  })

  describe('GET /api/tasks', () => {
    it('returns the tasks ordered by position in SQL', async () => {
      const task1 = { ...mockTask, id: 2, position: 1.0 }
      const task2 = { ...mockTask, id: 1, position: 2.0 }
      const tx = makeChainableMockTx([task1, task2])
      withRLS.mockImplementation(async (userId, callback) => callback(tx))

      const res = await request(app).get('/api/tasks')

      expect(res.status).toBe(200)
      expect(res.body).toHaveLength(2)
      expect(res.body[0].position).toBe(1.0)
      expect(tx.orderBy).toHaveBeenCalledTimes(1)
    })

    it('calls withRLS with the authenticated user id', async () => {
      withRLS.mockImplementation(async (userId, callback) => {
        expect(userId).toBe(mockUser.id)
        return await callback(makeChainableMockTx([]))
      })

      await request(app).get('/api/tasks')
    })

    it('returns 500 when database query fails', async () => {
      withRLS.mockRejectedValue(new Error('DB connection error'))

      const res = await request(app).get('/api/tasks')

      expect(res.status).toBe(500)
      expect(res.body).toEqual({ error: 'Failed to fetch tasks' })
    })
  })

  describe('POST /api/tasks', () => {
    it('creates a task and returns it', async () => {
      withRLS.mockImplementation(async (userId, callback) => {
        return await callback(makeChainableMockTx([mockTask]))
      })

      const res = await request(app)
        .post('/api/tasks')
        .send({ title: 'Test Task', position: 1.0, columnId: 'today' })

      expect(res.status).toBe(200)
      expect(res.body).toEqual([mockTask])
    })

    it('attaches userId from session when creating task', async () => {
      withRLS.mockImplementation(async (userId, callback) => {
        expect(userId).toBe(mockUser.id)
        return await callback(makeChainableMockTx([mockTask]))
      })

      await request(app).post('/api/tasks').send({ title: 'New Task', position: 1.0 })
    })

    it('stores only the writable fields, with the session user as owner', async () => {
      const tx = makeChainableMockTx([mockTask])
      withRLS.mockImplementation(async (userId, callback) => callback(tx))

      await request(app)
        .post('/api/tasks')
        .send({
          title: 'T',
          position: 1,
          id: 42,
          userId: 'attacker-id',
          createdAt: '2000-01-01',
          subtasks: [{ id: 'a', title: 'x', completed: true, extra: 'dropped' }],
        })

      expect(tx.values).toHaveBeenCalledWith({
        title: 'T',
        position: 1,
        subtasks: [{ id: 'a', title: 'x', completed: true }],
        userId: mockUser.id,
      })
    })

    it.each([
      [{ position: 1 }, 'title is required'],
      [{ title: 'T' }, 'position is required'],
      [{ title: '', position: 1 }, 'invalid title'],
      [{ title: 'T', position: 1, columnId: 'nope' }, 'invalid columnId'],
      [{ title: 'T', position: 1, type: 'admin' }, 'invalid type'],
      [{ title: 'T', position: 'x' }, 'invalid position'],
      [{ title: 'T', position: 1, subtasks: 'x' }, 'subtasks must be an array'],
      [{ title: 'T', position: 1, subtasks: [{ title: 'x' }] }, 'invalid subtask id'],
      [{ title: 'x'.repeat(4001), position: 1 }, 'invalid title'],
    ])('rejects an invalid body with 400 (%j)', async (body, error) => {
      const res = await request(app).post('/api/tasks').send(body)

      expect(res.status).toBe(400)
      expect(res.body).toEqual({ error })
      expect(withRLS).not.toHaveBeenCalled()
    })

    it('returns 500 when database insert fails', async () => {
      withRLS.mockRejectedValue(new Error('DB error'))

      const res = await request(app).post('/api/tasks').send({ title: 'Test Task', position: 1.0 })

      expect(res.status).toBe(500)
      expect(res.body).toEqual({ error: 'Failed to create task' })
    })
  })

  describe('PUT /api/tasks/:id', () => {
    it('updates a task and returns the updated result', async () => {
      const updated = { ...mockTask, title: 'Updated Title' }
      withRLS.mockImplementation(async (userId, callback) => {
        return await callback(makeChainableMockTx([updated]))
      })

      const res = await request(app).put('/api/tasks/1').send({ title: 'Updated Title' })

      expect(res.status).toBe(200)
      expect(res.body[0].title).toBe('Updated Title')
    })

    it('strips userId, id and createdAt from the update', async () => {
      const tx = makeChainableMockTx([mockTask])
      withRLS.mockImplementation(async (userId, callback) => callback(tx))

      const res = await request(app)
        .put('/api/tasks/1')
        .send({ title: 'x', userId: 'attacker-id', id: 7, createdAt: '2000-01-01' })

      expect(res.status).toBe(200)
      expect(tx.set).toHaveBeenCalledWith({ title: 'x' })
    })

    it('returns 400 when nothing writable is sent', async () => {
      const res = await request(app).put('/api/tasks/1').send({ userId: 'attacker-id' })

      expect(res.status).toBe(400)
      expect(withRLS).not.toHaveBeenCalled()
    })

    it.each(['abc', '0', '-1', '1.5', 'tmp-123'])('returns 400 for task id %s', async (id) => {
      const res = await request(app).put(`/api/tasks/${id}`).send({ title: 'x' })

      expect(res.status).toBe(400)
      expect(res.body).toEqual({ error: 'Invalid task id' })
    })

    it('returns 403 when task is not found or not owned by user', async () => {
      withRLS.mockImplementation(async (userId, callback) => {
        return await callback(makeChainableMockTx([])) // empty = RLS blocked
      })

      const res = await request(app).put('/api/tasks/999').send({ title: 'Hack' })

      expect(res.status).toBe(403)
      expect(res.body).toEqual({ error: 'Forbidden or Not Found' })
    })

    it('returns 500 when database update fails', async () => {
      withRLS.mockRejectedValue(new Error('DB error'))

      const res = await request(app).put('/api/tasks/1').send({ title: 'x' })

      expect(res.status).toBe(500)
      expect(res.body).toEqual({ error: 'Failed to update task' })
    })
  })

  describe('DELETE /api/tasks (batch)', () => {
    it('deletes the listed tasks of the user in one statement', async () => {
      const tx = makeChainableMockTx([{ id: 1 }, { id: 2 }])
      withRLS.mockImplementation(async (userId, callback) => callback(tx))

      const res = await request(app)
        .delete('/api/tasks')
        .send({ ids: [1, 2, 2] })

      expect(res.status).toBe(200)
      expect(res.body).toEqual({ deleted: 2 })
      // To the trash, not gone for good
      expect(tx.update).toHaveBeenCalledTimes(1)
      expect(tx.set).toHaveBeenCalledWith({ deletedAt: expect.any(Date) })
    })

    it.each([[{}], [{ ids: [] }], [{ ids: ['x'] }], [{ ids: Array(501).fill(1) }]])(
      'rejects %j with 400',
      async (body) => {
        const res = await request(app).delete('/api/tasks').send(body)

        expect(res.status).toBe(400)
        expect(withRLS).not.toHaveBeenCalled()
      }
    )

    it('returns 500 when the database fails', async () => {
      withRLS.mockRejectedValue(new Error('DB error'))

      const res = await request(app)
        .delete('/api/tasks')
        .send({ ids: [1] })

      expect(res.status).toBe(500)
    })
  })

  describe('PUT /api/tasks/positions', () => {
    it('updates every position in one transaction', async () => {
      const tx = makeChainableMockTx([{ id: 1 }])
      withRLS.mockImplementation(async (userId, callback) => callback(tx))

      const res = await request(app)
        .put('/api/tasks/positions')
        .send({
          positions: [
            { id: 1, position: 1000, columnId: 'week' },
            { id: 2, position: 2000 },
          ],
        })

      expect(res.status).toBe(200)
      expect(res.body).toEqual({ updated: 2 })
      expect(withRLS).toHaveBeenCalledTimes(1)
      expect(tx.set).toHaveBeenNthCalledWith(1, { position: 1000, columnId: 'week' })
      expect(tx.set).toHaveBeenNthCalledWith(2, { position: 2000 })
    })

    it.each([
      [{ positions: [] }],
      [{ positions: [{ id: 'x', position: 1 }] }],
      [{ positions: [{ id: 1 }] }],
      [{ positions: [{ id: 1, position: 1, columnId: 'nope' }] }],
    ])('rejects %j with 400', async (body) => {
      const res = await request(app).put('/api/tasks/positions').send(body)

      expect(res.status).toBe(400)
      expect(withRLS).not.toHaveBeenCalled()
    })

    it('returns 500 when the database fails', async () => {
      withRLS.mockRejectedValue(new Error('DB error'))

      const res = await request(app)
        .put('/api/tasks/positions')
        .send({ positions: [{ id: 1, position: 1 }] })

      expect(res.status).toBe(500)
    })
  })

  describe('DELETE /api/tasks/:id', () => {
    it('deletes a task and returns success', async () => {
      withRLS.mockImplementation(async (userId, callback) => {
        return await callback(makeChainableMockTx([mockTask]))
      })

      const res = await request(app).delete('/api/tasks/1')

      expect(res.status).toBe(200)
      expect(res.body).toEqual({ success: true })
    })

    it('returns 403 when task is not found or not owned by user', async () => {
      withRLS.mockImplementation(async (userId, callback) => {
        return await callback(makeChainableMockTx([])) // empty = RLS blocked
      })

      const res = await request(app).delete('/api/tasks/999')

      expect(res.status).toBe(403)
      expect(res.body).toEqual({ error: 'Forbidden or Not Found' })
    })

    it('returns 500 when database delete fails', async () => {
      withRLS.mockRejectedValue(new Error('DB error'))

      const res = await request(app).delete('/api/tasks/1')

      expect(res.status).toBe(500)
      expect(res.body).toEqual({ error: 'Failed to delete task' })
    })
  })

  describe('Session middleware error handling', () => {
    it('returns 500 when getSession throws an unexpected error', async () => {
      auth.api.getSession.mockRejectedValue(new Error('Auth service unavailable'))

      const res = await request(app).get('/api/tasks')

      expect(res.status).toBe(500)
      expect(res.body).toEqual({ error: 'Internal Server Error' })
    })
  })

  describe('decryption failures', () => {
    it('shows a row that does not decrypt as unreadable instead of failing the board', async () => {
      // Without TASKS_ENCRYPTION_KEY (tests), a v1 value cannot be read
      withRLS.mockImplementation(async (userId, callback) =>
        callback(makeChainableMockTx([{ ...mockTask, title: 'v1:AAAA' }]))
      )

      const res = await request(app).get('/api/tasks')

      expect(res.status).toBe(200)
      expect(res.body[0].title).toBe('(unreadable task)')
    })
  })

  describe('API catch-all 404', () => {
    it('returns 404 JSON for unknown API routes', async () => {
      const res = await request(app).get('/api/unknown-route-xyz')

      expect(res.status).toBe(404)
      expect(res.body).toEqual({ error: 'Not Found' })
    })
  })

  describe('Client routes', () => {
    it.each(['/app', '/login', '/reset-password', '/privacy'])(
      'attempts to serve the React app for %s',
      async (p) => {
        // /app, /login and /reset-password get React's index.html. In tests client/dist/index.html
        // does not exist, so Express answers with an error, but not the 404 JSON.
        const res = await request(app).get(p)

        expect(res.body).not.toEqual({ error: 'Not Found' })
      }
    )

    it.each(['/dashboard', '/.env', '/wp-login.php', '/assets/missing.js'])(
      'returns 404 for an unknown path (%s)',
      async (p) => {
        const res = await request(app).get(p)

        expect(res.status).toBe(404)
        expect(res.body).toEqual({ error: 'Not Found' })
      }
    )
  })
})
