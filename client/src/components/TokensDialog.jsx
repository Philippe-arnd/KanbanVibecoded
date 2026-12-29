import React, { useCallback, useEffect, useState } from 'react'
import { Bot, Copy, Trash2 } from 'lucide-react'
import { Button, Dialog } from './Dialog'
import { createKanbanApi } from '../lib/kanban-api'
import { lensTrack } from '../openlens.js'

const api = createKanbanApi()
const day = (iso) => new Date(iso).toLocaleDateString()
const field =
  'w-full p-2 bg-white border-2 border-black outline-none focus:shadow-[2px_2px_0px_0px_#000]'

// "API tokens": let a script, another front-end or an agent use the board.
export function TokensDialog({ onClose }) {
  const [tokens, setTokens] = useState(null)
  const [connections, setConnections] = useState([])
  const [created, setCreated] = useState(null)
  const [copied, setCopied] = useState(false)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  const load = useCallback(
    () =>
      Promise.all([api.listTokens(), api.listConnections()]).then(
        ([tokens, connections]) => {
          setTokens(tokens.items)
          setConnections(connections.items)
        },
        (e) => setError(e.message)
      ),
    []
  )
  useEffect(() => void load(), [load])

  const act = async (action) => {
    setBusy(true)
    setError('')
    try {
      await action()
      await load()
    } catch (e) {
      setError(e.message)
    } finally {
      setBusy(false)
    }
  }

  const create = (e) => {
    e.preventDefault()
    const form = e.currentTarget
    const { name, access, expiry } = Object.fromEntries(new FormData(form))
    act(async () => {
      setCopied(false)
      setCreated(
        await api.createToken({
          name,
          access,
          expiresInDays: expiry === 'never' ? null : Number(expiry),
        })
      )
      lensTrack('token_created')
      form.reset()
    })
  }

  const revoke = (id) =>
    act(async () => {
      await api.revokeToken(id)
      if (created?.id === id) setCreated(null)
    })

  const disconnect = (id) => act(() => api.revokeConnection(id))

  const copy = () =>
    navigator.clipboard
      ?.writeText(created.token)
      .then(() => setCopied(true))
      .catch(() => setError('Copy it by hand: the browser refused.'))

  return (
    <Dialog
      title="API tokens"
      Icon={Bot}
      color="bg-[#C9B8F0]"
      onClose={onClose}
      feature="api-tokens"
    >
      <p className="text-sm">
        A token lets a script, another app or an AI agent use your board without your password. It
        reaches your tasks only, never your account.{' '}
        <a href="/llms.txt" target="_blank" rel="noopener" className="underline font-bold">
          How to use it
        </a>
      </p>

      {created && (
        <div className="bg-[#FFFFE1] border-2 border-black p-4 space-y-3 text-sm">
          <p className="font-bold">Copy it now: it will not be shown again.</p>
          <code
            data-openlens-mask="all"
            className="block bg-white border-2 border-black p-2 break-all"
          >
            {created.token}
          </code>
          <Button onClick={copy} color="bg-[#88D8B0]">
            <Copy size={16} aria-hidden="true" /> {copied ? 'Copied' : 'Copy'}
          </Button>
        </div>
      )}

      <section className="space-y-2 text-sm">
        <h3 className="font-bold text-base">Connected applications</h3>
        <p>
          In claude.ai or another assistant, add a connector with this address, then sign in here:{' '}
          <code className="font-bold break-all">{window.location.origin}/mcp</code>
        </p>
        {connections.length > 0 && (
          <ul className="space-y-2">
            {connections.map((c) => (
              <li key={c.id} className="flex items-center gap-3 bg-white border-2 border-black p-2">
                <div className="flex-1 min-w-0">
                  <p className="font-bold break-words">{c.name}</p>
                  <p className="text-black/70 break-words">
                    {c.host} · {c.access === 'write' ? 'Read and write' : 'Read'} · since{' '}
                    {day(c.createdAt)}
                  </p>
                </div>
                <button
                  onClick={() => disconnect(c.id)}
                  disabled={busy}
                  aria-label="Disconnect application"
                  title="Disconnect application"
                  className="p-2 hover:bg-red-100 text-red-700"
                >
                  <Trash2 size={18} />
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      <form onSubmit={create} className="space-y-3 border-t-2 border-black pt-4 text-sm">
        <h3 className="font-bold text-base">New token</h3>
        <label className="block">
          Name
          <input name="name" required maxLength={32} placeholder="My script" className={field} />
        </label>
        <div className="flex gap-3">
          <label className="flex-1">
            It can
            <select name="access" defaultValue="read" className={field}>
              <option value="read">read</option>
              <option value="write">read and write</option>
            </select>
          </label>
          <label className="flex-1">
            Expires in
            <select name="expiry" defaultValue="90" className={field}>
              <option value="30">30 days</option>
              <option value="90">90 days</option>
              <option value="365">1 year</option>
              <option value="never">never</option>
            </select>
          </label>
        </div>
        <Button type="submit" disabled={busy} data-feature="api-tokens">
          Create token
        </Button>
      </form>

      {error && (
        <p role="alert" className="text-red-700 font-bold text-sm">
          {error}
        </p>
      )}

      {tokens?.length > 0 && (
        <ul className="border-t-2 border-black pt-4 space-y-2 text-sm">
          {tokens.map((t) => (
            <li key={t.id} className="flex items-center gap-3 bg-white border-2 border-black p-2">
              <div className="flex-1 min-w-0">
                <p className="font-bold break-words">{t.name}</p>
                <p className="text-black/70">
                  {t.access === 'write' ? 'Read and write' : 'Read'} ·{' '}
                  {t.lastUsedAt ? `used ${day(t.lastUsedAt)}` : 'never used'} ·{' '}
                  {t.expiresAt ? `expires ${day(t.expiresAt)}` : 'no expiry'}
                </p>
              </div>
              <button
                onClick={() => revoke(t.id)}
                disabled={busy}
                aria-label="Revoke token"
                title="Revoke token"
                className="p-2 hover:bg-red-100 text-red-700"
              >
                <Trash2 size={18} />
              </button>
            </li>
          ))}
        </ul>
      )}
    </Dialog>
  )
}
