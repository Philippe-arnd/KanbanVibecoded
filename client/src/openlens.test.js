import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

async function load() {
  vi.resetModules()
  const lens = await import('./openlens.js')
  lens.initOpenLens()
  return lens
}

describe('OpenLens in the browser', () => {
  beforeEach(() => {
    vi.stubGlobal('__APP_RELEASE__', 'abc1234')
    localStorage.clear()
    document.head.innerHTML = ''
  })
  afterEach(() => {
    vi.unstubAllEnvs()
    vi.unstubAllGlobals()
    delete window.openlens
  })

  it('starts anonymous: no storage, no recording, no identity', async () => {
    vi.stubEnv('VITE_OPENLENS_HOST', 'https://lens.example.com')
    vi.stubEnv('VITE_OPENLENS_KEY', 'pk_test')
    const lens = await load()
    window.openlens = { init: vi.fn(), track: vi.fn() }
    document.getElementById('openlens-sdk').onload()
    expect(window.openlens.init).toHaveBeenCalledWith(
      expect.objectContaining({ cookieless: true, replay: false })
    )
    expect(Object.keys(lens)).not.toContain('lensIdentify')
  })

  it('removes what the previous version left in the browser, and only that', async () => {
    localStorage.setItem('openlens_pk_test', '{"id":"user-1"}')
    localStorage.setItem('openlens_unsent', '[]')
    localStorage.setItem('kanban-mode', 'perso')
    await load()
    expect(Object.keys(localStorage)).toEqual(['kanban-mode'])
  })

  it('loads and sends nothing when it is not configured', async () => {
    const lens = await load()
    lens.lensTrack('task_created')
    expect(document.getElementById('openlens-sdk')).toBeNull()
  })
})
