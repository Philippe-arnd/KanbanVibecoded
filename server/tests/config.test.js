import { describe, it, expect, vi } from 'vitest'
import request from 'supertest'
import { app } from '../index.js'

describe('Configuration Tests', () => {
  it('should have CORS configured for local development', async () => {
    const res = await request(app)
      .options('/api/tasks')
      .set('Origin', 'http://localhost:5173')
      .set('Access-Control-Request-Method', 'GET')

    expect(res.headers['access-control-allow-origin']).toBe('http://localhost:5173')
    expect(res.headers['access-control-allow-credentials']).toBe('true')
  })

  it('should handle missing origin in CORS gracefully (e.g. for same-origin or mobile)', async () => {
    const res = await request(app).get('/api/health')
    expect(res.status).toBe(200)
  })

  it('should include BETTER_AUTH_BASE_URL in CORS allowed origins when set', async () => {
    // Covers the `if (process.env.BETTER_AUTH_BASE_URL)` branch in CORS origin callback
    vi.stubEnv('BETTER_AUTH_BASE_URL', 'http://app.example.com')

    const res = await request(app)
      .options('/api/tasks')
      .set('Origin', 'http://app.example.com')
      .set('Access-Control-Request-Method', 'GET')

    expect(res.headers['access-control-allow-origin']).toBe('http://app.example.com')

    vi.unstubAllEnvs()
  })

  it('sends no CORS headers to an unknown origin (credentialed API)', async () => {
    const res = await request(app)
      .options('/api/tasks')
      .set('Origin', 'http://unknown.origin.example.com')
      .set('Access-Control-Request-Method', 'GET')

    expect(res.headers['access-control-allow-origin']).toBeUndefined()
  })

  it('sends the security headers', async () => {
    const res = await request(app).get('/api/health')

    expect(res.headers['content-security-policy']).toContain("frame-ancestors 'none'")
    expect(res.headers['content-security-policy']).toContain("default-src 'self'")
    expect(res.headers['x-content-type-options']).toBe('nosniff')
    expect(res.headers['x-frame-options']).toBe('DENY')
    expect(res.headers['referrer-policy']).toBe('strict-origin-when-cross-origin')
    expect(res.headers['x-powered-by']).toBeUndefined()
  })
})

describe('db/index.js branch coverage', () => {
  it('adminDb is null when ADMIN_DATABASE_URL is not set', async () => {
    // Cover the `adminUrl ? new pg.Pool(...) : null` false branch by
    // re-initialising the module with ADMIN_DATABASE_URL unset.
    vi.stubEnv('ADMIN_DATABASE_URL', '')
    vi.resetModules()

    const { adminDb } = await import('../db/index.js')

    expect(adminDb).toBeNull()

    vi.unstubAllEnvs()
    vi.resetModules()
  })

  it('no warning is emitted when DATABASE_URL and ADMIN_DATABASE_URL differ', async () => {
    // Cover the `adminUrl === standardUrl` false branch
    vi.stubEnv('DATABASE_URL', 'postgresql://app_user:pw@localhost:5432/kanban_test')
    vi.stubEnv('ADMIN_DATABASE_URL', 'postgresql://postgres:pw@localhost:5432/kanban_test')
    vi.resetModules()

    const warnSpy = vi.spyOn(console, 'warn')
    await import('../db/index.js')

    expect(warnSpy).not.toHaveBeenCalled()

    warnSpy.mockRestore()
    vi.unstubAllEnvs()
    vi.resetModules()
  })
})
