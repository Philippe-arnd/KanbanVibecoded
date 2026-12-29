// Server errors and route stats must never carry the account (#242): the real
// SDK runs against a fake OpenLens, and everything it sends is read back.
import { createServer } from 'node:http'
import { gunzipSync } from 'node:zlib'
import { once } from 'node:events'
import { describe, it, expect, vi } from 'vitest'
import express from 'express'
import request from 'supertest'
import { DrizzleQueryError } from 'drizzle-orm'

const USER = 'user-4f2a-secret-id'

describe('OpenLens on the server', () => {
  it('sends errors without the user id', async () => {
    const received = []
    const server = createServer(async (req, res) => {
      const chunks = []
      for await (const chunk of req) chunks.push(chunk)
      const body = Buffer.concat(chunks)
      const zipped = req.headers['content-encoding'] === 'gzip'
      received.push(req.url + (zipped ? gunzipSync(body) : body).toString())
      res.end('{}')
    }).listen(0, '127.0.0.1')
    await once(server, 'listening')
    vi.stubEnv('NODE_ENV', 'production')
    vi.stubEnv('OPENLENS_HOST', `http://127.0.0.1:${server.address().port}`)
    vi.stubEnv('OPENLENS_KEY', 'pk_test')
    vi.stubEnv('OPENLENS_DISABLED', '')
    vi.resetModules()
    try {
      const { lensRequests, lensErrors, lensCapture, lensShutdown } = await import('../openlens.js')
      const app = express()
      app.use(lensRequests())
      app.use((req, res, next) => {
        req.user = { id: USER }
        next()
      })
      app.get('/caught', (req, res) => {
        lensCapture(new Error('caught one'), req)
        res.status(500).end()
      })
      app.get('/thrown', () => {
        throw new Error('thrown one')
      })
      app.get('/query', (req, res) => {
        const cause = new Error('connection refused')
        lensCapture(new DrizzleQueryError('select 1', [USER], cause), req)
        res.status(500).end()
      })
      app.use(lensErrors())
      app.use((err, req, res, _next) => res.status(500).end())
      await request(app).get('/caught').set('x-openlens-session', 'old-session')
      await request(app).get('/thrown')
      await request(app).get('/query')
      await lensShutdown()
      const all = received.join('\n')
      expect(all).toMatch(/caught one/)
      expect(all).toMatch(/thrown one/)
      expect(all).toMatch(/connection refused/)
      expect(all).not.toContain(USER)
    } finally {
      vi.unstubAllEnvs()
      server.close()
    }
  }, 20_000)
})
