import {
  createContext,
  useContext,
  useEffect,
  useId,
  useRef,
  type CSSProperties,
  type HTMLAttributes,
  type JSX,
  type ReactNode
} from 'react'
import { createPortal } from 'react-dom'
import { useSystemTheme } from '../../context/ThemeContext'
import { CloseIcon } from '../../features/profile/icons'
import { cn } from '../../lib/utils'

interface DialogContextValue {
  open: boolean
  onOpenChange: (open: boolean) => void
  titleId: string
  descriptionId: string
}

const DialogContext = createContext<DialogContextValue | null>(null)

function useDialogContext(): DialogContextValue {
  const context = useContext(DialogContext)
  if (!context) {
    throw new Error('Dialog components must be used within a Dialog')
  }
  return context
}

export interface DialogProps {
  open?: boolean
  onOpenChange?: (open: boolean) => void
  children?: ReactNode
}

export function Dialog({ open = false, onOpenChange, children }: DialogProps): JSX.Element {
  const titleId = useId()
  const descriptionId = useId()

  return (
    <DialogContext.Provider
      value={{
        open,
        onOpenChange: onOpenChange ?? (() => {}),
        titleId,
        descriptionId
      }}
    >
      {children}
    </DialogContext.Provider>
  )
}

export interface DialogOverlayProps extends HTMLAttributes<HTMLDivElement> {
  isDarkMode?: boolean
}

export function DialogOverlay({
  className,
  style,
  isDarkMode: isDarkModeProp,
  ...props
}: DialogOverlayProps): JSX.Element {
  const { isDarkMode: systemIsDarkMode } = useSystemTheme()
  const isDarkMode = isDarkModeProp ?? systemIsDarkMode

  return (
    <div
      data-slot="dialog-overlay"
      role="presentation"
      className={cn(
        'data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 fixed inset-0 z-[120]',
        className
      )}
      style={{
        backgroundColor: isDarkMode ? 'rgba(0, 0, 0, 0.75)' : 'rgba(0, 0, 0, 0.5)',
        ...style
      }}
      {...props}
    />
  )
}

export interface DialogContentProps extends HTMLAttributes<HTMLDivElement> {
  showCloseButton?: boolean
  isDarkMode?: boolean
  overlayClassName?: string
  overlayStyle?: CSSProperties
}

export function DialogContent({
  className,
  children,
  showCloseButton = true,
  isDarkMode: isDarkModeProp,
  overlayClassName,
  overlayStyle,
  onClick,
  ...props
}: DialogContentProps): JSX.Element | null {
  const { open, onOpenChange, titleId, descriptionId } = useDialogContext()
  const { isDarkMode: systemIsDarkMode } = useSystemTheme()
  const isDarkMode = isDarkModeProp ?? systemIsDarkMode
  const onOpenChangeRef = useRef(onOpenChange)
  onOpenChangeRef.current = onOpenChange

  useEffect(() => {
    if (!open) return

    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      event.stopPropagation()
      event.stopImmediatePropagation?.()
      onOpenChangeRef.current(false)
    }

    window.addEventListener('keydown', handleKeyDown, true)
    return () => {
      window.removeEventListener('keydown', handleKeyDown, true)
    }
  }, [open])

  if (!open) return null

  const dialogTree = (
    <div data-slot="dialog-portal">
      <DialogOverlay
        className={overlayClassName}
        style={overlayStyle}
        isDarkMode={isDarkMode}
        onClick={() => onOpenChange(false)}
      />
      <div
        data-slot="dialog-content"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={descriptionId}
        className={cn(
          'data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 data-[state=closed]:zoom-out-95 data-[state=open]:zoom-in-95 fixed top-[50%] left-[50%] z-[130] grid w-full max-w-[calc(100%-2rem)] translate-x-[-50%] translate-y-[-50%] gap-4 rounded-2xl border p-6 shadow-lg duration-200 sm:max-w-lg focus:outline-none',
          isDarkMode
            ? 'bg-[var(--dark-modal-background)] border-[var(--dark-modal-border)] text-gray-100 shadow-[var(--dark-modal-shadow)]'
            : 'bg-white border-gray-200 text-gray-900',
          className
        )}
        onClick={(event) => {
          event.stopPropagation()
          onClick?.(event)
        }}
        {...props}
      >
        {children}
        {showCloseButton && (
          <button
            type="button"
            data-slot="dialog-close"
            aria-label="Close"
            onClick={() => onOpenChange(false)}
            className={cn(
              "absolute top-4 right-4 rounded-sm opacity-70 transition-opacity hover:opacity-100 focus:outline-none disabled:pointer-events-none [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
              isDarkMode ? 'text-gray-400 hover:text-gray-100' : 'text-gray-600 hover:text-gray-900'
            )}
          >
            <CloseIcon size={16} />
            <span className="sr-only">Close</span>
          </button>
        )}
      </div>
    </div>
  )

  if (typeof document !== 'undefined' && document.body) {
    return createPortal(dialogTree, document.body)
  }
  return dialogTree
}

export function DialogHeader({ className, ...props }: HTMLAttributes<HTMLDivElement>): JSX.Element {
  return (
    <div
      data-slot="dialog-header"
      className={cn('flex flex-col gap-2 text-center sm:text-left', className)}
      {...props}
    />
  )
}

export function DialogFooter({ className, ...props }: HTMLAttributes<HTMLDivElement>): JSX.Element {
  return (
    <div
      data-slot="dialog-footer"
      className={cn('flex flex-col-reverse gap-2 sm:flex-row sm:justify-end', className)}
      {...props}
    />
  )
}

export function DialogTitle({
  className,
  ...props
}: HTMLAttributes<HTMLHeadingElement>): JSX.Element {
  const context = useContext(DialogContext)
  return (
    <h2
      id={context?.titleId}
      data-slot="dialog-title"
      className={cn('text-lg leading-none font-semibold', className)}
      {...props}
    />
  )
}

export function DialogDescription({
  className,
  ...props
}: HTMLAttributes<HTMLParagraphElement>): JSX.Element {
  const context = useContext(DialogContext)
  return (
    <p
      id={context?.descriptionId}
      data-slot="dialog-description"
      className={cn('text-muted-foreground text-sm', className)}
      {...props}
    />
  )
}
