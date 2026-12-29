import React from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'

const sessionState = { data: { user: { id: 'u1' } }, isPending: false }
vi.mock('./lib/auth-client', () => ({ authClient: { useSession: () => sessionState } }))
const { Connect } = await import('./Connect')
const { authorizationUrl } = await import('./lib/authorization-url')

const QUERY = new URLSearchParams({
  client_id: 'https://claude.example/client.json',
  redirect_uri: 'https://claude.example/callback',
  scope: 'tasks:read tasks:write offline_access',
  sig: 'signed',
}).toString()

describe('Connect an application', () => {
  const sent = []
  beforeEach(() => {
    sent.length = 0
    window.history.replaceState(null, '', `/connect?${QUERY}`)
    vi.stubGlobal('fetch', async (url, init) => {
      if (init) sent.push(JSON.parse(init.body))
      if (init) return Response.json({ error: 'invalid_signature' }, { status: 400 })
      return Response.json({ client_name: 'Claude <b>' })
    })
  })
  afterEach(() => {
    cleanup()
    vi.unstubAllGlobals()
    window.history.replaceState(null, '', '/')
  })
  const open = () =>
    render(
      <MemoryRouter>
        <Routes>
          <Route path="/" element={<Connect />} />
          <Route path="/app" element={<p>BOARD</p>} />
        </Routes>
      </MemoryRouter>
    )

  it('says who asks, where it leads, and gives only what the person leaves ticked', async () => {
    open()
    await screen.findByText('Claude <b>')
    expect(screen.getAllByText('claude.example')).toHaveLength(2)
    fireEvent.click(screen.getByRole('checkbox'))
    fireEvent.click(screen.getByText('Allow'))
    await screen.findByRole('alert') // the refusal is shown, not swallowed
    expect(sent).toEqual([{ accept: true, scope: 'tasks:read offline_access', oauth_query: QUERY }])
  })

  it('refuses without giving any scope', async () => {
    open()
    fireEvent.click(await screen.findByText('Refuse'))
    await waitFor(() => expect(sent).toEqual([{ accept: false, oauth_query: QUERY }]))
  })

  it('goes to the board when no application asked', () => {
    window.history.replaceState(null, '', '/connect')
    open()
    expect(screen.getByText('BOARD')).toBeTruthy()
  })
})

describe('after signing in', () => {
  it('resumes the request, without what the server had added', () => {
    const next = authorizationUrl(`?${QUERY}&exp=1&ba_iat=2&ba_param=scope&prompt=login`)
    const params = new URLSearchParams(next.split('?')[1])
    expect(next).toMatch(/^\/api\/auth\/oauth2\/authorize\?/)
    expect([...params.keys()]).toEqual(['client_id', 'redirect_uri', 'scope'])
    expect(authorizationUrl('?utm_source=x')).toBeNull()
  })
})
