import React, { useCallback, useMemo, useRef, useState } from 'react'
import { X } from 'lucide-react'
import { ToastContext } from './toast-context'
import { UpdateBanner } from './UpdateBanner'

// Small notifications at the bottom of the screen: errors ("couldn't save")
// and undoable actions ("Task deleted · Undo"). Neo-brutalist like the rest.
let nextId = 1

export function ToastProvider({ children }) {
  const [toasts, setToasts] = useState([])
  const timers = useRef(new Map())

  const dismiss = useCallback((id) => {
    clearTimeout(timers.current.get(id))
    timers.current.delete(id)
    setToasts((list) => list.filter((t) => t.id !== id))
  }, [])

  /**
   * toast({ message, tone: 'info' | 'error', action: { label, onClick, feature }, duration })
   * Returns a function that dismisses the toast.
   */
  const toast = useCallback(
    ({ message, tone = 'info', action, duration = 5000 }) => {
      const id = nextId++
      setToasts((list) => [...list.slice(-2), { id, message, tone, action }])
      timers.current.set(
        id,
        setTimeout(() => dismiss(id), duration)
      )
      return () => dismiss(id)
    },
    [dismiss]
  )

  const value = useMemo(() => toast, [toast])

  return (
    <ToastContext.Provider value={value}>
      {children}
      <div
        className="fixed bottom-4 left-1/2 -translate-x-1/2 z-[70] flex flex-col gap-2 w-[min(92vw,24rem)]"
        role="status"
        aria-live="polite"
      >
        {toasts.map((t) => (
          <div
            key={t.id}
            className={`flex items-center gap-3 p-3 border-2 border-black shadow-[4px_4px_0px_0px_#000] font-medium text-sm animate-in fade-in slide-in-from-bottom-2 duration-200 ${
              t.tone === 'error' ? 'bg-[#FFC8A2]' : 'bg-white'
            }`}
          >
            <span className="flex-1">{t.message}</span>
            {t.action && (
              <button
                onClick={() => {
                  t.action.onClick()
                  dismiss(t.id)
                }}
                data-feature={t.action.feature}
                className="px-3 py-1 bg-[#89CFF0] font-bold border-2 border-black shadow-[2px_2px_0px_0px_#000] active:translate-x-[1px] active:translate-y-[1px] active:shadow-none"
              >
                {t.action.label}
              </button>
            )}
            <button
              onClick={() => dismiss(t.id)}
              aria-label="Dismiss notification"
              data-openlens-ignore
              className="text-black/50 hover:text-black"
            >
              <X size={16} />
            </button>
          </div>
        ))}
        {/* Stacked with the toasts, so neither hides the other */}
        <UpdateBanner />
      </div>
    </ToastContext.Provider>
  )
}
