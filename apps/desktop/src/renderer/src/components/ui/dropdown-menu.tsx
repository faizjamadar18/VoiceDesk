import { Slot } from '@radix-ui/react-slot'
import {
  createContext,
  forwardRef,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ButtonHTMLAttributes,
  type CSSProperties,
  type HTMLAttributes,
  type JSX,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent,
  type MutableRefObject,
  type ReactNode,
  type Ref
} from 'react'
import { createPortal } from 'react-dom'
import { useSystemTheme } from '../../context/ThemeContext'
import { cn } from '../../lib/utils'

interface DropdownMenuContextValue {
  open: boolean
  setOpen: (open: boolean) => void
  triggerRef: MutableRefObject<HTMLElement | null>
  contentRef: MutableRefObject<HTMLDivElement | null>
}

const DropdownMenuContext = createContext<DropdownMenuContextValue | null>(null)

function useDropdownMenuContext(): DropdownMenuContextValue {
  const context = useContext(DropdownMenuContext)
  if (!context) {
    throw new Error('DropdownMenu components must be used within a DropdownMenu')
  }
  return context
}

function assignRef<T>(ref: Ref<T> | undefined, value: T | null): void {
  if (!ref) return
  if (typeof ref === 'function') {
    ref(value)
    return
  }
  ;(ref as MutableRefObject<T | null>).current = value
}

function isNodeInside(container: HTMLElement | null, target: EventTarget | null): boolean {
  if (!container || !target) return false
  if (container === target) return true
  if (typeof container.contains === 'function') {
    try {
      return container.contains(target as Node)
    } catch {
      return false
    }
  }
  return false
}

export interface DropdownMenuProps {
  open?: boolean
  defaultOpen?: boolean
  onOpenChange?: (open: boolean) => void
  children?: ReactNode
}

/** Root container coordinating open state and anchor refs for a dropdown menu. */
export function DropdownMenu({
  open: controlledOpen,
  defaultOpen = false,
  onOpenChange,
  children
}: DropdownMenuProps): JSX.Element {
  const [uncontrolledOpen, setUncontrolledOpen] = useState(defaultOpen)
  const isControlled = controlledOpen !== undefined
  const open = isControlled ? controlledOpen : uncontrolledOpen

  const openRef = useRef(open)
  openRef.current = open

  const onOpenChangeRef = useRef(onOpenChange)
  onOpenChangeRef.current = onOpenChange

  const triggerRef = useRef<HTMLElement | null>(null)
  const contentRef = useRef<HTMLDivElement | null>(null)

  const setOpen = useCallback(
    (nextOpen: boolean) => {
      if (nextOpen === openRef.current) return
      if (!isControlled) {
        setUncontrolledOpen(nextOpen)
      }
      onOpenChangeRef.current?.(nextOpen)
    },
    [isControlled]
  )

  return (
    <DropdownMenuContext.Provider value={{ open, setOpen, triggerRef, contentRef }}>
      {children}
    </DropdownMenuContext.Provider>
  )
}

export interface DropdownMenuTriggerProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  asChild?: boolean
}

/** Interactive trigger element that anchors and toggles the dropdown menu. */
export const DropdownMenuTrigger = forwardRef<HTMLElement, DropdownMenuTriggerProps>(
  function DropdownMenuTrigger({ asChild = false, onClick, disabled, children, ...props }, ref) {
    const { open, setOpen, triggerRef } = useDropdownMenuContext()

    const handleRef = useCallback(
      (node: HTMLElement | null) => {
        triggerRef.current = node
        assignRef(ref, node)
      },
      [ref, triggerRef]
    )

    const handleClick = (event: MouseEvent<HTMLButtonElement>): void => {
      onClick?.(event)
      if (!disabled && !event.defaultPrevented) {
        setOpen(!open)
      }
    }

    if (asChild) {
      return (
        <Slot
          ref={handleRef}
          aria-haspopup="menu"
          aria-expanded={open}
          data-state={open ? 'open' : 'closed'}
          onClick={handleClick}
          {...(props as HTMLAttributes<HTMLElement>)}
        >
          {children}
        </Slot>
      )
    }

    return (
      <button
        ref={handleRef as Ref<HTMLButtonElement>}
        type="button"
        disabled={disabled}
        aria-haspopup="menu"
        aria-expanded={open}
        data-state={open ? 'open' : 'closed'}
        onClick={handleClick}
        {...props}
      >
        {children}
      </button>
    )
  }
)

type PlacementSide = 'bottom' | 'top'

interface MenuPositionState {
  side: PlacementSide
  top?: number
  bottom?: number
  left: number
  availableHeight: number
}

function computeMenuPosition(
  triggerEl: HTMLElement | null,
  contentEl: HTMLElement | null,
  preferredSide: PlacementSide,
  align: 'start' | 'center' | 'end',
  sideOffset: number,
  alignOffset: number,
  explicitWidth?: CSSProperties['width']
): MenuPositionState {
  const viewportWidth = typeof window !== 'undefined' && window.innerWidth ? window.innerWidth : 1024
  const viewportHeight =
    typeof window !== 'undefined' && window.innerHeight ? window.innerHeight : 768

  if (!triggerEl || typeof triggerEl.getBoundingClientRect !== 'function') {
    return {
      side: preferredSide,
      top: sideOffset,
      left: 0,
      availableHeight: Math.max(160, viewportHeight - sideOffset - 8)
    }
  }

  const triggerRect = triggerEl.getBoundingClientRect()
  const contentRect =
    contentEl && typeof contentEl.getBoundingClientRect === 'function'
      ? contentEl.getBoundingClientRect()
      : null

  const parsedStyleWidth =
    typeof explicitWidth === 'number'
      ? explicitWidth
      : typeof explicitWidth === 'string'
        ? Number.parseFloat(explicitWidth)
        : Number.NaN
  const menuWidth =
    (contentRect && contentRect.width > 0 ? contentRect.width : 0) ||
    contentEl?.offsetWidth ||
    (!Number.isNaN(parsedStyleWidth) && parsedStyleWidth > 0 ? parsedStyleWidth : 220)
  const measuredHeight =
    (contentRect && contentRect.height > 0 ? contentRect.height : 0) ||
    contentEl?.offsetHeight ||
    0
  const scrollHeight = contentEl?.scrollHeight || 0
  const menuHeight = Math.max(measuredHeight, scrollHeight)

  const spaceBelow = viewportHeight - triggerRect.bottom - sideOffset
  const spaceAbove = triggerRect.top - sideOffset

  let placedSide: PlacementSide = preferredSide
  if (menuHeight > 0) {
    if (preferredSide === 'bottom' && spaceBelow < menuHeight && spaceAbove > spaceBelow) {
      placedSide = 'top'
    } else if (preferredSide === 'top' && spaceAbove < menuHeight && spaceBelow > spaceAbove) {
      placedSide = 'bottom'
    }
  }

  let left: number
  if (align === 'end') {
    left = triggerRect.right - menuWidth + alignOffset
  } else if (align === 'center') {
    left = triggerRect.left + (triggerRect.width - menuWidth) / 2 + alignOffset
  } else {
    left = triggerRect.left + alignOffset
  }
  const maxLeft = Math.max(8, viewportWidth - menuWidth - 8)
  left = Math.max(8, Math.min(left, maxLeft))

  if (placedSide === 'top') {
    const availableHeight = Math.max(120, Math.floor(spaceAbove - 8))
    return {
      side: 'top',
      bottom: viewportHeight - triggerRect.top + sideOffset,
      left,
      availableHeight
    }
  }

  const top = triggerRect.bottom + sideOffset
  const availableHeight = Math.max(120, Math.floor(viewportHeight - top - 8))
  return {
    side: 'bottom',
    top,
    left,
    availableHeight
  }
}

export interface DropdownMenuContentProps extends HTMLAttributes<HTMLDivElement> {
  align?: 'start' | 'center' | 'end'
  side?: PlacementSide
  sideOffset?: number
  alignOffset?: number
  isDarkMode?: boolean
}

/** Portaled dropdown panel anchored to the trigger with viewport flip and dismiss handlers. */
export const DropdownMenuContent = forwardRef<HTMLDivElement, DropdownMenuContentProps>(
  function DropdownMenuContent(
    {
      className,
      style,
      align = 'center',
      side = 'bottom',
      sideOffset = 8,
      alignOffset = 0,
      isDarkMode: isDarkModeProp,
      onKeyDown,
      children,
      ...props
    },
    ref
  ) {
    const { open, setOpen, triggerRef, contentRef } = useDropdownMenuContext()
    const { isDarkMode: systemIsDarkMode } = useSystemTheme()
    const isDarkMode = isDarkModeProp ?? systemIsDarkMode

    const [position, setPosition] = useState<MenuPositionState>(() => ({
      side,
      top: sideOffset,
      left: 0,
      availableHeight: 400
    }))

    const handleRef = useCallback(
      (node: HTMLDivElement | null) => {
        contentRef.current = node
        assignRef(ref, node)
      },
      [contentRef, ref]
    )

    const updatePosition = useCallback(() => {
      const next = computeMenuPosition(
        triggerRef.current,
        contentRef.current,
        side,
        align,
        sideOffset,
        alignOffset,
        style?.width
      )
      setPosition((prev) =>
        prev.side === next.side &&
        prev.top === next.top &&
        prev.bottom === next.bottom &&
        prev.left === next.left &&
        prev.availableHeight === next.availableHeight
          ? prev
          : next
      )
    }, [align, alignOffset, contentRef, side, sideOffset, style?.width, triggerRef])

    useLayoutEffect(() => {
      if (!open) return
      updatePosition()
    }, [open, updatePosition, children])

    useEffect(() => {
      if (!open) return

      const handleEscape = (event: KeyboardEvent): void => {
        if (event.key !== 'Escape') return
        event.preventDefault()
        event.stopPropagation()
        setOpen(false)
        triggerRef.current?.focus?.()
      }

      const handleOutsidePointer = (event: Event): void => {
        const target = event.target
        if (isNodeInside(contentRef.current, target) || isNodeInside(triggerRef.current, target)) {
          return
        }
        setOpen(false)
      }

      const handleReposition = (): void => {
        updatePosition()
      }

      window.addEventListener('keydown', handleEscape, true)
      document.addEventListener('pointerdown', handleOutsidePointer, true)
      document.addEventListener('mousedown', handleOutsidePointer, true)
      window.addEventListener('resize', handleReposition)
      window.addEventListener('scroll', handleReposition, true)

      return () => {
        window.removeEventListener('keydown', handleEscape, true)
        document.removeEventListener('pointerdown', handleOutsidePointer, true)
        document.removeEventListener('mousedown', handleOutsidePointer, true)
        window.removeEventListener('resize', handleReposition)
        window.removeEventListener('scroll', handleReposition, true)
      }
    }, [open, setOpen, contentRef, triggerRef, updatePosition])

    if (!open) return null

    const handleMenuKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>): void => {
      onKeyDown?.(event)
      if (event.defaultPrevented) return
      if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return

      const container = contentRef.current
      if (!container || typeof container.querySelectorAll !== 'function') return

      const items = Array.from(
        container.querySelectorAll<HTMLElement>('[role="menuitem"]:not([disabled])')
      )
      if (items.length === 0) return

      event.preventDefault()
      const currentIndex = items.indexOf(document.activeElement as HTMLElement)
      const delta = event.key === 'ArrowDown' ? 1 : -1
      const nextIndex =
        currentIndex === -1
          ? delta > 0
            ? 0
            : items.length - 1
          : (currentIndex + delta + items.length) % items.length
      items[nextIndex]?.focus?.()
    }

    const anchoredStyle: CSSProperties = {
      position: 'fixed',
      left: `${position.left}px`,
      ...(position.side === 'top'
        ? { bottom: `${position.bottom ?? sideOffset}px` }
        : { top: `${position.top ?? sideOffset}px` }),
      maxHeight: `${position.availableHeight}px`,
      ...style
    }

    const contentNode = (
      <div
        ref={handleRef}
        role="menu"
        data-slot="dropdown-menu-content"
        data-state="open"
        data-side={position.side}
        data-align={align}
        style={anchoredStyle}
        onKeyDown={handleMenuKeyDown}
        className={cn(
          'z-[150] min-w-[12rem] overflow-y-auto overflow-x-hidden overscroll-contain rounded-2xl border backdrop-blur-xl p-2 shadow-2xl shadow-black/10 data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 data-[state=closed]:zoom-out-96 data-[state=open]:zoom-in-97 data-[side=bottom]:slide-in-from-top-2 data-[side=left]:slide-in-from-right-2 data-[side=right]:slide-in-from-left-2 data-[side=top]:slide-in-from-bottom-2',
          isDarkMode
            ? 'border-[var(--dark-modal-border)] bg-[var(--dark-modal-elevated)] text-gray-100'
            : 'border-gray-200/80 bg-white/95 text-gray-900',
          className
        )}
        {...props}
      >
        {children}
      </div>
    )

    if (typeof document !== 'undefined' && document.body) {
      return createPortal(contentNode, document.body)
    }
    return contentNode
  }
)

export interface DropdownMenuItemProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  inset?: boolean
  isDarkMode?: boolean
  onSelect?: (event: MouseEvent<HTMLButtonElement>) => void
}

/** Selectable row inside DropdownMenuContent that auto-closes the menu on activation. */
export const DropdownMenuItem = forwardRef<HTMLButtonElement, DropdownMenuItemProps>(
  function DropdownMenuItem(
    {
      className,
      inset,
      disabled,
      isDarkMode: isDarkModeProp,
      onClick,
      onSelect,
      children,
      ...props
    },
    ref
  ) {
    const { setOpen } = useDropdownMenuContext()
    const { isDarkMode: systemIsDarkMode } = useSystemTheme()
    const isDarkMode = isDarkModeProp ?? systemIsDarkMode

    const handleClick = (event: MouseEvent<HTMLButtonElement>): void => {
      if (disabled) return
      onClick?.(event)
      onSelect?.(event)
      if (!event.defaultPrevented) {
        setOpen(false)
      }
    }

    return (
      <button
        ref={ref}
        type="button"
        role="menuitem"
        disabled={disabled}
        data-slot="dropdown-menu-item"
        data-disabled={disabled ? '' : undefined}
        onClick={handleClick}
        className={cn(
          'relative flex w-full text-left cursor-pointer select-none items-center rounded-lg px-3 py-2.5 text-sm font-medium outline-none transition-all duration-150 active:scale-[0.98] data-[disabled]:pointer-events-none data-[disabled]:opacity-40',
          isDarkMode ? 'hover:bg-white/10 focus:bg-white/10' : 'hover:bg-gray-100 focus:bg-gray-100',
          inset && 'pl-8',
          className
        )}
        {...props}
      >
        {children}
      </button>
    )
  }
)
