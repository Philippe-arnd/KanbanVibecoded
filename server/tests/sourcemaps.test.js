import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { mkdtemp, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { uploadSourcemaps } from '../openlens.js'

describe('uploadSourcemaps', () => {
  let dir

  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), 'maps-'))
    vi.spyOn(console, 'log').mockImplementation(() => {})
    vi.spyOn(console, 'error').mockImplementation(() => {})
  })

  afterEach(async () => {
    vi.restoreAllMocks()
    await rm(dir, { recursive: true, force: true })
  })

  const opts = (send) => ({ server: 'https://lens.test', token: 'olt_x', project: 'kanban', send })

  it('PUTs each map under its bundle name and the release', async () => {
    await writeFile(path.join(dir, 'RELEASE'), 'abc1234')
    await writeFile(path.join(dir, 'index-3f9a.js.map'), '{"version":3}')
    await writeFile(path.join(dir, 'Auth-77aa.js.map'), '{"version":3}')
    await writeFile(path.join(dir, 'index-aa11.css.map'), '{"version":3}')
    const send = vi.fn().mockResolvedValue({ ok: true, status: 200 })

    const res = await uploadSourcemaps(dir, opts(send))

    expect(res).toEqual({ stored: 2, total: 2 })
    const urls = send.mock.calls.map(([u]) => u).sort()
    expect(urls).toEqual([
      'https://lens.test/api/projects/kanban/sourcemaps/abc1234/Auth-77aa.js',
      'https://lens.test/api/projects/kanban/sourcemaps/abc1234/index-3f9a.js',
    ])
    const [, init] = send.mock.calls[0]
    expect(init.method).toBe('PUT')
    expect(init.headers.authorization).toBe('Bearer olt_x')
    expect(init.body).toBe('{"version":3}')
  })

  it('sends nothing without a token', async () => {
    await writeFile(path.join(dir, 'RELEASE'), 'abc1234')
    await writeFile(path.join(dir, 'index.js.map'), '{}')
    const send = vi.fn()

    await uploadSourcemaps(dir, { ...opts(send), token: '' })

    expect(send).not.toHaveBeenCalled()
  })

  it('sends nothing without a release (no SOURCE_COMMIT at build)', async () => {
    await writeFile(path.join(dir, 'RELEASE'), '')
    await writeFile(path.join(dir, 'index.js.map'), '{}')
    const send = vi.fn()

    expect(await uploadSourcemaps(dir, opts(send))).toEqual({ stored: 0, total: 1 })
    expect(send).not.toHaveBeenCalled()
  })

  it('never throws: missing directory, HTTP error or network error', async () => {
    const send = vi.fn()
    expect(await uploadSourcemaps(path.join(dir, 'nope'), opts(send))).toEqual({
      stored: 0,
      total: 0,
    })

    await writeFile(path.join(dir, 'RELEASE'), 'abc1234')
    await writeFile(path.join(dir, 'a.js.map'), '{}')
    expect(
      await uploadSourcemaps(dir, opts(vi.fn().mockResolvedValue({ ok: false, status: 401 })))
    ).toEqual({ stored: 0, total: 1 })
    expect(
      await uploadSourcemaps(dir, opts(vi.fn().mockRejectedValue(new Error('ECONNREFUSED'))))
    ).toEqual({ stored: 0, total: 0 })
  })
})
