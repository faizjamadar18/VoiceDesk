import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type MouseEvent as ReactMouseEvent,
  type ReactNode
} from 'react'
import type {
  NotchStagedDraft,
  NotchStagedPrompt,
  PromptShotSummary
} from '../../../shared/types'
import {
  ShotFadePreview,
  ShotTagImageGlyph,
  VoiceOsMarkdown,
  useShotPreviewTrigger
} from './markdown'

const MIN_DRAFT_TEXTAREA_HEIGHT = 150
const DRAFT_HEADER_AND_INSET_PX = 52
const DEFAULT_STAGED_MAX_HEIGHT = 340

function isTargetInside(container: unknown, target: unknown): boolean {
  if (!container || !target) return false
  if (container === target) return true
  const maybeNode = container as {
    contains?: (other: unknown) => boolean
    childNodes?: unknown[]
  }
  if (typeof maybeNode.contains === 'function') {
    try {
      if (maybeNode.contains(target)) return true
    } catch {
      // Fall through to childNodes scan in minimal DOM environments.
    }
  }
  if (Array.isArray(maybeNode.childNodes)) {
    for (const child of maybeNode.childNodes) {
      if (isTargetInside(child, target)) return true
    }
  }
  return false
}

function hasAncestorWithClass(target: unknown, className: string): boolean {
  if (!target || typeof target !== 'object') return false
  const maybeEl = target as {
    closest?: (selector: string) => unknown
    parentNode?: unknown
    className?: string
    getAttribute?: (name: string) => string | null
  }
  if (typeof maybeEl.closest === 'function') {
    try {
      return Boolean(maybeEl.closest(`.${className}`))
    } catch {
      // Fall back to parentNode traversal below.
    }
  }
  let current: unknown = target
  while (current && typeof current === 'object') {
    const node = current as {
      className?: unknown
      getAttribute?: (name: string) => string | null
      parentNode?: unknown
      [key: string]: unknown
    }
    const propKey = Object.keys(node).find((k) => k.startsWith('__reactProps$'))
    const reactProps = propKey ? (node[propKey] as Record<string, unknown>) : null
    const rawClasses = [
      typeof node.className === 'string' ? node.className : '',
      typeof node.getAttribute === 'function' ? (node.getAttribute('class') ?? '') : '',
      typeof reactProps?.className === 'string' ? reactProps.className : ''
    ]
      .join(' ')
      .split(/\s+/)
      .filter(Boolean)
    if (rawClasses.includes(className)) return true
    current = node.parentNode
  }
  return false
}

export interface NotchCopyButtonProps {
  isCopied: boolean
  disabled?: boolean
  busyLabel?: string | null
  onClick: () => void
  onMouseDown?: (event: ReactMouseEvent<HTMLButtonElement>) => void
}

/** Floating copy button shared by `StagedDraftCard` and `StagedPromptCard`. */
export function NotchCopyButton({
  isCopied,
  disabled = false,
  busyLabel = null,
  onClick,
  onMouseDown
}: NotchCopyButtonProps): ReactNode {
  const busy = busyLabel !== null && busyLabel !== undefined
  const showCopied = busy || isCopied

  return (
    <button
      type="button"
      className={`agent-notch-copy-btn${showCopied ? ' agent-notch-copy-btn-copied' : ''}`}
      onMouseDown={onMouseDown}
      onClick={onClick}
      disabled={disabled}
    >
      {busy ? (
        <span className="agent-notch-copy-label">{busyLabel}</span>
      ) : (
        <>
          <span className="agent-notch-copy-icon" aria-hidden="true">
            {isCopied ? (
              <svg
                className="agent-notch-copy-check"
                width="11"
                height="11"
                viewBox="0 0 16 16"
                fill="none"
              >
                <path
                  d="M2.5 8.5l3.5 3.5 7-8"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
            ) : (
              <svg width="11" height="11" viewBox="0 0 16 16" fill="none">
                <rect
                  x="5.3"
                  y="5.3"
                  width="9.2"
                  height="9.2"
                  rx="2"
                  stroke="currentColor"
                  strokeWidth="1.6"
                />
                <path
                  d="M2.7 10.7C1.9 10.7 1.3 10.1 1.3 9.3V2.7C1.3 1.9 1.9 1.3 2.7 1.3H9.3C10.1 1.3 10.7 1.9 10.7 2.7"
                  stroke="currentColor"
                  strokeWidth="1.6"
                  strokeLinecap="round"
                />
              </svg>
            )}
          </span>
          <span className="agent-notch-copy-label">
            {isCopied ? 'Copied' : 'Copy to Clipboard'}
          </span>
        </>
      )}
    </button>
  )
}

export interface StagedDraftCardProps {
  draft: NotchStagedDraft
  maxHeight?: number
  onCopy: (draftId: string, text: string) => void
  onRequestKeyboardFocus?: (focused: boolean) => void
}

/** Editable staged reply card (`screen_insert` / `Reply drafted`). */
export function StagedDraftCard({
  draft,
  maxHeight = DEFAULT_STAGED_MAX_HEIGHT,
  onCopy,
  onRequestKeyboardFocus
}: StagedDraftCardProps): ReactNode {
  const textareaRef = useRef<HTMLTextAreaElement | null>(null)
  const [value, setValue] = useState(draft.text)
  const [copiedText, setCopiedText] = useState<string | null>(null)
  const autoCopiedKeyRef = useRef<string | null>(null)
  const seededRef = useRef<{ draftId: string; status: NotchStagedDraft['status'] }>({
    draftId: draft.draftId,
    status: draft.status
  })

  const isUpdating = draft.status === 'updating'
  const canEdit = !isUpdating
  const canCopy = canEdit && Boolean(value.trim())
  const isCopied = copiedText !== null && copiedText === value

  const maxTextareaHeight = Math.max(
    MIN_DRAFT_TEXTAREA_HEIGHT,
    maxHeight - DRAFT_HEADER_AND_INSET_PX
  )

  const autoSizeTextarea = useCallback((): void => {
    const el = textareaRef.current
    if (!el) return
    el.style.height = 'auto'
    const scrollHeight =
      typeof el.scrollHeight === 'number' && Number.isFinite(el.scrollHeight)
        ? el.scrollHeight
        : MIN_DRAFT_TEXTAREA_HEIGHT
    el.style.height = `${Math.min(
      Math.max(scrollHeight, MIN_DRAFT_TEXTAREA_HEIGHT),
      maxTextareaHeight
    )}px`
  }, [maxTextareaHeight])

  useEffect(() => {
    autoSizeTextarea()
  }, [autoSizeTextarea])

  useEffect(() => {
    const prev = seededRef.current
    const idChanged = prev.draftId !== draft.draftId
    const finishedUpdating = prev.status === 'updating' && draft.status === 'editing'
    seededRef.current = { draftId: draft.draftId, status: draft.status }

    if (idChanged || finishedUpdating) {
      setValue(draft.text)
      const raf = requestAnimationFrame(() => autoSizeTextarea())
      if (draft.status !== 'editing') {
        return () => cancelAnimationFrame(raf)
      }
      const copyKey = `${draft.draftId}:${draft.text}`
      if (autoCopiedKeyRef.current !== copyKey) {
        autoCopiedKeyRef.current = copyKey
        onCopy(draft.draftId, draft.text)
        setCopiedText(draft.text)
      }
      return () => cancelAnimationFrame(raf)
    }

    if (draft.status === 'editing') {
      const copyKey = `${draft.draftId}:${draft.text}`
      if (autoCopiedKeyRef.current !== copyKey) {
        autoCopiedKeyRef.current = copyKey
        onCopy(draft.draftId, draft.text)
        setCopiedText(draft.text)
      }
    }
    return undefined
  }, [draft.draftId, draft.status, draft.text, autoSizeTextarea, onCopy])

  const focusEditor = (): void => {
    if (!canEdit) return
    onRequestKeyboardFocus?.(true)
    const el = textareaRef.current
    if (!el) return
    el.focus({ preventScroll: true })
    requestAnimationFrame(() => {
      if (typeof document !== 'undefined' && document.activeElement !== el) {
        el.focus({ preventScroll: true })
      }
    })
  }

  const commit = (): void => {
    if (!canCopy) return
    onCopy(draft.draftId, value)
    setCopiedText(value)
  }

  return (
    <div
      className="agent-notch-card-present"
      style={{
        display: 'flex',
        flexDirection: 'column',
        gap: 6,
        marginTop: 2,
        marginBottom: -6,
        padding: '0 8px 8px',
        maxHeight,
        boxSizing: 'border-box',
        width: '100%'
      }}
      onMouseDown={(event) => event.stopPropagation()}
    >
      <div className="agent-notch-draft-card">
        <div
          className="agent-notch-draft-title"
          onMouseDown={(event) => {
            event.preventDefault()
            focusEditor()
          }}
        >
          Reply drafted
        </div>
        <div className="agent-notch-draft-title-rule" aria-hidden="true" />
        <textarea
          ref={textareaRef}
          className="agent-notch-draft-input"
          value={value}
          disabled={isUpdating}
          aria-label="Edit the drafted reply"
          onChange={(event) => {
            setValue(event.target.value)
            autoSizeTextarea()
          }}
          onMouseDown={(event) => {
            event.stopPropagation()
            focusEditor()
          }}
          onFocus={() => {
            if (canEdit) onRequestKeyboardFocus?.(true)
          }}
          onBlur={() => {
            onRequestKeyboardFocus?.(false)
          }}
          onKeyDown={(event) => {
            if (event.key !== 'Escape') return
            event.preventDefault()
            event.stopPropagation()
            event.currentTarget.blur()
            onRequestKeyboardFocus?.(false)
          }}
          style={{
            minHeight: MIN_DRAFT_TEXTAREA_HEIGHT,
            maxHeight: maxTextareaHeight,
            opacity: canEdit ? 1 : 0.65
          }}
        />
        <NotchCopyButton
          isCopied={isCopied}
          disabled={!canCopy}
          busyLabel={isUpdating ? 'Updating…' : null}
          onClick={commit}
          onMouseDown={(event) => event.stopPropagation()}
        />
      </div>
    </div>
  )
}

export interface StagedPromptShotLayout {
  kind: 'solo' | 'pair' | 'strip'
  tileHeight: number
}

/** Computes gallery layout mode (`solo` / `pair` / `strip`) and clamped tile height. */
export function getStagedPromptShotLayout(
  count: number,
  availableHeight: number
): StagedPromptShotLayout {
  const kind = count <= 1 ? 'solo' : count === 2 ? 'pair' : 'strip'
  const preferredHeight = kind === 'solo' ? 112 : kind === 'pair' ? 98 : 86
  const finiteHeight = Number.isFinite(availableHeight)
    ? Math.floor(availableHeight)
    : preferredHeight
  return {
    kind,
    tileHeight: Math.max(64, Math.min(preferredHeight, finiteHeight))
  }
}

/** Single screenshot thumbnail tile with blurred backdrop, corner badge, and hover/pin preview. */
export function ShotTile({ shot }: { shot: PromptShotSummary }): ReactNode {
  const tileRef = useRef<HTMLDivElement | null>(null)
  const thumb = shot.thumb || null
  const preview = useShotPreviewTrigger({ thumb, ref: tileRef })

  return (
    <div
      ref={tileRef}
      className="agent-notch-prompt-shot"
      role={thumb ? 'button' : 'img'}
      tabIndex={thumb ? 0 : undefined}
      aria-label={`Screenshot ${shot.badge}`}
      aria-expanded={thumb ? preview.pinned : undefined}
      onMouseEnter={preview.onMouseEnter}
      onMouseLeave={preview.onMouseLeave}
      onMouseDown={preview.onMouseDown}
      onClick={preview.onClick}
      onKeyDown={preview.onKeyDown}
      style={{
        cursor: thumb ? 'pointer' : undefined,
        ...(preview.pinned
          ? {
              borderColor: 'rgba(255, 255, 255, 0.24)',
              boxShadow:
                'inset 0 1px 0 rgba(255, 255, 255, 0.17), 0 10px 28px rgba(0, 0, 0, 0.3), 0 0 24px rgba(103, 151, 255, 0.09)'
            }
          : undefined)
      }}
    >
      <img
        className="agent-notch-prompt-shot-backdrop"
        src={shot.thumb}
        alt=""
        aria-hidden="true"
        draggable={false}
      />
      <img
        className="agent-notch-prompt-shot-image"
        src={shot.thumb}
        alt=""
        aria-hidden="true"
        draggable={false}
      />
      <span
        className="agent-notch-prompt-image-ref agent-notch-prompt-shot-badge"
        aria-hidden="true"
      >
        <ShotTagImageGlyph />
        {shot.badge}
      </span>
      {thumb ? (
        <ShotFadePreview
          thumb={thumb}
          anchor={preview.anchor}
          pinned={preview.pinned}
          previewRef={preview.previewRef}
        />
      ) : null}
    </div>
  )
}

/** Screenshot strip / grid mounted above the prompt markdown body. */
export function StagedPromptShotRail({
  shots,
  availableHeight
}: {
  shots: readonly PromptShotSummary[]
  availableHeight: number
}): ReactNode {
  if (shots.length === 0) return null
  const layout = getStagedPromptShotLayout(shots.length, availableHeight)
  const style = {
    '--agent-notch-prompt-shot-height': `${layout.tileHeight}px`
  } as CSSProperties

  return (
    <div
      className={`agent-notch-prompt-gallery agent-notch-prompt-gallery--${layout.kind}`}
      data-layout={layout.kind}
      style={style}
    >
      {shots.map((shot) => (
        <ShotTile key={shot.badge} shot={shot} />
      ))}
    </div>
  )
}

export interface StagedPromptCardProps {
  prompt: NotchStagedPrompt
  maxHeight?: number
  onCopy: (promptId: string, text: string) => void
  onRequestKeyboardFocus?: (focused: boolean) => void
}

/** Liquid-glass staged prompt card with screenshot rail, markdown preview, and inline edit. */
export function StagedPromptCard({
  prompt,
  maxHeight = DEFAULT_STAGED_MAX_HEIGHT,
  onCopy,
  onRequestKeyboardFocus
}: StagedPromptCardProps): ReactNode {
  const editorRef = useRef<HTMLTextAreaElement | null>(null)
  const isEditingRef = useRef(false)
  const [value, setValue] = useState(prompt.text)
  const [copiedText, setCopiedText] = useState<string | null>(null)
  const [isEditing, setIsEditing] = useState(false)

  const canCopy = value.trim().length > 0
  const isCopied = copiedText !== null && copiedText === value

  const enterEditMode = useCallback((): void => {
    if (isEditingRef.current) return
    isEditingRef.current = true
    onRequestKeyboardFocus?.(true)
    setIsEditing(true)
  }, [onRequestKeyboardFocus])

  const exitEditMode = useCallback((): void => {
    if (!isEditingRef.current) return
    isEditingRef.current = false
    setIsEditing(false)
    onRequestKeyboardFocus?.(false)
  }, [onRequestKeyboardFocus])

  useEffect(() => {
    setValue(prompt.text)
    if (isEditingRef.current) {
      isEditingRef.current = false
      setIsEditing(false)
      onRequestKeyboardFocus?.(false)
    }
    onCopy(prompt.promptId, prompt.text)
    setCopiedText(prompt.text)
  }, [prompt.promptId])

  useEffect(() => {
    if (!isEditing) return undefined
    editorRef.current?.focus({ preventScroll: true })
    const exitWhenClickingAway = (event: MouseEvent): void => {
      const target = event.target
      if (isTargetInside(editorRef.current, target)) return
      if (hasAncestorWithClass(target, 'agent-notch-copy-btn')) return
      exitEditMode()
    }
    document.addEventListener('mousedown', exitWhenClickingAway, true)
    const frame = requestAnimationFrame(() => {
      if (
        typeof document === 'undefined' ||
        document.activeElement !== editorRef.current
      ) {
        editorRef.current?.focus({ preventScroll: true })
      }
    })
    return () => {
      cancelAnimationFrame(frame)
      document.removeEventListener('mousedown', exitWhenClickingAway, true)
    }
  }, [isEditing, exitEditMode])

  const thumbsByBadge = useMemo(() => {
    const map: Record<number, string> = {}
    for (const shot of prompt.shots) {
      if (shot.thumb) map[shot.badge] = shot.thumb
    }
    return map
  }, [prompt.shots])

  const shotLayout = getStagedPromptShotLayout(
    prompt.shots.length,
    Math.min(112, Math.max(64, Math.floor(maxHeight * 0.38)))
  )
  const galleryBandPx = prompt.shots.length > 0 ? shotLayout.tileHeight + 9 : 0
  const contentMaxHeight = Math.max(82, maxHeight - galleryBandPx - 26)

  const commit = (): void => {
    if (!canCopy) return
    onCopy(prompt.promptId, value)
    setCopiedText(value)
  }

  return (
    <div
      className="agent-notch-prompt-widget-shell agent-notch-card-present"
      style={{ maxHeight, width: '100%' }}
      onMouseDown={(event) => event.stopPropagation()}
    >
      <div className="agent-notch-prompt-widget" data-shot-count={prompt.shots.length}>
        <StagedPromptShotRail
          shots={prompt.shots}
          availableHeight={shotLayout.tileHeight}
        />
        <div
          className={`agent-notch-prompt-content${isEditing ? ' agent-notch-prompt-content--editing' : ''}`}
          style={{ maxHeight: contentMaxHeight }}
          onMouseDown={(event) => {
            event.stopPropagation()
            if (isEditing) return
            event.preventDefault()
            enterEditMode()
          }}
          onClick={(event) => {
            event.stopPropagation()
            if (!isEditing) {
              enterEditMode()
            }
          }}
        >
          {isEditing ? (
            <textarea
              ref={editorRef}
              className="agent-notch-prompt-textarea"
              value={value}
              spellCheck={false}
              aria-label="Edit the composed prompt"
              style={{ minHeight: Math.min(118, contentMaxHeight) }}
              onChange={(event) => setValue(event.currentTarget.value)}
              onMouseDown={(event) => event.stopPropagation()}
              onClick={(event) => event.stopPropagation()}
              onBlur={exitEditMode}
              onKeyDown={(event) => {
                if (event.key !== 'Escape') return
                event.preventDefault()
                event.stopPropagation()
                exitEditMode()
              }}
            />
          ) : (
            <div className="agent-notch-prompt-markdown">
              <VoiceOsMarkdown
                text={value}
                variant="prompt"
                thumbsByBadge={thumbsByBadge}
              />
            </div>
          )}
        </div>
        <NotchCopyButton
          isCopied={isCopied}
          disabled={!canCopy}
          onClick={() => {
            commit()
            exitEditMode()
          }}
          onMouseDown={(event) => {
            event.preventDefault()
            event.stopPropagation()
          }}
        />
      </div>
    </div>
  )
}
