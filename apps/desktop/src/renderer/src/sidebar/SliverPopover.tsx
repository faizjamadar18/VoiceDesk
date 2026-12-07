import {
  useId,
  useLayoutEffect,
  useRef,
  type CSSProperties,
  type JSX,
  type KeyboardEvent as ReactKeyboardEvent
} from 'react'
import type { HideDuration, SliverPopoverView } from './geometry'

function ClockIcon({ size = 12 }: { size?: number }): JSX.Element {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <circle cx="12" cy="12" r="10" />
      <polyline points="12 6 12 12 16 14" />
    </svg>
  )
}

export interface SliverPopoverProps {
  view: SliverPopoverView
  shortcutLabel?: string
  style?: CSSProperties
  onHide: (duration: HideDuration) => void
  onUndo: () => void
  onDismiss: () => void
  onNoticeHeightChange?: (height: number) => void
}

/**
 * Sliver popover supporting hover hint, right-click timer hide menu (10m / 1h / Forever),
 * and temporary confirmation notice with Undo / Dismiss actions.
 */
export function SliverPopover({
  view,
  shortcutLabel = 'Ctrl+Alt',
  style,
  onHide,
  onUndo,
  onDismiss,
  onNoticeHeightChange
}: SliverPopoverProps): JSX.Element {
  const rootRef = useRef<HTMLDivElement | null>(null)
  const headingId = useId()

  useLayoutEffect(() => {
    const element = rootRef.current
    if (view.kind !== 'notice' || !element || !onNoticeHeightChange) return
    const measure = () => {
      const height =
        typeof element.getBoundingClientRect === 'function'
          ? element.getBoundingClientRect().height
          : 0
      if (height > 0) onNoticeHeightChange(height)
    }
    measure()
    if (typeof ResizeObserver === 'undefined') return undefined
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    return () => observer.disconnect()
  }, [view, onNoticeHeightChange])

  const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Escape') {
      event.preventDefault()
      event.stopPropagation()
      onDismiss()
    } else if (
      view.kind !== 'notice' &&
      ['ArrowDown', 'ArrowUp', 'ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)
    ) {
      event.preventDefault()
      const items = Array.from(
        rootRef.current?.querySelectorAll?.<HTMLButtonElement>('[role="menuitem"]') ?? []
      )
      if (items.length === 0) return
      const current = items.indexOf(document.activeElement as HTMLButtonElement)
      const isBack = event.key === 'ArrowUp' || event.key === 'ArrowLeft'
      const nextIndex =
        event.key === 'Home'
          ? 0
          : event.key === 'End'
            ? items.length - 1
            : current < 0
              ? isBack
                ? items.length - 1
                : 0
              : (current + (isBack ? -1 : 1) + items.length) % items.length
      items[nextIndex]?.focus?.()
    }
  }

  return (
    <div
      ref={rootRef}
      className="side-notch-popover"
      style={view.kind === 'notice' ? { ...style, height: 'auto' } : style}
      onKeyDown={onKeyDown}
      onContextMenu={(event) => event.preventDefault()}
    >
      {view.kind !== 'notice' ? (
        <div className="side-notch-popover-controls">
          <div
            className="side-notch-popover-shortcut"
            title={`${shortcutLabel} to open. Change in Settings → General.`}
          >
            <kbd>{shortcutLabel}</kbd>
            <span>to open</span>
          </div>
          <div className="side-notch-popover-drag">
            <span aria-hidden="true">↕</span> Drag to move
          </div>
          <div className="side-notch-popover-heading">
            <strong id={headingId}>
              <ClockIcon size={12} /> Hide sidebar for
            </strong>
          </div>
          <div role="menu" aria-labelledby={headingId} aria-orientation="horizontal">
            <button
              type="button"
              role="menuitem"
              aria-label="Hide for 10 minutes"
              onClick={() => onHide('10m')}
            >
              10m
            </button>
            <button
              type="button"
              role="menuitem"
              aria-label="Hide for 1 hour"
              onClick={() => onHide('1h')}
            >
              1h
            </button>
            <button
              type="button"
              role="menuitem"
              aria-label="Hide until I turn it back on"
              onClick={() => onHide('always')}
            >
              Forever
            </button>
          </div>
        </div>
      ) : (
        <div className="side-notch-popover-notice">
          <div role="status">
            <strong>{view.message}</strong>
            <small>Restore it in Settings → General.</small>
            <small>{shortcutLabel} still opens the sidebar.</small>
          </div>
          <div className="side-notch-popover-actions">
            <button type="button" onClick={onUndo}>
              Undo
            </button>
            <button type="button" onClick={onDismiss} aria-label="Dismiss confirmation">
              Dismiss
            </button>
          </div>
        </div>
      )}
    </div>
  )
}
