import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
  type RefObject
} from 'react'
import { createPortal } from 'react-dom'

const useIsomorphicLayoutEffect =
  typeof window !== 'undefined' ? useLayoutEffect : useEffect

export interface PortalRect {
  left: number
  top: number
  right: number
  bottom: number
}

export interface PortalMenuBounds {
  left: number
  top: number
  right: number
  bottom: number
}

export interface PortalMenuPlacement {
  left: number
  top: number
  width: number
  maxHeight: number
}

export interface PortalMenuPlacementOptions {
  width?: number
  minWidth?: number
  maxHeight?: number
  side?: 'top' | 'bottom'
  align?: 'start' | 'end'
  gap?: number
  allowAnchorOverlap?: boolean
}

const openPortalClosers = new Set<() => void>()

/** Returns true if any portaled dropdown menu is currently open inside the notch. */
export function hasOpenPortalMenus(): boolean {
  return openPortalClosers.size > 0
}

/** Closes all currently open portaled dropdown menus (used on Escape). */
export function closeOpenPortalMenus(): void {
  for (const close of Array.from(openPortalClosers)) {
    close()
  }
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(value, Math.max(min, max)))
}

function nodeContains(container: Element | null | undefined, target: EventTarget | null): boolean {
  if (!container || !target || typeof target !== 'object') return false
  if (typeof Node !== 'undefined' && target instanceof Node && typeof container.contains === 'function') {
    return container.contains(target)
  }
  let cur: { parentNode?: unknown } | null = target as { parentNode?: unknown }
  while (cur) {
    if (cur === container) return true
    cur = (cur.parentNode as { parentNode?: unknown } | null | undefined) ?? null
  }
  return false
}

/** Port of VoiceOS `getPortalMenuBounds` (bundle L104176-104197). */
export function getPortalMenuBounds(
  viewport: PortalRect,
  boundary?: PortalRect | null,
  insets: { top: number; bottom: number } = { top: 0, bottom: 0 }
): PortalMenuBounds {
  const left = Math.max(viewport.left, boundary?.left ?? viewport.left) + 8
  const top =
    Math.max(viewport.top, boundary ? boundary.top + insets.top : viewport.top) + 8
  return {
    left,
    top,
    right: Math.max(left, Math.min(viewport.right, boundary?.right ?? viewport.right) - 8),
    bottom: Math.max(
      top,
      Math.min(viewport.bottom, boundary ? boundary.bottom - insets.bottom : viewport.bottom) - 8
    )
  }
}

/** Port of VoiceOS `computePortalMenuPlacement` (bundle L104198-104233). */
export function computePortalMenuPlacement({
  anchor,
  bounds,
  width,
  height,
  maxHeight: preferredMaxHeight = height,
  side = 'bottom',
  align = 'start',
  gap = 4,
  allowAnchorOverlap = false
}: {
  anchor: PortalRect
  bounds: PortalMenuBounds
  width: number
  height: number
  maxHeight?: number
  side?: 'top' | 'bottom'
  align?: 'start' | 'end'
  gap?: number
  allowAnchorOverlap?: boolean
}): PortalMenuPlacement {
  const spaceAbove = Math.max(0, anchor.top - gap - bounds.top)
  const spaceBelow = Math.max(0, bounds.bottom - anchor.bottom - gap)
  const preferred = side === 'top' ? spaceAbove : spaceBelow
  const opposite = side === 'top' ? spaceBelow : spaceAbove
  const flip = preferred < height && opposite > preferred
  const openUp = flip ? side !== 'top' : side === 'top'
  const available = allowAnchorOverlap
    ? bounds.bottom - bounds.top
    : Math.min(bounds.bottom - bounds.top, openUp ? spaceAbove : spaceBelow)
  const maxHeight = Math.max(0, Math.min(preferredMaxHeight, available))
  const visibleHeight = Math.min(height, maxHeight)
  const menuWidth = Math.max(0, Math.min(width, bounds.right - bounds.left))

  return {
    left: clamp(
      align === 'end' ? anchor.right - menuWidth : anchor.left,
      bounds.left,
      bounds.right - menuWidth
    ),
    top: clamp(
      openUp ? anchor.top - gap - visibleHeight : anchor.bottom + gap,
      bounds.top,
      bounds.bottom - visibleHeight
    ),
    width: menuWidth,
    maxHeight
  }
}

/** Port of VoiceOS `usePortalMenuPlacement` (bundle L104234-104332). */
export function usePortalMenuPlacement(
  open: boolean,
  anchorRef: RefObject<HTMLElement | null>,
  menuRef: RefObject<HTMLDivElement | null>,
  {
    width,
    minWidth = 0,
    maxHeight = 200,
    side = 'bottom',
    align = 'start',
    gap = 4,
    allowAnchorOverlap = false
  }: PortalMenuPlacementOptions = {}
): PortalMenuPlacement | null {
  const [placement, setPlacement] = useState<PortalMenuPlacement | null>(null)

  useIsomorphicLayoutEffect(() => {
    if (!open) {
      setPlacement(null)
      return
    }
    const anchor = anchorRef.current
    const menu = menuRef.current
    if (!anchor || !menu) return

    const boundary =
      typeof anchor.closest === 'function'
        ? (anchor.closest('[data-popover-boundary]') as HTMLElement | null)
        : null

    const update = (): void => {
      const rect = anchor.getBoundingClientRect()
      const viewport: PortalRect = {
        left: 0,
        top: 0,
        right: typeof window !== 'undefined' ? window.innerWidth : 1024,
        bottom: typeof window !== 'undefined' ? window.innerHeight : 768
      }
      const boundaryRect = boundary?.getBoundingClientRect() ?? null
      const bounds = getPortalMenuBounds(viewport, boundaryRect, {
        top: Number(boundary?.dataset?.popoverInsetTop) || 0,
        bottom: Number(boundary?.dataset?.popoverInsetBottom) || 0
      })

      const targetWidth = Math.max(minWidth, width ?? rect.width)
      const menuWidth = `${Math.max(0, Math.min(targetWidth, bounds.right - bounds.left))}px`
      if (menu.style.width !== menuWidth) menu.style.width = menuWidth

      const rawScrollHeight = typeof menu.scrollHeight === 'number' ? menu.scrollHeight : 0
      const borderHeight = Math.max(
        0,
        (typeof menu.offsetHeight === 'number' ? menu.offsetHeight : 0) -
          (typeof menu.clientHeight === 'number' ? menu.clientHeight : 0)
      )
      const measuredHeight = rawScrollHeight > 0 ? rawScrollHeight + borderHeight : maxHeight
      const height = Math.min(maxHeight, measuredHeight)

      const next = computePortalMenuPlacement({
        anchor: rect,
        bounds,
        width: targetWidth,
        height,
        maxHeight,
        side,
        align,
        gap,
        allowAnchorOverlap
      })

      setPlacement((previous) =>
        previous &&
        previous.left === next.left &&
        previous.top === next.top &&
        previous.width === next.width &&
        previous.maxHeight === next.maxHeight
          ? previous
          : next
      )
    }

    update()
    let frame = 0
    const schedule = (): void => {
      if (frame) return
      frame = requestAnimationFrame(() => {
        frame = 0
        update()
      })
    }
    const onScroll = (event: Event): void => {
      if (nodeContains(menu, event.target)) return
      schedule()
    }
    const observer =
      typeof ResizeObserver !== 'undefined' ? new ResizeObserver(schedule) : null
    observer?.observe(anchor)
    observer?.observe(menu)
    if (boundary) observer?.observe(boundary)
    window.addEventListener('resize', schedule)
    window.addEventListener('scroll', onScroll, { capture: true, passive: true })

    return () => {
      cancelAnimationFrame(frame)
      observer?.disconnect()
      window.removeEventListener('resize', schedule)
      window.removeEventListener('scroll', onScroll, true)
    }
  }, [open, anchorRef, menuRef, width, minWidth, maxHeight, side, align, gap, allowAnchorOverlap])

  return open ? placement : null
}

export interface PortalMenuProps extends PortalMenuPlacementOptions {
  open: boolean
  anchorRef: RefObject<HTMLElement | null>
  onRequestClose: () => void
  className?: string
  style?: CSSProperties
  role?: string
  ariaLabel?: string
  children: ReactNode
}

/**
 * Shared portal dropdown container matching VoiceOS `LinearDropdownMenu` / `JiraSelect`:
 * renders into `document.body` so notched card `overflow: hidden` and scrollable
 * frames never clip open pickers or dropdowns.
 */
export function PortalMenu({
  open,
  anchorRef,
  onRequestClose,
  className,
  style,
  role,
  ariaLabel,
  children,
  ...placementOptions
}: PortalMenuProps): ReactNode {
  const menuRef = useRef<HTMLDivElement>(null)
  const onRequestCloseRef = useRef(onRequestClose)
  onRequestCloseRef.current = onRequestClose
  const placement = usePortalMenuPlacement(open, anchorRef, menuRef, placementOptions)

  useEffect(() => {
    if (!open) return
    const close = (): void => onRequestCloseRef.current()
    openPortalClosers.add(close)

    const onDocMouseDown = (event: MouseEvent): void => {
      if (nodeContains(menuRef.current, event.target)) return
      if (nodeContains(anchorRef.current, event.target)) return
      close()
    }

    document.addEventListener('mousedown', onDocMouseDown)
    return () => {
      openPortalClosers.delete(close)
      document.removeEventListener('mousedown', onDocMouseDown)
    }
  }, [open, anchorRef])

  if (!open || typeof document === 'undefined' || !document.body) return null

  return createPortal(
    <div
      ref={menuRef}
      role={role}
      aria-label={ariaLabel}
      data-portal-menu="true"
      className={className}
      onMouseDown={(event) => event.stopPropagation()}
      style={{
        ...style,
        position: 'fixed',
        zIndex: 100000,
        pointerEvents: 'auto',
        overflowY: 'auto',
        boxSizing: 'border-box',
        ...(placement
          ? {
              left: placement.left,
              top: placement.top,
              width: placement.width,
              maxHeight: placement.maxHeight
            }
          : {
              left: 0,
              top: 0
            }),
        visibility: placement ? 'visible' : 'hidden'
      }}
    >
      {children}
    </div>,
    document.body
  )
}
