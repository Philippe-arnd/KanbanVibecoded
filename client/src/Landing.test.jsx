import React from 'react'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, cleanup } from '@testing-library/react'
import { MemoryRouter, Routes, Route } from 'react-router-dom'

const sessionState = { data: null, isPending: true }
vi.mock('./lib/auth-client', () => ({
  authClient: { useSession: () => sessionState, signOut: vi.fn() },
}))
vi.mock('./openlens.js', () => ({ lensIdentify: vi.fn(), lensReset: vi.fn() }))

const { Landing } = await import('./Landing')

const renderAtRoot = () =>
  render(
    <MemoryRouter initialEntries={['/']}>
      <Routes>
        <Route path="/" element={<Landing />} />
        <Route path="/app" element={<div>BOARD</div>} />
      </Routes>
    </MemoryRouter>
  )

describe('Landing', () => {
  beforeEach(() => localStorage.clear())
  afterEach(cleanup)

  it('sends a signed-in user to /app without ever rendering the landing', () => {
    Object.assign(sessionState, { data: { user: { id: 'u1' } }, isPending: false })
    // Record every node ever inserted: a landing committed then replaced by
    // an effect would be painted once, even if the final DOM is the board.
    const observer = new MutationObserver(() => {})
    observer.observe(document.body, { childList: true, subtree: true })
    renderAtRoot()
    const inserted = observer
      .takeRecords()
      .flatMap((r) => [...r.addedNodes])
      .map((n) => n.textContent)
      .join(' ')
    observer.disconnect()
    expect(screen.getByText('BOARD')).toBeTruthy()
    expect(inserted).not.toMatch(/Time Columns/)
    expect(localStorage.getItem('kanban-signed-in')).toBe('1')
  })

  it('shows nothing while get-session is pending for a returning user', () => {
    localStorage.setItem('kanban-signed-in', '1')
    Object.assign(sessionState, { data: null, isPending: true })
    const { container } = renderAtRoot()
    expect(container.textContent).toBe('')
  })

  it('shows the loading screen, then the landing, to a first-time visitor', () => {
    Object.assign(sessionState, { data: null, isPending: true })
    const { rerender, container } = renderAtRoot()
    expect(container.textContent).toMatch(/LOADING SYSTEM/)
    Object.assign(sessionState, { data: null, isPending: false })
    rerender(
      <MemoryRouter initialEntries={['/']}>
        <Routes>
          <Route path="/" element={<Landing />} />
        </Routes>
      </MemoryRouter>
    )
    expect(container.textContent).toMatch(/Time Columns/)
    expect(localStorage.getItem('kanban-signed-in')).toBeNull()
  })
})
