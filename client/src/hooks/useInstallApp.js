import { useState, useCallback } from 'react'
import { lensTrack } from '../openlens.js'

// Web Install API (navigator.install, Edge/Chrome 158+): lets the app offer its
// own "Install" button. Hidden where the API is missing (Safari, Firefox, older
// Chromium) and when the app already runs installed (standalone window).
const isSupported = () =>
  typeof navigator !== 'undefined' &&
  'install' in navigator &&
  !window.matchMedia('(display-mode: standalone)').matches

export function useInstallApp() {
  const [canInstall, setCanInstall] = useState(isSupported)

  const install = useCallback(async () => {
    try {
      await navigator.install()
      lensTrack('app_installed')
      setCanInstall(false)
    } catch (error) {
      // AbortError: the user cancelled or the browser refused. Nothing to do.
      if (error?.name !== 'AbortError') console.warn('App install failed:', error)
    }
  }, [])

  return { canInstall, install }
}
