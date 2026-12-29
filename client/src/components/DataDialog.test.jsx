import React from 'react'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react'

vi.mock('../openlens.js', () => ({ lensTrack: vi.fn() }))
const { DataDialog } = await import('./DataDialog')

const answer = (body, status = 200) =>
  Promise.resolve({ ok: status < 400, status, json: () => Promise.resolve(body) })
const pick = () =>
  fireEvent.change(screen.getByLabelText('Export file'), {
    target: { files: [new File(['{"some":"file"}'], 'board.json')] },
  })

describe('DataDialog import', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn())
  })
  afterEach(() => {
    cleanup()
    vi.unstubAllGlobals()
  })

  it('previews, and writes only once confirmed', async () => {
    const onImported = vi.fn()
    fetch
      .mockReturnValueOnce(answer({ added: 2, alreadyPresent: 1, unreadable: 0 }))
      .mockReturnValueOnce(answer({ added: 2, alreadyPresent: 1, unreadable: 0 }))
    render(<DataDialog onClose={() => {}} onImported={onImported} />)
    pick()
    const add = await screen.findByText('Add 2 tasks')
    expect(screen.getByText('1 already on your board')).toBeTruthy()
    expect(fetch.mock.calls.map(([url]) => url)).toEqual(['/api/v1/import?dryRun=true'])
    expect(onImported).not.toHaveBeenCalled()

    fireEvent.click(add)
    await waitFor(() => expect(onImported).toHaveBeenCalledOnce())
    expect(fetch.mock.calls[1][0]).toBe('/api/v1/import')
    expect(fetch.mock.calls[1][1].body).toBe('{"some":"file"}')
  })

  it('shows which item is wrong', async () => {
    fetch.mockReturnValueOnce(answer({ error: { message: 'tasks[3].title: bad' } }, 400))
    render(<DataDialog onClose={() => {}} onImported={() => {}} />)
    pick()
    expect(await screen.findByText('tasks[3].title: bad')).toBeTruthy()
    expect(screen.queryByText(/^Add \d/)).toBeNull()
  })
})
