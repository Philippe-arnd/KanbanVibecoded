import React, { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { Settings, KeyRound, Database, Download, LogOut, ShieldCheck } from 'lucide-react'

// The gear menu of the board header: password, data, install, sign out.
export function SettingsMenu({ canInstall, onChangePassword, onOpenData, onInstall, onLogout }) {
  const [open, setOpen] = useState(false)
  const ref = useRef(null)

  // Close on a click outside or Escape
  useEffect(() => {
    if (!open) return
    const onMouseDown = (e) => {
      if (ref.current && !ref.current.contains(e.target)) setOpen(false)
    }
    const onKeyDown = (e) => e.key === 'Escape' && setOpen(false)
    document.addEventListener('mousedown', onMouseDown)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('mousedown', onMouseDown)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [open])

  const item = (onClick) => () => {
    setOpen(false)
    onClick()
  }

  return (
    <div className="relative" ref={ref}>
      {/* Only opens the menu: its items carry the features. */}
      <button
        onClick={() => setOpen(!open)}
        data-openlens-ignore
        aria-label="Settings"
        aria-haspopup="menu"
        aria-expanded={open}
        className={`p-1.5 rounded-sm transition-colors flex items-center justify-center ${open ? 'bg-white text-black shadow-sm' : 'text-black/50 hover:text-black hover:bg-black/5'}`}
        title="Settings"
      >
        <Settings size={18} />
      </button>

      {open && (
        <div
          role="menu"
          className="absolute left-0 top-full mt-2 w-56 bg-white border-2 border-black shadow-[4px_4px_0px_0px_#000] z-50 flex flex-col animate-in fade-in zoom-in duration-200"
        >
          <button
            role="menuitem"
            onClick={item(onChangePassword)}
            data-feature="change-password"
            className="p-3 text-left hover:bg-[#89CFF0] flex items-center gap-3 border-b-2 border-black transition-colors font-medium"
          >
            <KeyRound size={18} /> <span>Password</span>
          </button>
          <button
            role="menuitem"
            onClick={item(onOpenData)}
            data-openlens-ignore
            className="p-3 text-left hover:bg-[#FFDF91] flex items-center gap-3 border-b-2 border-black transition-colors font-medium"
          >
            <Database size={18} /> <span>Your data</span>
          </button>
          {canInstall && (
            <button
              role="menuitem"
              onClick={item(onInstall)}
              data-feature="install-app"
              className="p-3 text-left hover:bg-[#88D8B0] flex items-center gap-3 border-b-2 border-black transition-colors font-medium"
            >
              <Download size={18} /> <span>Install app</span>
            </button>
          )}
          <Link
            role="menuitem"
            to="/privacy"
            className="p-3 text-left hover:bg-[#89CFF0] flex items-center gap-3 border-b-2 border-black transition-colors font-medium"
          >
            <ShieldCheck size={18} /> <span>Privacy</span>
          </Link>
          <button
            role="menuitem"
            onClick={item(onLogout)}
            data-feature="sign-out"
            className="p-3 text-left hover:bg-red-100 text-red-600 flex items-center gap-3 transition-colors font-medium"
          >
            <LogOut size={18} /> <span>Log out</span>
          </button>
        </div>
      )}
    </div>
  )
}
