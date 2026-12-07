import {
  Fragment,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type FocusEvent,
  type JSX,
  type MouseEvent,
  type ReactNode,
  type RefObject
} from 'react'
import type {
  NotificationAction,
  NotificationBoundsRect,
  NotificationPayload,
  NotificationResultOutcome
} from '../../../shared/types'
import codexIcon from '../features/apps/assets/codex-D9jbUyKb.webp'
import gmailIcon from '../features/apps/assets/gmail-BUTd6bEJ.webp'
import outlookIcon from '../features/apps/assets/outlook-BSRmcVCt.webp'
import slackIcon from '../features/apps/assets/slack-Bj1CmN7u.webp'
import './scheduling-notification.css'

export const NOTIFICATION_STACK_MOTION_MS = 220
export const NOTIFICATION_CARD_WIDTH = 345
export const NOTIFICATION_CARD_CORNER_RADIUS = 22
export const NOTIFICATION_CLOSE_OVERHANG = 14
export const NOTIFICATION_SHADOW_MARGIN = 22
export const STACK_MAX_LAYERS = 2
export const STACK_INSET_X = 13
export const STACK_OFFSET_Y = 9
export const EXPANDED_CARD_GAP = 8
export const EXPANDED_MAX_CARDS = 5
export const EXPANDED_MORE_ROW_HEIGHT = 26
export const REMINDER_SNOOZE_MINUTES = 10

const NOTIFICATION_CARD_COMPACT_HEIGHT = 64
const MEDIUM_HEIGHT = 80
const LARGE_HEIGHT = 96
const CONTENT_SMALL = 38
const CONTENT_MEDIUM = 54
const TITLE_CHARS_PER_LINE = 35
const BODY_CHARS_PER_LINE = 42
const LINE_HEIGHT = 17
const OVERDUE_LINE = 2 + LINE_HEIGHT

const MESSAGE_PROVIDER_LABELS: Record<string, readonly string[]> = {
  imessage: ['iMessage', 'Messages'],
  slack: ['Slack'],
  gmail: ['Gmail'],
  outlook: ['Outlook'],
  applemail: ['Apple Mail', 'Mail']
}

const SOURCE_APP_ICONS: Record<string, string> = {
  gmail: gmailIcon,
  outlook: outlookIcon,
  slack: slackIcon
}

export const OPAQUE_CARD_BACKGROUND =
  'linear-gradient(165deg, rgba(46, 46, 52, 0.985) 0%, rgba(28, 28, 32, 0.99) 52%, rgba(20, 20, 24, 0.995) 100%)'
export const OPAQUE_CARD_BORDER = '0.5px solid rgba(255, 255, 255, 0.06)'

const NATIVE_CARD_SKINS = {
  light: {
    background: 'rgba(255, 255, 255, 0.1)',
    border: '0.5px solid rgba(255, 255, 255, 0.58)',
    insetShadow:
      'inset 0 1px 0 rgba(255, 255, 255, 0.52), inset 0 -0.5px 0 rgba(70, 82, 96, 0.12)'
  },
  dark: {
    background: 'rgba(18, 18, 20, 0.16)',
    border: '0.5px solid rgba(255, 255, 255, 0.24)',
    insetShadow:
      'inset 0 1px 0 rgba(255, 255, 255, 0.22), inset 0 -0.5px 0 rgba(0, 0, 0, 0.3)'
  }
} as const

const SQUIRCLE_34 =
  'M17 0C3.75 0 0 3.75 0 17 0 30.25 3.75 34 17 34 30.25 34 34 30.25 34 17 34 3.75 30.25 0 17 0Z'

const TILE_COLORS = {
  reminder: {
    top: '#FFB84D',
    mid: '#F28C00',
    deep: '#E07800',
    cutout: '#EF8B00'
  },
  mail: { top: '#58ABFF', mid: '#2478F2', deep: '#1B5FD6', cutout: '#2E7BEF' },
  ok: { top: '#58DD7C', mid: '#2EBD54', deep: '#23A047', cutout: '#2FB955' },
  attention: {
    top: '#FF7A70',
    mid: '#F0453A',
    deep: '#D3352C',
    cutout: '#EA4237'
  },
  system: {
    top: '#2C2C31',
    mid: '#1D1D21',
    deep: '#121215',
    cutout: '#1D1D21'
  },
  imessage: {
    top: '#5CE07A',
    mid: '#30C74E',
    deep: '#23A83E',
    cutout: '#2FBF4C'
  },
  slack: {
    top: '#8A5AA8',
    mid: '#611F69',
    deep: '#4A1751',
    cutout: '#5E2066'
  }
} as const

const URL_IN_TEXT = /(https?:\/\/[^\s]+)/g

const useIsomorphicLayoutEffect =
  typeof window !== 'undefined' ? useLayoutEffect : useEffect

export function stackLayerCount(backlog: number): number {
  return Math.max(0, Math.min(STACK_MAX_LAYERS, Math.trunc(backlog)))
}

export function expandedCards(
  front: NotificationPayload,
  waiting: readonly NotificationPayload[]
): NotificationPayload[] {
  return [front, ...waiting].slice(0, EXPANDED_MAX_CARDS)
}

export function expandedLayout(
  front: NotificationPayload,
  waiting: readonly NotificationPayload[]
): { cards: NotificationPayload[]; hidden: number } {
  const cards = expandedCards(front, waiting)
  return { cards, hidden: Math.max(0, 1 + waiting.length - cards.length) }
}

export function notificationActionLayout(n: NotificationPayload): {
  callbacks: NotificationAction[]
  message: boolean
  addIntegration: boolean
  snooze: boolean
  openUrl: boolean
  hasActions: boolean
} {
  const callbacks = n.actions ?? []
  const hasExplicitOpen = callbacks.some(
    (action) => action.id === 'open' || action.id === 'voiceos_open_source'
  )
  const message =
    (n.kind === 'monitor_email' || n.kind === 'reply_message') &&
    Boolean(n.email) &&
    !callbacks.length
  const addIntegration =
    n.kind === 'integration_suggestion' && Boolean(n.integration) && !callbacks.length
  const snooze = n.kind === 'reminder' && n.canSnooze === true
  const openUrl =
    Boolean(n.url) &&
    !hasExplicitOpen &&
    n.kind !== 'monitor_email' &&
    n.kind !== 'reply_message' &&
    n.kind !== 'integration_suggestion'

  return {
    callbacks,
    message,
    addIntegration,
    snooze,
    openUrl,
    hasActions:
      callbacks.length > 0 || message || addIntegration || snooze || openUrl
  }
}

function messageContextLabel(n: NotificationPayload): string | null {
  const email = n.email
  if (!email) return null
  const source = email.source ?? 'gmail'
  const subject = email.subject.trim()
  if (!subject) {
    return source === 'gmail' || source === 'outlook' || source === 'applemail'
      ? '(no subject)'
      : null
  }
  const providerLabels = MESSAGE_PROVIDER_LABELS[source] ?? []
  const lowerSubject = subject.toLocaleLowerCase()
  for (const label of providerLabels) {
    if (lowerSubject === label.toLocaleLowerCase()) return null
    for (const separator of [' · ', ' • ']) {
      const prefix = `${label}${separator}`
      if (lowerSubject.startsWith(prefix.toLocaleLowerCase())) {
        return subject.slice(prefix.length).trim() || null
      }
    }
  }
  return subject
}

function isOverdue(n: NotificationPayload): boolean {
  return Boolean(n.overdueMs && n.overdueMs >= 60_000)
}

function currentOverdueMs(n: NotificationPayload, nowMs: number): number | null {
  if (!isOverdue(n)) return null
  return (n.overdueMs ?? 0) + Math.max(0, nowMs - n.createdAtMs)
}

function estimatedTitleLines(text: string): number {
  if (text.length > TITLE_CHARS_PER_LINE * 2) return 3
  return text.length > TITLE_CHARS_PER_LINE ? 2 : 1
}

function reminderBodyLineClamp(overdue: boolean): number {
  return overdue ? 2 : 3
}

function resultBodyLineClamp(body: string): number {
  return body.length > BODY_CHARS_PER_LINE * 2 ? 3 : 2
}

export function notificationCardHeight(n: NotificationPayload): number {
  if (n.kind === 'monitor_email' || n.kind === 'reply_message') {
    const context = messageContextLabel(n)
    const snippet = n.email?.snippet ?? ''
    const snippetLines = snippet
      ? snippet.length > BODY_CHARS_PER_LINE || /[\r\n]/.test(snippet)
        ? 2
        : 1
      : 0
    const content =
      LINE_HEIGHT + (context ? 1 + 16 : 0) + (snippetLines ? 2 + 16 * snippetLines : 0)
    if (content <= CONTENT_SMALL) return NOTIFICATION_CARD_COMPACT_HEIGHT
    return content <= CONTENT_MEDIUM ? MEDIUM_HEIGHT : LARGE_HEIGHT
  }
  if (
    n.kind === 'integration_suggestion' ||
    n.kind === 'action_result' ||
    n.kind === 'system'
  ) {
    if (resultBodyLineClamp(n.body) === 3) return LARGE_HEIGHT
    return n.body.length > BODY_CHARS_PER_LINE
      ? MEDIUM_HEIGHT
      : NOTIFICATION_CARD_COMPACT_HEIGHT
  }
  const overdue = isOverdue(n)
  const lines = Math.min(estimatedTitleLines(n.body), reminderBodyLineClamp(overdue))
  const content = lines * LINE_HEIGHT + (overdue ? OVERDUE_LINE : 0)
  if (content <= CONTENT_SMALL) return NOTIFICATION_CARD_COMPACT_HEIGHT
  return content <= CONTENT_MEDIUM ? MEDIUM_HEIGHT : LARGE_HEIGHT
}

export function overdueLabel(n: NotificationPayload, nowMs: number): string | null {
  const elapsedOverdueMs = currentOverdueMs(n, nowMs)
  if (elapsedOverdueMs === null) return null
  const minutes = Math.floor(elapsedOverdueMs / 60_000)
  if (minutes < 60) return `${minutes} min overdue`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours} hr overdue`
  const days = Math.floor(hours / 24)
  return `${days} day${days === 1 ? '' : 's'} overdue`
}

function senderDisplayName(from: string): string {
  const match = from.match(/^\s*"?([^"<]+?)"?\s*</)
  const name = (match ? match[1] : from).trim()
  return name || from
}

function pendingLabel(actionId: string): string {
  if (
    ['view', 'open_task', 'view_conversation', 'voiceos_view_grokbot'].includes(actionId)
  ) {
    return 'Loading…'
  }
  if (['open', 'voiceos_open_source'].includes(actionId)) return 'Opening…'
  if (actionId === 'relaunch') return 'Reopening…'
  return 'Running…'
}

function kindLabel(n: NotificationPayload): string {
  if (n.kind === 'reminder') return 'Reminder'
  if (n.kind === 'integration_suggestion') return 'Integration suggestion'
  if (n.kind === 'monitor_email') return 'New email'
  if (n.kind === 'reply_message') {
    return n.email?.source === 'slack' ? 'Slack reply' : 'Message reply'
  }
  if (n.kind === 'action_result') {
    return n.actionOk ? 'Scheduled action' : 'Action needs attention'
  }
  return 'Notification'
}

export function linkifyText(
  text: string,
  onOpen: (url: string) => void
): ReactNode {
  const parts = text.split(URL_IN_TEXT)
  if (parts.length === 1) return text
  return parts.map((part, index) => {
    if (!/^https?:\/\//i.test(part)) return part
    const url = part.replace(/[).,;:!?]+$/, '')
    const trailing = part.slice(url.length)
    return (
      <Fragment key={index}>
        <span
          role="link"
          tabIndex={0}
          title={url}
          onClick={(event) => {
            event.stopPropagation()
            onOpen(url)
          }}
          onKeyDown={(event) => {
            if (event.key !== 'Enter') return
            event.preventDefault()
            event.stopPropagation()
            onOpen(url)
          }}
          style={{
            color: '#409CFF',
            textDecoration: 'underline',
            textUnderlineOffset: 2,
            cursor: 'pointer',
            wordBreak: 'break-all'
          }}
        >
          {url}
        </span>
        {trailing}
      </Fragment>
    )
  })
}

function BellPaths({ glyphId }: { glyphId: string }): JSX.Element {
  return (
    <>
      <path
        fill={`url(#${glyphId})`}
        d="M12 2.75c-3.35 0-6.05 2.7-6.05 6.05 0 3.9-.95 5.9-1.9 7.05-.5.62-.08 1.65.85 1.65h14.2c.93 0 1.35-1.03.85-1.65-.95-1.15-1.9-3.15-1.9-7.05 0-3.35-2.7-6.05-6.05-6.05Z"
      />
      <path
        fill="#FFFFFF"
        fillOpacity="0.5"
        d="M9.75 19.5a2.25 2.25 0 0 0 4.5 0Z"
      />
    </>
  )
}

function MailPaths({ cutout, glyphId }: { cutout: string; glyphId: string }): JSX.Element {
  return (
    <>
      <rect
        x="2.75"
        y="4.9"
        width="18.5"
        height="14.2"
        rx="3.1"
        fill={`url(#${glyphId})`}
      />
      <path
        d="M6.1 8.35l4.75 3.55a1.9 1.9 0 0 0 2.3 0l4.75-3.55"
        stroke={cutout}
        strokeWidth="1.7"
        strokeLinecap="round"
        fill="none"
      />
    </>
  )
}

function ChatBubblePaths({
  cutout,
  glyphId
}: {
  cutout: string
  glyphId: string
}): JSX.Element {
  return (
    <>
      <path
        fill={`url(#${glyphId})`}
        d="M12 3.1c-5.1 0-9.25 3.4-9.25 7.6 0 2.4 1.35 4.55 3.5 5.95-.15 1.15-.65 2.2-1.5 3.05-.3.3-.1.85.35.8 1.85-.2 3.4-.9 4.55-1.7.75.15 1.55.25 2.35.25 5.1 0 9.25-3.4 9.25-7.6S17.1 3.1 12 3.1Z"
      />
      <g fill={cutout}>
        <circle cx="8.2" cy="10.7" r="1.15" />
        <circle cx="12" cy="10.7" r="1.15" />
        <circle cx="15.8" cy="10.7" r="1.15" />
      </g>
    </>
  )
}

function CheckPaths({ cutout, glyphId }: { cutout: string; glyphId: string }): JSX.Element {
  return (
    <>
      <circle cx="12" cy="12" r="9.4" fill={`url(#${glyphId})`} />
      <path
        d="m7.9 12.4 2.75 2.75 5.45-5.6"
        stroke={cutout}
        strokeWidth="2.1"
        strokeLinecap="round"
        strokeLinejoin="round"
        fill="none"
      />
    </>
  )
}

function AlertPaths({ cutout, glyphId }: { cutout: string; glyphId: string }): JSX.Element {
  return (
    <>
      <path
        fill={`url(#${glyphId})`}
        d="M10.26 3.9c.76-1.33 2.72-1.33 3.48 0l7.45 12.93c.77 1.33-.2 3-1.74 3H4.55c-1.54 0-2.5-1.67-1.74-3L10.26 3.9Z"
      />
      <path
        d="M12 9.1v4.5"
        stroke={cutout}
        strokeWidth="2"
        strokeLinecap="round"
      />
      <circle cx="12" cy="16.55" r="1.1" fill={cutout} />
    </>
  )
}

function NotificationIcon({ payload }: { payload: NotificationPayload }): JSX.Element {
  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, '')
  const [integrationLogoFailed, setIntegrationLogoFailed] = useState(false)
  const sourceAppIcon = payload.sourceApp?.icon?.trim()
  const integration = payload.sourceApp
    ? {
        name: payload.sourceApp.name,
        logo:
          sourceAppIcon ||
          (payload.sourceApp.id.trim().toLowerCase() === 'codex'
            ? codexIcon
            : undefined)
      }
    : payload.kind === 'integration_suggestion'
      ? payload.integration ?? null
      : null

  useEffect(() => {
    setIntegrationLogoFailed(false)
  }, [integration?.logo])

  if (integration) {
    if (integration.logo && !integrationLogoFailed) {
      return (
        <img
          src={integration.logo}
          alt=""
          aria-hidden="true"
          width={30}
          height={30}
          className="voiceos-notification-icon"
          onError={() => setIntegrationLogoFailed(true)}
          style={{
            display: 'block',
            objectFit: 'contain',
            filter: 'drop-shadow(0 1px 3px rgba(0,0,0,0.2))'
          }}
        />
      )
    }
    return (
      <div
        aria-hidden="true"
        className="voiceos-notification-icon-fallback"
        style={{
          width: 30,
          height: 30,
          borderRadius: 8,
          background: 'rgba(255,255,255,0.12)',
          color: 'rgba(255,255,255,0.92)',
          fontSize: 14,
          fontWeight: 700
        }}
      >
        {integration.name.charAt(0).toUpperCase()}
      </div>
    )
  }

  const source = payload.email?.source
  const emailSourceAppIcon = source ? SOURCE_APP_ICONS[source] : null
  if (emailSourceAppIcon) {
    return (
      <img
        src={emailSourceAppIcon}
        alt=""
        aria-hidden="true"
        width={30}
        height={30}
        className="voiceos-notification-icon"
        style={{
          display: 'block',
          objectFit: 'contain',
          filter: 'drop-shadow(0 1px 3px rgba(0,0,0,0.2))'
        }}
      />
    )
  }

  const tile =
    payload.kind === 'reminder'
      ? TILE_COLORS.reminder
      : payload.kind === 'monitor_email'
        ? TILE_COLORS.mail
        : payload.kind === 'reply_message'
          ? payload.email?.source === 'slack'
            ? TILE_COLORS.slack
            : TILE_COLORS.imessage
          : payload.kind === 'action_result'
            ? payload.actionOk
              ? TILE_COLORS.ok
              : TILE_COLORS.attention
            : TILE_COLORS.system

  const gradId = `vnTileGrad-${uid}`
  const sheenId = `vnTileSheen-${uid}`
  const glyphId = `vnTileGlyph-${uid}`

  const glyph =
    payload.kind === 'reminder' ? (
      <BellPaths glyphId={glyphId} />
    ) : payload.kind === 'monitor_email' ? (
      <MailPaths cutout={tile.cutout} glyphId={glyphId} />
    ) : payload.kind === 'reply_message' ? (
      <ChatBubblePaths cutout={tile.cutout} glyphId={glyphId} />
    ) : payload.kind === 'action_result' && payload.actionOk ? (
      <CheckPaths cutout={tile.cutout} glyphId={glyphId} />
    ) : (
      <AlertPaths cutout={tile.cutout} glyphId={glyphId} />
    )

  return (
    <svg
      width="30"
      height="30"
      viewBox="0 0 34 34"
      aria-hidden="true"
      className="voiceos-notification-icon"
      style={{ filter: 'drop-shadow(0 1px 3px rgba(0,0,0,0.2))' }}
    >
      <defs>
        <linearGradient
          id={gradId}
          x1="17"
          y1="0"
          x2="17"
          y2="34"
          gradientUnits="userSpaceOnUse"
        >
          <stop stopColor={tile.top} />
          <stop offset="0.55" stopColor={tile.mid} />
          <stop offset="1" stopColor={tile.deep} />
        </linearGradient>
        <radialGradient id={sheenId} cx="0.5" cy="0" r="1">
          <stop stopColor="#FFFFFF" stopOpacity="0.26" />
          <stop offset="0.6" stopColor="#FFFFFF" stopOpacity="0" />
        </radialGradient>
        <linearGradient
          id={glyphId}
          x1="12"
          y1="2"
          x2="12"
          y2="21.5"
          gradientUnits="userSpaceOnUse"
        >
          <stop stopColor="#FFFFFF" />
          <stop offset="1" stopColor="#FFFFFF" stopOpacity="0.6" />
        </linearGradient>
      </defs>
      <path d={SQUIRCLE_34} fill={`url(#${gradId})`} />
      <path d={SQUIRCLE_34} fill={`url(#${sheenId})`} />
      <g transform="translate(6.5 6.5) scale(0.875)">{glyph}</g>
      <path
        d={SQUIRCLE_34}
        fill="none"
        stroke="rgba(255,255,255,0.18)"
        strokeWidth="1"
      />
    </svg>
  )
}

function ReminderActionButtons({
  actions,
  invoke,
  disabled = false
}: {
  actions: readonly NotificationAction[]
  invoke: (actionId: string) => Promise<{ ok: boolean; error?: string }>
  disabled?: boolean
}): JSX.Element {
  const pendingRef = useRef(false)
  const [pending, setPending] = useState<string | null>(null)
  const [error, setError] = useState('')
  const [completed, setCompleted] = useState(false)

  const run = async (actionId: string): Promise<void> => {
    if (disabled || pendingRef.current || completed) return
    pendingRef.current = true
    setPending(actionId)
    setError('')
    try {
      const result = await invoke(actionId)
      if (result.ok) {
        setCompleted(true)
        return
      }
      setError(result.error || 'Action failed. Try reconnecting the app.')
    } catch {
      setError('Could not reach the app. Reconnect and try again.')
    } finally {
      setPending(null)
    }
    pendingRef.current = false
  }

  const feedback = error || (completed ? 'Done' : '')

  return (
    <div
      style={{
        position: 'relative',
        boxSizing: 'border-box',
        minWidth: 0,
        maxWidth: '100%'
      }}
      onClick={(event) => event.stopPropagation()}
    >
      <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 5 }}>
        {actions.map((action, index) => (
          <button
            key={action.id}
            type="button"
            title={action.title ?? action.label}
            aria-label={action.title ?? action.label}
            disabled={disabled || Boolean(pending) || completed}
            onClick={() => void run(action.id)}
            className={`voiceos-notification-action voiceos-notification-action--${index === 0 ? 'primary' : 'secondary'}`}
            style={{
              minWidth: 0,
              maxWidth: 130,
              flex: '0 1 auto',
              height: 22,
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
              opacity: pending && pending !== action.id ? 0.5 : 1
            }}
          >
            {pending === action.id ? pendingLabel(action.id) : action.label}
          </button>
        ))}
      </div>
      <div
        role="status"
        aria-live="polite"
        title={error}
        style={{
          position: 'absolute',
          bottom: 'calc(100% + 4px)',
          right: 0,
          width: 300,
          maxWidth: 'calc(100vw - 58px)',
          visibility: feedback ? 'visible' : 'hidden',
          padding: '3px 7px',
          borderRadius: 6,
          background: 'rgba(38, 38, 42, 0.96)',
          color: '#fff',
          fontSize: 11,
          lineHeight: '16px',
          overflow: 'hidden',
          textOverflow: 'ellipsis',
          whiteSpace: 'nowrap'
        }}
      >
        {feedback}
      </div>
    </div>
  )
}

function getNotificationNodes(root: HTMLElement | null): HTMLElement[] {
  if (!root) return []
  if (typeof root.querySelectorAll === 'function') {
    return Array.from(root.querySelectorAll<HTMLElement>('[data-notification-id]'))
  }
  const matches: HTMLElement[] = []
  const walk = (node: Node): void => {
    const el = node as unknown as {
      getAttribute?: (name: string) => string | null
      childNodes?: Node[]
    }
    if (el.getAttribute?.('data-notification-id')) {
      matches.push(node as HTMLElement)
    }
    if (el.childNodes) {
      for (const child of el.childNodes) walk(child)
    }
  }
  walk(root)
  return matches
}

function notificationNodeId(node: HTMLElement): string {
  return node.dataset?.notificationId ?? node.getAttribute?.('data-notification-id') ?? ''
}

function useNotificationMotion(
  listRef: RefObject<HTMLDivElement | null>,
  busyRef: RefObject<boolean>,
  notificationId: string | undefined,
  waiting: readonly NotificationPayload[],
  expanded: boolean
): {
  captureLayout: (advance: boolean) => void
  moving: boolean
} {
  const previous = useRef<Map<string, number> | null>(null)
  const promote = useRef(false)
  const [moving, setMoving] = useState(false)
  const layoutKey = `${notificationId ?? ''}:${expanded}:${waiting.map((n) => n.id).join(',')}`

  const captureLayout = useCallback(
    (advance: boolean) => {
      previous.current = new Map(
        getNotificationNodes(listRef.current).map((node) => [
          notificationNodeId(node),
          node.getBoundingClientRect().top
        ])
      )
      promote.current = advance
    },
    [listRef]
  )

  useIsomorphicLayoutEffect(() => {
    const positions = previous.current
    previous.current = null
    if (!positions || !notificationId || !listRef.current) return

    const animations: Animation[] = []
    let frame = 0
    const reduced =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches

    for (const node of getNotificationNodes(listRef.current)) {
      const id = notificationNodeId(node)
      const oldTop = positions.get(id)
      const offset =
        oldTop !== undefined
          ? oldTop - node.getBoundingClientRect().top
          : promote.current
            ? STACK_OFFSET_Y
            : 0
      if (!reduced && Math.abs(offset) > 0.5 && typeof node.animate === 'function') {
        animations.push(
          node.animate(
            [{ transform: `translateY(${offset}px)` }, { transform: 'translateY(0)' }],
            {
              duration: NOTIFICATION_STACK_MOTION_MS,
              easing: 'cubic-bezier(0.22, 1, 0.36, 1)'
            }
          )
        )
      }
    }

    promote.current = false
    busyRef.current = animations.length > 0
    setMoving(busyRef.current)

    const tick = (): void => {
      const complete = animations.every((animation) => animation.playState === 'finished')
      if (complete) {
        busyRef.current = false
        setMoving(false)
      } else {
        frame = requestAnimationFrame(tick)
      }
    }
    tick()

    return () => {
      cancelAnimationFrame(frame)
      for (const animation of animations) animation.cancel()
      busyRef.current = false
      setMoving(false)
    }
  }, [notificationId, layoutKey, listRef, busyRef])

  return { captureLayout, moving }
}

function StackLayers({
  count,
  nativeMaterialAttached,
  isDarkMode
}: {
  count: number
  nativeMaterialAttached: boolean
  isDarkMode: boolean
}): JSX.Element | null {
  const layers = stackLayerCount(count)
  if (layers < 1) return null
  const nativeSkin = NATIVE_CARD_SKINS[isDarkMode ? 'dark' : 'light']

  return (
    <>
      {Array.from({ length: layers }, (_, index) => layers - index).map((depth) => {
        const cardOffset = depth * STACK_OFFSET_Y
        return (
          <div
            key={depth}
            aria-hidden="true"
            className="voiceos-notification-surface"
            data-material-band={STACK_OFFSET_Y}
            style={{
              position: 'absolute',
              left: depth * STACK_INSET_X,
              right: depth * STACK_INSET_X,
              top: cardOffset,
              height: '100%',
              borderRadius: NOTIFICATION_CARD_CORNER_RADIUS,
              clipPath: `inset(calc(100% - ${STACK_OFFSET_Y}px) 0 0 0)`,
              background: nativeMaterialAttached
                ? nativeSkin.background
                : OPAQUE_CARD_BACKGROUND,
              border: nativeMaterialAttached ? nativeSkin.border : OPAQUE_CARD_BORDER,
              boxShadow: nativeMaterialAttached
                ? nativeSkin.insetShadow
                : 'inset 0 1px 0 rgba(255, 255, 255, 0.1)',
              filter: nativeMaterialAttached
                ? isDarkMode
                  ? 'drop-shadow(0 -0.5px 0 rgba(255, 255, 255, 0.2)) drop-shadow(0 1px 1px rgba(0, 0, 0, 0.24))'
                  : 'drop-shadow(0 -0.5px 0 rgba(255, 255, 255, 0.42)) drop-shadow(0 1px 1px rgba(0, 0, 0, 0.1))'
                : 'drop-shadow(0 1px 1px rgba(0, 0, 0, 0.18))'
            }}
          />
        )
      })}
    </>
  )
}

export function SchedulingNotificationCard(): JSX.Element | null {
  const [payload, setPayload] = useState<NotificationPayload | null>(null)
  const [nowMs, setNowMs] = useState(() => Date.now())
  const [animateIn, setAnimateIn] = useState(true)
  const [hoveredId, setHoveredId] = useState<string | null>(null)
  const [focusedId, setFocusedId] = useState<string | null>(null)
  const [waiting, setWaiting] = useState<NotificationPayload[]>([])
  const [nativeMaterialAttached, setNativeMaterialAttached] = useState(false)
  const [isDarkMode, setIsDarkMode] = useState(
    () =>
      (typeof window !== 'undefined' &&
        window.matchMedia?.('(prefers-color-scheme: dark)').matches) ||
      false
  )
  const [expanded, setExpanded] = useState(false)

  const audioRef = useRef<HTMLAudioElement | null>(null)
  const audioNotificationIdRef = useRef<string | null>(null)
  const payloadRef = useRef<NotificationPayload | null>(null)
  const waitingRef = useRef<NotificationPayload[]>(waiting)
  const expandedRef = useRef(expanded)
  const motionBusyRef = useRef(false)
  const listRef = useRef<HTMLDivElement | null>(null)
  const mouseCapturedRef = useRef(false)

  payloadRef.current = payload
  waitingRef.current = waiting
  expandedRef.current = expanded

  useEffect(() => {
    const query = window.matchMedia?.('(prefers-color-scheme: dark)')
    if (!query) return
    const update = (): void => setIsDarkMode(query.matches)
    update()
    query.addEventListener?.('change', update)
    return () => query.removeEventListener?.('change', update)
  }, [])

  const stopAudio = useCallback(() => {
    const audio = audioRef.current
    const notificationId = audioNotificationIdRef.current
    audioRef.current = null
    audioNotificationIdRef.current = null
    if (audio) {
      audio.onended = null
      audio.onerror = null
      audio.pause()
      audio.src = ''
      if (notificationId) {
        window.kestrel?.notifySchedulingNotificationSpeechFinished?.(notificationId)
      }
    }
  }, [])

  const finish = useCallback(
    (notificationId: string, outcome: NotificationResultOutcome, url?: string) => {
      if (motionBusyRef.current) return
      if (payloadRef.current?.id === notificationId) stopAudio()
      window.kestrel?.sendSchedulingNotificationResult?.({
        notificationId,
        outcome,
        ...(url ? { url } : {})
      })
    },
    [stopAudio]
  )

  const requestExpanded = useCallback((next: boolean) => {
    if (motionBusyRef.current) return
    setExpanded(next)
    window.kestrel?.setSchedulingNotificationExpanded?.(next)
  }, [])

  const { captureLayout, moving } = useNotificationMotion(
    listRef,
    motionBusyRef,
    payload?.id,
    waiting,
    expanded
  )

  const interactiveRect = useCallback(
    (withOverhang: boolean): NotificationBoundsRect | null => {
      const listRect = listRef.current?.getBoundingClientRect()
      if (!listRect) return null
      const overhang = withOverhang ? NOTIFICATION_CLOSE_OVERHANG : 0
      return {
        left: listRect.left - overhang,
        top: listRect.top - overhang,
        right: listRect.right,
        bottom: listRect.bottom
      }
    },
    []
  )

  const publishHoverRect = useCallback(() => {
    const rect = interactiveRect(false)
    if (!rect) return
    window.kestrel?.setSchedulingNotificationHoverRect?.(rect)
  }, [interactiveRect])

  const captureMouse = useCallback(() => {
    const rect = interactiveRect(true)
    if (!rect) return
    mouseCapturedRef.current = true
    window.kestrel?.setSchedulingNotificationMouseEvents?.(false, rect)
  }, [interactiveRect])

  const releaseMouse = useCallback(() => {
    mouseCapturedRef.current = false
    setHoveredId(null)
    window.kestrel?.setSchedulingNotificationMouseEvents?.(true)
  }, [])

  const leaveCapture = useCallback(
    (event: MouseEvent<HTMLDivElement>) => {
      const related = event.relatedTarget
      if (
        typeof Node !== 'undefined' &&
        related instanceof Node &&
        listRef.current?.contains?.(related)
      ) {
        return
      }
      releaseMouse()
    },
    [releaseMouse]
  )

  useEffect(() => {
    const bridge = window.kestrel
    if (!bridge) return

    const unsubShow = bridge.onSchedulingNotificationShow?.((incoming) => {
      if (!incoming?.notification) return
      const prevId = payloadRef.current?.id
      const advance = incoming.transition === 'advance' && payloadRef.current !== null
      if (advance) captureLayout(true)
      setAnimateIn(payloadRef.current === null)
      stopAudio()
      setHoveredId((id) =>
        advance ? (id === prevId ? incoming.notification.id : id) : null
      )
      if (!advance) mouseCapturedRef.current = false
      waitingRef.current = Array.isArray(incoming.waiting) ? incoming.waiting : []
      setWaiting(waitingRef.current)
      setNativeMaterialAttached(incoming.nativeMaterialAttached === true)
      expandedRef.current = advance && incoming.expanded === true
      setExpanded(expandedRef.current)
      payloadRef.current = incoming.notification
      setPayload(incoming.notification)
    })

    const unsubBacklog = bridge.onSchedulingNotificationBacklog?.((incoming) => {
      const next = Array.isArray(incoming?.waiting) ? incoming.waiting : []
      if (
        expandedRef.current &&
        waitingRef.current.some((old) => !next.some((n) => n.id === old.id))
      ) {
        captureLayout(false)
      }
      waitingRef.current = next
      setWaiting(next)
      if (next.length === 0) setExpanded(false)
    })

    const unsubHide = bridge.onSchedulingNotificationHide?.((options) => {
      if (
        !options?.preserveSpeechFor ||
        audioNotificationIdRef.current !== options.preserveSpeechFor
      ) {
        stopAudio()
      }
      mouseCapturedRef.current = false
      setHoveredId(null)
      setFocusedId(null)
      setExpanded(false)
      payloadRef.current = null
      setPayload(null)
    })

    const unsubSpeech = bridge.onSchedulingNotificationSpeech?.((speech) => {
      if (!speech?.audioBase64) return
      if (payloadRef.current?.id !== speech.notificationId) return
      stopAudio()
      const audio = new Audio(
        `data:${speech.mimeType || 'audio/mpeg'};base64,${speech.audioBase64}`
      )
      audio.volume = 1.0
      audioRef.current = audio
      audioNotificationIdRef.current = speech.notificationId
      const finishAudio = (): void => {
        if (audioRef.current === audio) stopAudio()
      }
      audio.onended = finishAudio
      audio.onerror = finishAudio
      Promise.resolve(audio.play()).catch(finishAudio)
    })

    const unsubSpeechStop = bridge.onSchedulingNotificationSpeechStop?.(() => stopAudio())

    return () => {
      unsubShow?.()
      unsubHide?.()
      unsubBacklog?.()
      unsubSpeech?.()
      unsubSpeechStop?.()
      stopAudio()
    }
  }, [stopAudio, captureLayout])

  useEffect(() => {
    window.kestrel?.notifySchedulingNotificationReady?.()
  }, [])

  useEffect(() => {
    if (!payload) return
    const id = payload.id
    const frame = requestAnimationFrame(() => {
      window.kestrel?.notifySchedulingNotificationShown?.(id)
    })
    return () => cancelAnimationFrame(frame)
  }, [payload])

  useEffect(() => {
    if (!payload) return
    setNowMs(Date.now())
    const interval = window.setInterval(() => setNowMs(Date.now()), 60_000)
    return () => window.clearInterval(interval)
  }, [payload])

  useIsomorphicLayoutEffect(() => {
    if (!payload) return
    publishHoverRect()
    if (mouseCapturedRef.current) captureMouse()
  }, [captureMouse, publishHoverRect, expanded, payload, waiting])

  if (!payload) return null

  const { cards, hidden } = expanded
    ? expandedLayout(payload, waiting)
    : { cards: [payload], hidden: 0 }
  const canExpand = waiting.length > 0
  const nativeSkin = NATIVE_CARD_SKINS[isDarkMode ? 'dark' : 'light']
  const primaryTextColor =
    nativeMaterialAttached && !isDarkMode
      ? 'rgba(24, 31, 39, 0.96)'
      : 'rgba(255, 255, 255, 0.96)'
  const secondaryTextColor =
    nativeMaterialAttached && !isDarkMode
      ? 'rgba(38, 47, 57, 0.68)'
      : 'rgba(255, 255, 255, 0.7)'
  const tertiaryTextColor =
    nativeMaterialAttached && !isDarkMode
      ? 'rgba(49, 59, 70, 0.56)'
      : 'rgba(255, 255, 255, 0.55)'
  const messagePreviewTextColor =
    nativeMaterialAttached && !isDarkMode
      ? 'rgba(38, 47, 57, 0.76)'
      : 'rgba(255, 255, 255, 0.67)'

  const actionButton = (
    notificationId: string,
    label: string,
    outcome: NotificationResultOutcome,
    primary: boolean,
    title?: string
  ): JSX.Element => (
    <button
      type="button"
      onClick={(event) => {
        event.stopPropagation()
        finish(notificationId, outcome)
      }}
      title={title}
      disabled={moving}
      className={`voiceos-notification-action ${
        primary
          ? 'voiceos-notification-action--primary'
          : 'voiceos-notification-action--secondary'
      }`}
    >
      {label}
    </button>
  )

  const notchButton = (label: string, onClick: () => void): JSX.Element => (
    <button
      type="button"
      disabled={moving}
      title="View in notch"
      onClick={(event) => {
        event.stopPropagation()
        onClick()
      }}
      className="voiceos-notification-action voiceos-notification-action--secondary"
    >
      {label}
    </button>
  )

  const rootStyle: CSSProperties = {
    fontFamily:
      '-apple-system, BlinkMacSystemFont, "SF Pro Text", "Helvetica Neue", sans-serif',
    padding: `${NOTIFICATION_CLOSE_OVERHANG}px ${NOTIFICATION_CLOSE_OVERHANG}px ${NOTIFICATION_SHADOW_MARGIN}px`,
    boxSizing: 'border-box'
  }

  return (
    <div
      className="voiceos-notification-root"
      data-color-scheme={isDarkMode ? 'dark' : 'light'}
      style={rootStyle}
    >
      <div
        ref={listRef}
        data-native-material={nativeMaterialAttached || undefined}
        className="voiceos-notification-list"
        style={{ gap: EXPANDED_CARD_GAP }}
        onMouseEnter={captureMouse}
        onMouseLeave={leaveCapture}
      >
        {cards.map((card, index) => {
          const hovered = hoveredId === card.id || focusedId === card.id
          const isEmail =
            (card.kind === 'monitor_email' || card.kind === 'reply_message') &&
            Boolean(card.email)
          const overdue = overdueLabel(card, nowMs)
          const messageContext = messageContextLabel(card)
          const isFront = index === 0
          const showCollapseAction = isFront && expanded
          const actionLayout = notificationActionLayout(card)
          const collapseButton = showCollapseAction ? (
            <button
              type="button"
              disabled={moving}
              style={{ flexShrink: 0 }}
              onClick={(event) => {
                event.stopPropagation()
                requestExpanded(false)
              }}
              className="voiceos-notification-action voiceos-notification-action--secondary"
            >
              Show less
            </button>
          ) : null
          const hasCollapsedStack = isFront && !expanded && waiting.length > 0

          return (
            <div
              key={card.id}
              data-notification-id={card.id}
              data-native-material={nativeMaterialAttached || undefined}
              style={{
                position: 'relative',
                width: '100%',
                height: notificationCardHeight(card),
                flexShrink: 0
              }}
              onMouseEnter={() => setHoveredId(card.id)}
              onFocusCapture={() => setFocusedId(card.id)}
              onBlurCapture={(event: FocusEvent<HTMLDivElement>) => {
                if (!event.currentTarget?.contains?.(event.relatedTarget as Node)) {
                  setFocusedId(null)
                }
              }}
            >
              <button
                type="button"
                aria-label="Close"
                disabled={moving}
                className="voiceos-notification-close"
                onMouseEnter={() => {
                  setHoveredId(card.id)
                  captureMouse()
                }}
                onClick={(event) => {
                  event.stopPropagation()
                  finish(card.id, 'dismissed')
                }}
                style={{
                  opacity: hovered ? 1 : 0,
                  pointerEvents: hovered ? 'auto' : 'none',
                  transform: hovered
                    ? 'translate(-25%, -25%) scale(1)'
                    : 'translate(-25%, -25%) scale(0.8)'
                }}
              >
                <svg width="11" height="11" viewBox="0 0 12 12" aria-hidden="true">
                  <path
                    d="M9 3L3 9M3 3l6 6"
                    stroke="currentColor"
                    strokeWidth="1.6"
                    strokeLinecap="round"
                  />
                </svg>
              </button>

              {isFront && !expanded ? (
                <StackLayers
                  count={waiting.length}
                  nativeMaterialAttached={nativeMaterialAttached}
                  isDarkMode={isDarkMode}
                />
              ) : null}

              <div
                role="alertdialog"
                className="voiceos-notification-surface"
                data-native-material={nativeMaterialAttached || undefined}
                aria-live="assertive"
                aria-label={`${kindLabel(card)}: ${
                  card.kind === 'reminder' ? card.body : card.title
                }`}
                onClick={
                  canExpand && !expanded ? () => requestExpanded(true) : undefined
                }
                style={{
                  cursor: canExpand && !expanded ? 'default' : undefined,
                  position: 'relative',
                  width: '100%',
                  height: '100%',
                  boxSizing: 'border-box',
                  overflow: 'hidden',
                  borderRadius: NOTIFICATION_CARD_CORNER_RADIUS,
                  border: nativeMaterialAttached
                    ? nativeSkin.border
                    : OPAQUE_CARD_BORDER,
                  background: nativeMaterialAttached
                    ? nativeSkin.background
                    : OPAQUE_CARD_BACKGROUND,
                  boxShadow: nativeMaterialAttached
                    ? hasCollapsedStack
                      ? `${nativeSkin.insetShadow}, 0 1px 2px rgba(0, 0, 0, ${isDarkMode ? 0.2 : 0.08})`
                      : `${nativeSkin.insetShadow}, 0 4px 12px rgba(0, 0, 0, ${isDarkMode ? 0.28 : 0.14})`
                    : 'inset 0 1px 0 rgba(255, 255, 255, 0.1), 0 4px 10px rgba(0, 0, 0, 0.22)',
                  color: primaryTextColor,
                  opacity: 1,
                  animation: animateIn ? 'voiceosNotifFadeIn 180ms ease-out' : 'none'
                }}
              >
                <div
                  aria-hidden="true"
                  style={{
                    position: 'absolute',
                    top: 0,
                    left: '15%',
                    right: '15%',
                    height: 1,
                    background:
                      'linear-gradient(90deg, transparent, rgba(255,255,255,0.22), transparent)'
                  }}
                />
                <div className="voiceos-notification-content">
                  <NotificationIcon payload={card} />
                  {card.kind === 'reminder' ? (
                    <div className="voiceos-notification-text-col">
                      <div
                        className="voiceos-notification-reminder-body"
                        style={{
                          color: primaryTextColor,
                          display: '-webkit-box',
                          WebkitLineClamp: reminderBodyLineClamp(overdue !== null),
                          WebkitBoxOrient: 'vertical',
                          overflow: 'hidden'
                        }}
                      >
                        {linkifyText(card.body, (url) =>
                          finish(card.id, 'opened', url)
                        )}
                      </div>
                      {overdue ? (
                        <div
                          className="voiceos-notification-overdue"
                          style={{ color: tertiaryTextColor }}
                        >
                          {overdue}
                        </div>
                      ) : null}
                    </div>
                  ) : isEmail && card.email ? (
                    <div className="voiceos-notification-text-col">
                      <div
                        className="voiceos-notification-title"
                        style={{ color: primaryTextColor }}
                      >
                        {senderDisplayName(card.email.from)}
                      </div>
                      {messageContext ? (
                        <div
                          className="voiceos-notification-context"
                          style={{ color: secondaryTextColor }}
                        >
                          {messageContext}
                        </div>
                      ) : null}
                      {card.email.snippet ? (
                        <div
                          className="voiceos-notification-snippet"
                          style={{
                            color: messagePreviewTextColor,
                            display: '-webkit-box',
                            WebkitLineClamp: 2,
                            WebkitBoxOrient: 'vertical',
                            overflow: 'hidden'
                          }}
                        >
                          {card.email.snippet}
                        </div>
                      ) : null}
                    </div>
                  ) : (
                    <div className="voiceos-notification-text-col">
                      <div
                        className="voiceos-notification-title"
                        style={{ color: primaryTextColor }}
                      >
                        {card.title}
                      </div>
                      <div
                        className="voiceos-notification-body"
                        style={{
                          color: secondaryTextColor,
                          display: '-webkit-box',
                          WebkitLineClamp: resultBodyLineClamp(card.body),
                          WebkitBoxOrient: 'vertical',
                          overflow: 'hidden'
                        }}
                      >
                        {linkifyText(card.body, (url) =>
                          finish(card.id, 'opened', url)
                        )}
                      </div>
                    </div>
                  )}
                </div>

                {actionLayout.hasActions || showCollapseAction ? (
                  <div
                    className="voiceos-notification-actions"
                    style={{
                      maxWidth: 'calc(100% - 20px)',
                      opacity: hovered ? 1 : 0,
                      transform: hovered ? 'translateY(0)' : 'translateY(4px)',
                      pointerEvents: hovered ? 'auto' : 'none',
                      transition: 'opacity 140ms ease, transform 140ms ease'
                    }}
                  >
                    <div
                      aria-hidden="true"
                      style={{
                        position: 'absolute',
                        inset: '-9px -12px',
                        display: nativeMaterialAttached ? 'none' : undefined,
                        background: 'rgba(20, 20, 24, 0.9)',
                        filter: 'blur(10px)',
                        borderRadius: 999,
                        zIndex: -1
                      }}
                    />
                    {collapseButton}
                    {actionLayout.callbacks.length > 0 ? (
                      <ReminderActionButtons
                        actions={actionLayout.callbacks}
                        disabled={moving}
                        invoke={async () => ({
                          ok: false,
                          error: 'Reconnect the app to use this action.'
                        })}
                      />
                    ) : null}
                    {actionLayout.snooze
                      ? actionButton(
                          card.id,
                          `Snooze ${REMINDER_SNOOZE_MINUTES} min`,
                          'snooze',
                          !actionLayout.openUrl && !actionLayout.callbacks.length
                        )
                      : null}
                    {actionLayout.openUrl
                      ? actionButton(card.id, 'Open', 'opened', true, card.url)
                      : null}
                    {actionLayout.message ? (
                      <>
                        {notchButton('View', () => {
                          if (!motionBusyRef.current) {
                            finish(card.id, 'opened')
                          }
                        })}
                        {actionButton(card.id, 'Open', 'opened', true)}
                      </>
                    ) : null}
                    {actionLayout.addIntegration
                      ? actionButton(
                          card.id,
                          card.integration?.acceptLabel ?? 'Add',
                          'done',
                          true
                        )
                      : null}
                  </div>
                ) : null}
              </div>
            </div>
          )
        })}

        {hidden > 0 ? (
          <div
            style={{
              height: EXPANDED_MORE_ROW_HEIGHT,
              flexShrink: 0,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center'
            }}
          >
            <div className="voiceos-notification-more">+{hidden} more</div>
          </div>
        ) : null}
      </div>
    </div>
  )
}

export default SchedulingNotificationCard
