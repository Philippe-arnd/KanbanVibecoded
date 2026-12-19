import { describe, it, expect, vi, afterEach } from 'vitest'
import request from 'supertest'

const { pingDb } = vi.hoisted(() => ({ pingDb: vi.fn() }))
vi.mock('../db/index.js', async (importOriginal) => ({ ...(await importOriginal()), pingDb }))

const { app } = await import('../index.js')

describe('/api/health outside tests', () => {
  afterEach(() => {
    vi.unstubAllEnvs()
    pingDb.mockReset()
  })

  it('is ok when the database answers', async () => {
    vi.stubEnv('NODE_ENV', 'production')
    pingDb.mockResolvedValue()
    const res = await request(app).get('/api/health')
    expect(res.status).toBe(200)
    expect(pingDb).toHaveBeenCalledOnce()
  })

  it('answers 503 when the database is unreachable', async () => {
    vi.stubEnv('NODE_ENV', 'production')
    pingDb.mockRejectedValue(new Error('ECONNREFUSED'))
    const res = await request(app).get('/api/health')
    expect(res.status).toBe(503)
    expect(res.body).toEqual({ status: 'error', database: 'unreachable' })
  })
})

describe('/api/health while draining', () => {
  it('answers 503 and closes the connection after SIGTERM', async () => {
    const { startDraining } = await import('../lifecycle.js')
    startDraining()
    const res = await request(app).get('/api/health')
    expect(res.status).toBe(503)
    expect(res.body).toEqual({ status: 'draining' })
    expect(res.headers.connection).toBe('close')
  })
})
