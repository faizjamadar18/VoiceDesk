import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type FocusEvent,
  type HTMLAttributes,
  type JSX,
  type MouseEvent,
  type ReactNode,
  type RefObject
} from 'react'
import { Slot } from '@radix-ui/react-slot'
import { createPortal } from 'react-dom'
import { cn } from '../../lib/utils'

interface TooltipProviderContextValue {
  delayDuration: number
}

const TooltipProviderContext = createContext<TooltipProviderContextValue>({
  delayDuration: 0
})

export interface TooltipProviderProps {
  delayDuration?: number
  children?: ReactNode
}

export function TooltipProvider({
  delayDuration = 0,
  children
}: TooltipProviderProps): JSX.Element {
  return (
    <TooltipProviderContext.Provider value={{ delayDuration }}>
      {children}
    </TooltipProviderContext.Provider>
  )
}

interface TooltipContextValue {
  open: boolean
  setOpen: (nextOpen: boolean) => void
  triggerRef: RefObject<HTMLElement | null>
  delayDuration: number
}

const TooltipContext = createContext<TooltipContextValue | null>(null)

function useTooltipContext(): TooltipContextValue {
  const ctx = useContext(TooltipContext)
  if (!ctx) {
    throw new Error('Tooltip components must be used within a Tooltip')
  }
  return ctx
}

export interface TooltipProps {
  open?: boolean
  defaultOpen?: boolean
  onOpenChange?: (open: boolean) => void
  delayDuration?: number
  children?: ReactNode
}

export function Tooltip({
  open: controlledOpen,
  defaultOpen = false,
  onOpenChange,
  delayDuration,
  children
}: TooltipProps): JSX.Element {
  const provider = useContext(TooltipProviderContext)
  const [uncontrolledOpen, setUncontrolledOpen] = useState(defaultOpen)
  const triggerRef = useRef<HTMLElement | null>(null)
  const isControlled = controlledOpen !== undefined
  const open = isControlled ? controlledOpen : uncontrolledOpen

  const setOpen = useCallback(
    (nextOpen: boolean) => {
      if (!isControlled) {
        setUncontrolledOpen(nextOpen)
      }
      onOpenChange?.(nextOpen)
    },
    [isControlled, onOpenChange]
  )

  return (
    <TooltipProvider delayDuration={delayDuration ?? provider.delayDuration}>
      <TooltipContext.Provider
        value={{
          open,
          setOpen,
          triggerRef,
          delayDuration: delayDuration ?? provider.delayDuration
        }}
      >
        {children}
      </TooltipContext.Provider>
    </TooltipProvider>
  )
}

export interface TooltipTriggerProps extends HTMLAttributes<HTMLElement> {
  asChild?: boolean
  children?: ReactNode
}

export function TooltipTrigger({
  asChild = false,
  children,
  onMouseEnter,
  onMouseLeave,
  onFocus,
  onBlur,
  ...props
}: TooltipTriggerProps): JSX.Element {
  const { setOpen, triggerRef, delayDuration } = useTooltipContext()
  const openTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  const clearTimer = useCallback(() => {
    if (openTimerRef.current) {
      clearTimeout(openTimerRef.current)
      openTimerRef.current = null
    }
  }, [])

  useEffect(() => clearTimer, [clearTimer])

  const handleOpen = useCallback(() => {
    clearTimer()
    if (delayDuration > 0) {
      openTimerRef.current = setTimeout(() => {
        setOpen(true)
        openTimerRef.current = null
      }, delayDuration)
    } else {
      setOpen(true)
    }
  }, [clearTimer, delayDuration, setOpen])

  const handleClose = useCallback(() => {
    clearTimer()
    setOpen(false)
  }, [clearTimer, setOpen])

  const handleMouseEnter = (event: MouseEvent<HTMLElement>): void => {
    handleOpen()
    onMouseEnter?.(event)
  }

  const handleMouseLeave = (event: MouseEvent<HTMLElement>): void => {
    handleClose()
    onMouseLeave?.(event)
  }

  const handleFocus = (event: FocusEvent<HTMLElement>): void => {
    handleOpen()
    onFocus?.(event)
  }

  const handleBlur = (event: FocusEvent<HTMLElement>): void => {
    handleClose()
    onBlur?.(event)
  }

  const assignRef = useCallback(
    (node: HTMLElement | null) => {
      triggerRef.current = node
    },
    [triggerRef]
  )

  if (asChild) {
    return (
      <Slot
        ref={assignRef}
        data-slot="tooltip-trigger"
        onMouseEnter={handleMouseEnter}
        onMouseLeave={handleMouseLeave}
        onFocus={handleFocus}
        onBlur={handleBlur}
        {...props}
      >
        {children}
      </Slot>
    )
  }

  return (
    <span
      ref={assignRef}
      data-slot="tooltip-trigger"
      onMouseEnter={handleMouseEnter}
      onMouseLeave={handleMouseLeave}
      onFocus={handleFocus}
      onBlur={handleBlur}
      {...props}
    >
      {children}
    </span>
  )
}

export interface TooltipContentProps extends HTMLAttributes<HTMLDivElement> {
  side?: 'top' | 'bottom'
  align?: 'start' | 'center' | 'end'
  sideOffset?: number
}

const useIsomorphicLayoutEffect =
  typeof window !== 'undefined' ? useLayoutEffect : useEffect

export function TooltipContent({
  className,
  side = 'top',
  align = 'center',
  sideOffset = 0,
  style,
  children,
  ...props
}: TooltipContentProps): JSX.Element | null {
  const { open, triggerRef } = useTooltipContext()
  const [positionStyle, setPositionStyle] = useState<CSSProperties | null>(null)

  const updatePosition = useCallback(() => {
    const trigger = triggerRef.current
    if (!trigger || typeof trigger.getBoundingClientRect !== 'function') {
      setPositionStyle(null)
      return
    }
    const rect = trigger.getBoundingClientRect()
    const top = side === 'bottom' ? rect.bottom + sideOffset : rect.top - sideOffset

    let left = rect.left + rect.width / 2
    let translateX = '-50%'
    if (align === 'start') {
      left = rect.left
      translateX = '0%'
    } else if (align === 'end') {
      left = rect.right
      translateX = '-100%'
    }

    const translateY = side === 'bottom' ? '0%' : '-100%'

    setPositionStyle({
      position: 'fixed',
      top: `${top}px`,
      left: `${left}px`,
      transform: `translate(${translateX}, ${translateY})`
    })
  }, [align, side, sideOffset, triggerRef])

  useIsomorphicLayoutEffect(() => {
    if (!open) return
    updatePosition()
    if (typeof window === 'undefined' || typeof window.addEventListener !== 'function') return
    window.addEventListener('resize', updatePosition)
    window.addEventListener('scroll', updatePosition, true)
    return () => {
      window.removeEventListener('resize', updatePosition)
      window.removeEventListener('scroll', updatePosition, true)
    }
  }, [open, updatePosition])

  if (!open) return null

  const content = (
    <div
      role="tooltip"
      data-slot="tooltip-content"
      data-state={open ? 'open' : 'closed'}
      data-side={side}
      className={cn(
        'bg-primary text-primary-foreground animate-in fade-in-0 zoom-in-95 data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=closed]:zoom-out-95 data-[side=bottom]:slide-in-from-top-2 data-[side=top]:slide-in-from-bottom-2 z-50 w-fit rounded-md px-3 py-1.5 text-xs text-balance pointer-events-none',
        className
      )}
      style={{ ...positionStyle, ...style }}
      {...props}
    >
      {children}
    </div>
  )

  if (typeof document !== 'undefined' && document.body) {
    return createPortal(content, document.body)
  }
  return content
}
