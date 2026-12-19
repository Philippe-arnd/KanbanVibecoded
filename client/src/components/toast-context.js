import { createContext, useContext } from 'react'

// toast({ message, tone, action, duration }) from <ToastProvider> (Toaster.jsx)
export const ToastContext = createContext(() => () => {})

export const useToast = () => useContext(ToastContext)
