import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type JSX,
  type ReactNode
} from 'react'
import { createPortal } from 'react-dom'

export type ToastType = 'info' | 'success' | 'error' | 'warning' | 'loading'

export interface ToastAction {
  label: string
  onClick: () => void
}

export interface ShowToastOptions {
  action?: ToastAction | null
}

export interface ToastProps {
  message: string
  type?: ToastType
  onClose: () => void
  duration?: number
  resetTimestamp?: number
  action?: ToastAction | null
}

export interface ToastItem {
  id: number
  message: string
  type: ToastType
  duration: number
  action: ToastAction | null
  resetTimestamp: number
}

export interface ToastContextValue {
  showToast: (
    message: string,
    type?: ToastType,
    duration?: number,
    options?: ShowToastOptions
  ) => void
  removeToast: (id: number) => void
  clearToasts: () => void
}

export interface ToastProviderProps {
  children: ReactNode
  portal?: boolean
}

const DEFAULT_DURATION_MS = 4000
const EXIT_ANIMATION_MS = 300
const ICON_POP_MS = 400

const NOOP_TOAST_CONTEXT: ToastContextValue = {
  showToast: () => {},
  removeToast: () => {},
  clearToasts: () => {}
}

const ToastContext = createContext<ToastContextValue | null>(null)

export function Toast({
  message,
  type = 'info',
  onClose,
  duration = DEFAULT_DURATION_MS,
  resetTimestamp,
  action
}: ToastProps): JSX.Element {
  const [isClosing, setIsClosing] = useState(false)
  const [iconPop, setIconPop] = useState(false)
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const exitTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const popTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const onCloseRef = useRef(onClose)
  const prevResetRef = useRef(resetTimestamp)

  useEffect(() => {
    onCloseRef.current = onClose
  }, [onClose])

  useEffect(() => {
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current)
      if (exitTimerRef.current) clearTimeout(exitTimerRef.current)
      if (popTimerRef.current) clearTimeout(popTimerRef.current)
    }
  }, [])

  useEffect(() => {
    if (timerRef.current) {
      clearTimeout(timerRef.current)
      timerRef.current = null
    }
    if (exitTimerRef.current) {
      clearTimeout(exitTimerRef.current)
      exitTimerRef.current = null
    }
    setIsClosing(false)

    if (prevResetRef.current !== undefined && resetTimestamp !== prevResetRef.current) {
      if (popTimerRef.current) clearTimeout(popTimerRef.current)
      setIconPop(true)
      popTimerRef.current = setTimeout(() => {
        setIconPop(false)
        popTimerRef.current = null
      }, ICON_POP_MS)
    }
    prevResetRef.current = resetTimestamp

    if (duration > 0) {
      timerRef.current = setTimeout(() => {
        setIsClosing(true)
        exitTimerRef.current = setTimeout(() => {
          onCloseRef.current()
        }, EXIT_ANIMATION_MS)
      }, duration)

      return () => {
        if (timerRef.current) {
          clearTimeout(timerRef.current)
          timerRef.current = null
        }
        if (exitTimerRef.current) {
          clearTimeout(exitTimerRef.current)
          exitTimerRef.current = null
        }
      }
    }

    return undefined
  }, [duration, resetTimestamp])

  const handleClose = (): void => {
    if (timerRef.current) {
      clearTimeout(timerRef.current)
      timerRef.current = null
    }
    if (exitTimerRef.current) {
      clearTimeout(exitTimerRef.current)
      exitTimerRef.current = null
    }
    setIsClosing(true)
    exitTimerRef.current = setTimeout(() => {
      onCloseRef.current()
    }, EXIT_ANIMATION_MS)
  }

  const renderIcon = (): JSX.Element => {
    switch (type) {
      case 'success':
        return (
          <svg
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d="M22 11.08V12a10 10 0 1 1-5.93-9.14" />
            <polyline points="22 4 12 14.01 9 11.01" />
          </svg>
        )
      case 'error':
        return (
          <svg
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <circle cx="12" cy="12" r="10" />
            <line x1="15" y1="9" x2="9" y2="15" />
            <line x1="9" y1="9" x2="15" y2="15" />
          </svg>
        )
      case 'loading':
        return (
          <svg
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            className="toast-spinner"
            aria-hidden="true"
          >
            <polyline points="23 4 23 10 17 10" />
            <polyline points="1 20 1 14 7 14" />
            <path d="M3.51 9a9 9 0 0 1 14.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0 0 20.49 15" />
          </svg>
        )
      default:
        return (
          <svg
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <circle cx="12" cy="12" r="10" />
            <line x1="12" y1="16" x2="12" y2="12" />
            <line x1="12" y1="8" x2="12.01" y2="8" />
          </svg>
        )
    }
  }

  return (
    <div
      role="status"
      aria-live="polite"
      className={`toast toast-${type}${isClosing ? ' toast-closing' : ''}`}
    >
      <div className={`toast-icon${iconPop ? ' icon-pop' : ''}`} aria-hidden="true">
        {renderIcon()}
      </div>
      <div className="toast-message">{message}</div>
      {action && (
        <button
          type="button"
          className="toast-action"
          onClick={() => {
            action.onClick()
            handleClose()
          }}
        >
          {action.label}
        </button>
      )}
      <button
        type="button"
        className="toast-close"
        aria-label="Dismiss"
        onClick={handleClose}
      >
        <svg
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <line x1="18" y1="6" x2="6" y2="18" />
          <line x1="6" y1="6" x2="18" y2="18" />
        </svg>
      </button>
    </div>
  )
}

export function ToastProvider({ children, portal = true }: ToastProviderProps): JSX.Element {
  const [toasts, setToasts] = useState<ToastItem[]>([])

  const showToast = useCallback(
    (
      message: string,
      type: ToastType = 'info',
      duration = DEFAULT_DURATION_MS,
      options: ShowToastOptions = {}
    ) => {
      setToasts((prev) => {
        const now = Date.now()
        const existing = prev.find((t) => t.message === message && t.type === type)
        if (existing) {
          const nextReset = now > existing.resetTimestamp ? now : existing.resetTimestamp + 1
          return prev.map((t) =>
            t.id === existing.id
              ? {
                  ...t,
                  resetTimestamp: nextReset,
                  action: options.action || t.action
                }
              : t
          )
        }
        let id = now + Math.random()
        while (prev.some((t) => t.id === id)) {
          id += 0.001
        }
        return [
          ...prev,
          {
            id,
            message,
            type,
            duration,
            action: options.action || null,
            resetTimestamp: now
          }
        ]
      })
    },
    []
  )

  const removeToast = useCallback((id: number) => {
    setToasts((prev) => prev.filter((t) => t.id !== id))
  }, [])

  const clearToasts = useCallback(() => {
    setToasts([])
  }, [])

  const value = useMemo<ToastContextValue>(
    () => ({ showToast, removeToast, clearToasts }),
    [showToast, removeToast, clearToasts]
  )

  const containerNode = (
    <div className="toast-container" aria-live="polite" aria-atomic="false">
      {toasts.map((toast) => (
        <Toast
          key={toast.id}
          message={toast.message}
          type={toast.type}
          duration={toast.duration}
          resetTimestamp={toast.resetTimestamp}
          action={toast.action}
          onClose={() => removeToast(toast.id)}
        />
      ))}
    </div>
  )

  return (
    <ToastContext.Provider value={value}>
      {children}
      {portal && typeof document !== 'undefined' && document.body
        ? createPortal(containerNode, document.body)
        : containerNode}
    </ToastContext.Provider>
  )
}

export function useToast(): ToastContextValue {
  return useContext(ToastContext) ?? NOOP_TOAST_CONTEXT
}
