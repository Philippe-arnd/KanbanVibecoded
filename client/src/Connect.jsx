import React, { useEffect, useState } from 'react'
import { Navigate } from 'react-router-dom'
import { Plug } from 'lucide-react'
import { Button } from './components/Dialog'
import { useAuth } from './hooks/useAuth'
import { lensTrack } from './openlens.js'

const hostOf = (url) => (URL.canParse(url) ? new URL(url).host : '')
const isLocal = (host) => /^(localhost|127\.0\.0\.1|\[::1\])(:|$)/.test(host)

// `/connect`: "Allow this application?". Its address holds the application's
// request, signed by the server, which refuses it if anything was changed.
export function Connect() {
  const { session, loading } = useAuth()
  const [query] = useState(() => window.location.search.slice(1))
  const params = new URLSearchParams(query)
  const clientId = params.get('client_id')
  const scopes = (params.get('scope') ?? '').split(' ').filter(Boolean)
  const wantsWrite = scopes.includes('tasks:write')
  const [client, setClient] = useState(null)
  const [canWrite, setCanWrite] = useState(wantsWrite)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  const signedIn = Boolean(session)
  useEffect(() => {
    if (!signedIn || !clientId) return
    fetch(`/api/auth/oauth2/public-client?client_id=${encodeURIComponent(clientId)}`)
      .then((res) => (res.ok ? res.json() : Promise.reject()))
      .then(setClient)
      .catch(() => setError('This application is unknown. Start again from it.'))
  }, [signedIn, clientId])

  if (loading) return null
  if (!clientId || !params.has('sig')) return <Navigate to="/app" replace />
  if (!session) return <Navigate to={`/login?${query}`} replace />

  const answer = async (accept) => {
    setBusy(true)
    setError('')
    const scope = scopes.filter((s) => s !== 'tasks:write' || canWrite).join(' ')
    try {
      const res = await fetch('/api/auth/oauth2/consent', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ accept, ...(accept && { scope }), oauth_query: query }),
      })
      const { url } = await res.json()
      if (!res.ok || !url) throw new Error()
      if (accept) lensTrack('app_connected')
      window.location.assign(url)
    } catch {
      setError('This request has expired. Start again from the application.')
      setBusy(false)
    }
  }

  // What the application says of itself is only a claim: the two addresses are facts
  const from = hostOf(clientId)
  const back = hostOf(params.get('redirect_uri'))
  return (
    <div className="min-h-screen bg-[#586A7A] flex items-center justify-center p-4 text-black">
      <main
        data-feature="connect-app"
        className="bg-[#E0EBDD] w-full max-w-md border-2 border-black shadow-[4px_4px_0px_0px_#000]"
      >
        <h1 className="p-3 border-b-2 border-black bg-[#FFB7C5] text-lg font-bold flex items-center gap-2">
          <Plug size={22} aria-hidden="true" /> Connect an application
        </h1>
        <div className="p-6 space-y-5" data-openlens-mask="all">
          {client && (
            <>
              <p>
                <strong className="break-words">{client.client_name || from}</strong> asks to use
                your board.
              </p>
              <dl className="bg-white border-2 border-black p-3 text-sm space-y-1">
                <div className="flex gap-2">
                  <dt className="font-bold">From</dt>
                  <dd className="break-all">{from}</dd>
                </div>
                <div className="flex gap-2">
                  <dt className="font-bold whitespace-nowrap">Sends you back to</dt>
                  <dd className="break-all">{isLocal(back) ? 'this computer' : back}</dd>
                </div>
              </dl>
              <div className="text-sm space-y-2">
                <p>It will read your tasks, Pro and Personal.</p>
                {wantsWrite && (
                  <label className="flex items-start gap-2 font-bold">
                    <input
                      type="checkbox"
                      checked={canWrite}
                      onChange={(e) => setCanWrite(e.target.checked)}
                      className="mt-1"
                    />
                    Let it add, change and delete tasks too
                  </label>
                )}
                <p className="text-black/70">
                  It never sees your password or account. Continue only if you started this
                  yourself. You can disconnect it at any time: Settings, API tokens.
                </p>
              </div>
              <div className="flex gap-3">
                <Button
                  onClick={() => answer(true)}
                  disabled={busy}
                  color="bg-[#88D8B0]"
                  className="flex-1"
                >
                  Allow
                </Button>
                <Button
                  onClick={() => answer(false)}
                  disabled={busy}
                  color="bg-white"
                  className="flex-1"
                >
                  Refuse
                </Button>
              </div>
            </>
          )}
          {error && (
            <p role="alert" className="text-red-700 font-bold text-sm">
              {error}
            </p>
          )}
        </div>
      </main>
    </div>
  )
}
