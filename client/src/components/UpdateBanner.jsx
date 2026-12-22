import React, { useEffect, useState } from 'react'
import { isNewVersionOnline } from '../utils/appVersion'
import { settleWork } from '../utils/pendingWork'

const MIN_CHECK_GAP_MS = 60_000
const CHECK_EVERY_MS = 30 * 60_000

// Offers to reload when a new release is online. Checked when the app comes back
// to the front, and from time to time while it stays there. Never reloads by
// itself; index.css hides it (.update-banner) while a text field is in use.
export function UpdateBanner({ reload = () => window.location.reload() }) {
  const [available, setAvailable] = useState(false)
  const [reloading, setReloading] = useState(false)

  useEffect(() => {
    if (available) return undefined
    let cancelled = false
    let lastCheck = Date.now() // the page was just loaded
    const check = async () => {
      if (document.visibilityState !== 'visible') return
      if (Date.now() - lastCheck < MIN_CHECK_GAP_MS) return
      lastCheck = Date.now()
      if ((await isNewVersionOnline()) && !cancelled) setAvailable(true)
    }
    document.addEventListener('visibilitychange', check)
    const timer = setInterval(check, CHECK_EVERY_MS)
    return () => {
      cancelled = true
      document.removeEventListener('visibilitychange', check)
      clearInterval(timer)
    }
  }, [available])

  if (!available) return null

  const handleReload = async () => {
    setReloading(true)
    // The new page must find every edit and deletion already on the server.
    await settleWork()
    reload()
  }

  return (
    <div className="update-banner flex items-center gap-3 p-3 bg-[#FFDF91] border-2 border-black shadow-[4px_4px_0px_0px_#000] font-medium text-sm">
      <span className="flex-1">A new version is available.</span>
      <button
        onClick={handleReload}
        disabled={reloading}
        className="min-h-[44px] px-4 bg-[#89CFF0] font-bold border-2 border-black shadow-[2px_2px_0px_0px_#000] active:translate-x-[1px] active:translate-y-[1px] active:shadow-none disabled:opacity-60"
      >
        {reloading ? 'Updating…' : 'Update'}
      </button>
    </div>
  )
}
