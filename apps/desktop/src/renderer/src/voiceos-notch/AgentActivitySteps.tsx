import { useId, type JSX, type ReactNode } from 'react'
import type { NotchActivityStep } from '../../../shared/types'
import canvasIcon from '../features/apps/assets/canvas-BoTJMpxX.webp'
import claudeCodeIcon from '../features/apps/assets/claude-code-Dw3-grMH.webp'
import codexIcon from '../features/apps/assets/codex-D9jbUyKb.webp'
import gmailIcon from '../features/apps/assets/gmail-BUTd6bEJ.webp'
import googleCalendarIcon from '../features/apps/assets/google-calendar-CKPlrU38.png'
import googleDriveIcon from '../features/apps/assets/googledrive-DIPm4m7m.webp'
import jiraIcon from '../features/apps/assets/jira-DpFHaLoP.svg'
import linearIcon from '../features/apps/assets/linear-DztaJEkQ.webp'
import manusIcon from '../features/apps/assets/manus-CljnQL4A.png'
import notionIcon from '../features/apps/assets/notion-D2S2HET5.webp'
import obsidianIcon from '../features/apps/assets/obsidian-BjtW_doA.webp'
import outlookIcon from '../features/apps/assets/outlook-BSRmcVCt.webp'
import slackIcon from '../features/apps/assets/slack-Bj1CmN7u.webp'
import spotifyIcon from '../features/apps/assets/spotify-BFgRiOrv.webp'
import twitterIcon from '../features/apps/assets/x-Bn5IjkS-.webp'

export interface ActivityStepItem extends NotchActivityStep {
  slug?: string
}

const LOCAL_INTEGRATION_ICONS: Record<string, string> = {
  gmail: gmailIcon,
  googlecalendar: googleCalendarIcon,
  googledrive: googleDriveIcon,
  googlesuper: googleDriveIcon,
  googlesheets: googleDriveIcon,
  googledocs: googleDriveIcon,
  notion: notionIcon,
  slack: slackIcon,
  outlook: outlookIcon,
  linear: linearIcon,
  jira: jiraIcon,
  canvas: canvasIcon,
  twitter: twitterIcon,
  manus: manusIcon,
  spotify: spotifyIcon,
  obsidian: obsidianIcon,
  'claude-code': claudeCodeIcon,
  claude_code: claudeCodeIcon,
  codex: codexIcon
}

const NATIVE_INTEGRATION_SLUGS: Record<string, string> = {
  voiceosfiles: 'files',
  voiceosreminders: 'reminders',
  voiceosimessage: 'imessage',
  voiceosnotes: 'applenotes',
  voiceosapplecalendar: 'applecalendar',
  voiceosspotify: 'spotify',
  voiceosapplemail: 'applemail'
}

const SCHEDULING_TOOL_NAMES = new Set([
  'voiceos_create_reminder',
  'voiceos_update_reminder',
  'voiceos_schedule_action',
  'voiceos_create_email_monitor',
  'voiceos_snooze_notification',
  'voiceos_dismiss_notification',
  'voiceos_list_scheduled',
  'voiceos_cancel_scheduled',
  'voiceos_pause_scheduled',
  'voiceos_resume_scheduled',
  'create_reminder',
  'update_reminder',
  'schedule_action',
  'create_email_monitor',
  'snooze_notification',
  'dismiss_notification',
  'list_scheduled',
  'cancel_scheduled',
  'pause_scheduled',
  'resume_scheduled'
])

/** Map a tool name or step label onto a VoiceOS integration slug when known. */
export function getAppSlug(toolName?: string, message?: string): string | null {
  const tool = toolName?.trim() ?? ''
  const customServerId =
    tool.match(/^custom_integration:([^:]+)/i)?.[1] ??
    tool.match(/^custom_mcp_([^_]+)_/i)?.[1]
  if (/^custom_integration:|^custom_mcp_/i.test(tool)) {
    const serverKey = (customServerId ?? '').toLowerCase().replace(/[_-]/g, '')
    return Object.hasOwn(NATIVE_INTEGRATION_SLUGS, serverKey)
      ? NATIVE_INTEGRATION_SLUGS[serverKey]!
      : null
  }

  const text = (tool || message || '').toUpperCase()
  const toolLower = tool.toLowerCase()
  if (/applemusic|apple_music|apple music/.test(toolLower)) return 'applemusic'
  if (text.includes('CHATGPT') || text.includes('VOICEOS_CHATGPT') || text.includes('OPENAI')) {
    return 'chatgpt'
  }
  if (text.includes('CLAUDE_CODE') || text.includes('CLAUDECODE') || text.includes('CLAUDE CODE')) {
    return 'claude-code'
  }
  if (
    text.includes('VOICEOS_CODEX') ||
    text.includes('VOICEOSCODEX') ||
    text.includes('DISPATCH_CODEX') ||
    /\bCODEX\b/.test(text)
  ) {
    return 'codex'
  }
  if (text.includes('OBSIDIAN')) return 'obsidian'
  if (text.includes('IMESSAGE') || text.includes('VOICEOSIMESSAGE')) return 'imessage'
  if (text.includes('REMINDERS') || text.includes('VOICEOSREMINDERS')) return 'reminders'
  if (text.includes('VOICEOSFILES') || text.includes('VOICEOS_FILES') || text.includes('FINDER_')) {
    return 'files'
  }
  if (text.includes('VOICEOSNOTES') || text.includes('VOICEOS_NOTES') || text.includes('APPLENOTES')) {
    return 'applenotes'
  }
  if (
    text.includes('APPLECALENDAR') ||
    text.includes('VOICEOSAPPLECALENDAR') ||
    text.includes('APPLE_CALENDAR')
  ) {
    return 'applecalendar'
  }
  if (text.includes('SPOTIFY')) return 'spotify'

  const toolUpper = tool.toUpperCase()
  if (
    toolUpper.includes('VOICEOSAPPLEMAIL') ||
    toolUpper.includes('VOICEOS_APPLEMAIL') ||
    /^MAIL_(SEND|REPLY|MOVE|LIST_UNREAD|READ_MESSAGE|SEARCH|SEARCH_BODIES)$/.test(toolUpper)
  ) {
    return 'applemail'
  }
  if (
    text.includes('OUTLOOK') ||
    text.includes('MICROSOFT_GRAPH') ||
    text.includes('MICROSOFT_OUTLOOK')
  ) {
    return 'outlook'
  }
  if (text.includes('GMAIL') || text.includes('GOOGLE_MAIL')) return 'gmail'
  if (text.includes('SLACK')) return 'slack'
  if (text.includes('TWITTER')) return 'twitter'
  if (text.includes('NOTION')) return 'notion'
  if (text.includes('MANUS')) return 'manus'
  if (
    text.includes('GOOGLECALENDAR') ||
    text.includes('GOOGLE_CALENDAR') ||
    text.includes('GCAL') ||
    /^CALENDAR_/.test(toolUpper) ||
    /\bCALENDAR\b/.test(text)
  ) {
    return 'googlecalendar'
  }
  if (text.includes('LINEAR')) return 'linear'
  if (text.includes('JIRA') || text.includes('ATLASSIAN')) return 'jira'
  if (text.includes('CANVAS')) return 'canvas'
  if (
    text.includes('GOOGLESUPER') ||
    text.includes('GOOGLEDRIVE') ||
    text.includes('GOOGLE_DRIVE') ||
    text.includes('GDRIVE') ||
    /^DRIVE_/.test(toolUpper) ||
    /\bGOOGLE DRIVE\b/.test(text)
  ) {
    if (
      text.includes('SPREADSHEET') ||
      text.includes('SHEET') ||
      text.includes('BATCH_GET') ||
      text.includes('BATCH_UPDATE') ||
      text.includes('UPSERT') ||
      text.includes('EXECUTE_SQL')
    ) {
      return 'googlesheets'
    }
    if (
      text.includes('DOCUMENT') ||
      text.includes('_DOC') ||
      text.includes('REPLACE_ALL_TEXT') ||
      text.includes('INSERT_TEXT')
    ) {
      return 'googledocs'
    }
    return 'googledrive'
  }
  return null
}

function isSchedulingTool(toolName?: string): boolean {
  if (!toolName) return false
  const normalized = toolName.trim().toLowerCase()
  const customId =
    normalized.match(/^custom_integration:([^:]+)/)?.[1] ??
    normalized.match(/^custom_mcp_([^_]+)_/)?.[1]
  if (customId !== undefined) {
    return customId.replace(/[_-]/g, '') === 'voiceosscheduling'
  }
  return SCHEDULING_TOOL_NAMES.has(normalized) || normalized.includes('voiceos_scheduling')
}

function isWebActivity(step: ActivityStepItem): boolean {
  const normalized = `${step.toolName || ''} ${step.label}`.toLowerCase()
  return (
    normalized.includes('web_fetch') ||
    normalized.includes('web_search') ||
    normalized.includes('search_web') ||
    normalized.includes('browser_search') ||
    normalized.includes('google_search') ||
    normalized.includes('web search') ||
    normalized.includes('searching the web')
  )
}

const SQUIRCLE_34 =
  'M17 0C3.75 0 0 3.75 0 17 0 30.25 3.75 34 17 34 30.25 34 34 30.25 34 17 34 3.75 30.25 0 17 0Z'

function ReminderBellIcon({ size = 14 }: { size?: number }): JSX.Element {
  const uid = useId()
  const tileId = `remBellTile-${uid}`
  const glyphId = `remBellGlyph-${uid}`
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 34 34"
      aria-hidden="true"
      style={{ flexShrink: 0 }}
    >
      <defs>
        <linearGradient
          id={tileId}
          x1="17"
          y1="0"
          x2="17"
          y2="34"
          gradientUnits="userSpaceOnUse"
        >
          <stop stopColor="#FFB84D" />
          <stop offset="0.55" stopColor="#F28C00" />
          <stop offset="1" stopColor="#E07800" />
        </linearGradient>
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
      <path d={SQUIRCLE_34} fill={`url(#${tileId})`} />
      <g transform="translate(6.5 6.5) scale(0.875)">
        <path
          fill={`url(#${glyphId})`}
          d="M12 2.75c-3.35 0-6.05 2.7-6.05 6.05 0 3.9-.95 5.9-1.9 7.05-.5.62-.08 1.65.85 1.65h14.2c.93 0 1.35-1.03.85-1.65-.95-1.15-1.9-3.15-1.9-7.05 0-3.35-2.7-6.05-6.05-6.05Z"
        />
        <path
          fill="#FFFFFF"
          fillOpacity="0.5"
          d="M9.75 19.5a2.25 2.25 0 0 0 4.5 0Z"
        />
      </g>
      <path
        d={SQUIRCLE_34}
        fill="none"
        stroke="rgba(255,255,255,0.18)"
        strokeWidth="1"
      />
    </svg>
  )
}

function AppLogoMonogram({ slug, size }: { slug: string; size: number }): JSX.Element {
  return (
    <span
      aria-hidden="true"
      data-app-logo-fallback={slug}
      style={{
        width: size,
        height: size,
        borderRadius: Math.max(2, Math.round(size * 0.22)),
        background: 'rgba(127,127,127,0.16)',
        color: 'rgba(255,255,255,0.72)',
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        flexShrink: 0,
        fontSize: Math.max(9, Math.round(size * 0.44)),
        fontWeight: 600,
        lineHeight: 1
      }}
    >
      {(slug.trim()[0] || '?').toUpperCase()}
    </span>
  )
}

export function AppLogo({ slug, size = 14 }: { slug: string; size?: number }): JSX.Element {
  const normalizedSlug = /CHATGPT|VOICEOS_CHATGPT|OPENAI/i.test(slug)
    ? 'chatgpt'
    : slug.trim().toLowerCase()
  const localLogoSrc = LOCAL_INTEGRATION_ICONS[normalizedSlug]
  if (!localLogoSrc) {
    return <AppLogoMonogram slug={normalizedSlug} size={size} />
  }
  return (
    <img
      src={localLogoSrc}
      alt=""
      width={size}
      height={size}
      aria-hidden="true"
      style={{ flexShrink: 0, objectFit: 'contain', borderRadius: 2 }}
    />
  )
}

function WebSearchIcon({ size = 14 }: { size?: number }): JSX.Element {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <circle cx="7" cy="7" r="4.7" stroke="currentColor" strokeWidth="1.25" />
      <path
        d="M10.4 10.4 13.2 13.2"
        stroke="currentColor"
        strokeWidth="1.35"
        strokeLinecap="round"
      />
      <path
        d="M2.6 7h8.8M7 2.3c1.2 1.3 1.8 2.9 1.8 4.7S8.2 10.4 7 11.7C5.8 10.4 5.2 8.8 5.2 7S5.8 3.6 7 2.3Z"
        stroke="currentColor"
        strokeWidth="0.95"
        strokeLinecap="round"
        strokeLinejoin="round"
        opacity="0.85"
      />
    </svg>
  )
}

function ScreenIcon({ size = 14 }: { size?: number }): JSX.Element {
  const iconSize = size - 1
  return (
    <svg width={iconSize} height={iconSize} viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <rect
        x="2"
        y="3"
        width="12"
        height="8"
        rx="2"
        stroke="currentColor"
        strokeWidth="1.3"
      />
      <path
        d="M6.4 13h3.2M8 11v2"
        stroke="currentColor"
        strokeWidth="1.3"
        strokeLinecap="round"
      />
    </svg>
  )
}

/** 14x14 left icon that always remains on the left edge of an activity pill. */
export function StepIcon({
  step,
  size = 14
}: {
  step: ActivityStepItem
  size?: number
}): ReactNode {
  if (isSchedulingTool(step.toolName)) {
    return <ReminderBellIcon size={size} />
  }
  const slug = step.slug || getAppSlug(step.toolName, step.label)
  if (slug) {
    return <AppLogo slug={slug} size={size} />
  }
  if (isWebActivity(step)) {
    return <WebSearchIcon size={size} />
  }
  const normalized = (step.toolName || '').trim().toLowerCase()
  if (normalized === 'view_screen' || normalized === 'look_at_screen') {
    return <ScreenIcon size={size} />
  }
  return <span className="agent-notch-activity-dot" aria-hidden="true" />
}

/** 9x9 trailing checkmark rendered as the 3rd sibling when a step completes. */
export function DoneCheck(): JSX.Element {
  return (
    <svg width="9" height="9" viewBox="0 0 10 10" fill="none" aria-hidden="true">
      <path
        d="M1.7 5.2 3.9 7.3 8.3 2.7"
        stroke="currentColor"
        strokeWidth="1.45"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  )
}

const ACTION_WORDS: ReadonlyArray<readonly [string, string]> = [
  ['find_nearby', 'Finding'],
  ['current_location', 'Locating'],
  ['view_screen', 'Looking'],
  ['look_at_screen', 'Looking'],
  ['web_fetch', 'Reading'],
  ['reading', 'Reading'],
  ['read', 'Reading'],
  ['fetch', 'Fetching'],
  ['search', 'Searching'],
  ['find', 'Finding'],
  ['check', 'Checking'],
  ['edit', 'Editing'],
  ['send', 'Sending'],
  ['write', 'Writing'],
  ['draft', 'Writing'],
  ['reply', 'Replying'],
  ['type', 'Typing'],
  ['share', 'Sharing'],
  ['cancel', 'Canceling'],
  ['pause', 'Pausing'],
  ['resume', 'Resuming'],
  ['schedule', 'Scheduling'],
  ['create', 'Creating'],
  ['update', 'Updating'],
  ['delete', 'Deleting'],
  ['open', 'Opening'],
  ['sync', 'Syncing']
]

/** Resolve a single-word VoiceOS gerund label from a step's tool name and description. */
export function getStepActionWord(step: ActivityStepItem): string {
  const text = `${step.toolName || ''} ${step.label}`.toLowerCase()
  const match = ACTION_WORDS.find(([needle]) => text.includes(needle))
  return match?.[1] ?? 'Working'
}

/** Deduplication key collapsing steps for the same integration/tool into one pill. */
export function getStepIconKey(step: ActivityStepItem): string {
  const slug = step.slug || getAppSlug(step.toolName, step.label)
  return slug || step.toolName || step.label
}

/** VoiceOS activity pill stack, deduplicated by icon key and preserving running state. */
export function AgentActivityStepsStack({
  steps
}: {
  steps: readonly ActivityStepItem[]
}): ReactNode {
  const visibleSteps = steps.reduce<ActivityStepItem[]>((items, step) => {
    const iconKey = getStepIconKey(step)
    const existingIndex = items.findIndex((item) => getStepIconKey(item) === iconKey)
    if (existingIndex === -1) {
      return [...items, step]
    }
    const existing = items[existingIndex]!
    const merged: ActivityStepItem = {
      ...existing,
      state: existing.state === 'running' || step.state === 'running' ? 'running' : 'done'
    }
    return items.map((item, index) => (index === existingIndex ? merged : item))
  }, [])

  if (visibleSteps.length === 0) return null

  return (
    <div
      data-agent-notch-skip-focus
      className="agent-notch-activity"
      aria-live="polite"
      aria-label="Agent activity"
    >
      {visibleSteps.map((step) => {
        const isRunning = step.state === 'running'
        const iconKey = getStepIconKey(step)
        return (
          <span
            key={iconKey}
            className={`agent-notch-activity-tag ${isRunning ? 'is-running' : 'is-done'}`}
            title={step.label}
            aria-label={`${step.label}${isRunning ? ' running' : ' complete'}`}
          >
            <span className="agent-notch-activity-tag-icon" aria-hidden="true">
              <StepIcon step={step} />
            </span>
            <span className="agent-notch-activity-tag-label">
              {getStepActionWord(step)}
            </span>
            {!isRunning && (
              <span className="agent-notch-activity-tag-check">
                <DoneCheck />
              </span>
            )}
          </span>
        )
      })}
    </div>
  )
}

/** VoiceOS footer-morph wrapper around the activity pill stack. */
export function AgentActivityFooter({
  steps
}: {
  steps: readonly ActivityStepItem[]
}): ReactNode {
  if (steps.length === 0) return null
  return (
    <div className="agent-notch-footer-morph is-tags">
      <div className="agent-notch-footer-face agent-notch-footer-face-tags is-active">
        <AgentActivityStepsStack steps={steps} />
      </div>
    </div>
  )
}
