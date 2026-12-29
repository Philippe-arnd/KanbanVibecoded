import React, { useEffect, useId, useRef } from 'react'
import { X } from 'lucide-react'

export function Button({ color = 'bg-[#89CFF0]', className = '', ...props }) {
  return (
    <button
      type="button"
      {...props}
      className={`${color} ${className} text-black font-bold py-2 px-4 border-2 border-black shadow-[2px_2px_0px_0px_#000] active:translate-x-[1px] active:translate-y-[1px] active:shadow-none transition-none disabled:opacity-50 inline-flex items-center justify-center gap-2`}
    />
  )
}

// A window over the board, for the settings. Closes on Escape or a click outside.
export function Dialog({ title, Icon, color = 'bg-[#89CFF0]', onClose, feature, children }) {
  const titleId = useId()
  const ref = useRef(null)

  useEffect(() => {
    const before = document.activeElement
    ref.current?.focus()
    return () => before?.focus?.()
  }, [])
  // On the document: a button that gets disabled loses the focus, and the
  // dialog would no longer hear the key.
  useEffect(() => {
    const onKeyDown = (e) => e.key === 'Escape' && onClose()
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [onClose])

  return (
    <div
      className="fixed inset-0 bg-black/50 flex items-center justify-center p-4 z-50"
      onMouseDown={(e) => e.target === e.currentTarget && onClose()}
    >
      <div
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        data-feature={feature}
        className="bg-[#E0EBDD] w-full max-w-lg max-h-[90vh] flex flex-col border-2 border-black shadow-[4px_4px_0px_0px_#000] outline-none"
      >
        <div className={`p-2 border-b-2 border-black ${color} flex items-center gap-2`}>
          {Icon && <Icon size={24} aria-hidden="true" />}
          <h2 id={titleId} className="text-lg font-bold text-black flex-1">
            {title}
          </h2>
          <button
            onClick={onClose}
            aria-label="Close"
            data-openlens-ignore
            className="text-black hover:bg-red-500 hover:text-white border-2 border-black bg-white w-8 h-8 flex items-center justify-center shadow-[2px_2px_0px_0px_#000]"
          >
            <X size={18} />
          </button>
        </div>
        <div className="p-6 overflow-y-auto space-y-6 text-black">{children}</div>
      </div>
    </div>
  )
}
