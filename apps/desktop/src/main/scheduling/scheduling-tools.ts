import type {
  ScheduledItemRecord,
  UserNotificationRecord
} from '../../shared/types'
import type { Tool, ToolContext, ToolOutcome, ToolSpec } from '../assistant/types'
import { createSnoozeReminder } from './scheduling-engine'
import type { SchedulingStore } from './scheduling-store'
import {
  MAX_SNOOZE_MINUTES,
  REMINDER_SNOOZE_MINUTES,
  buildRecurrence,
  buildScheduleGlance,
  currentTimezone,
  describeAbsoluteTime,
  describeRecurrence,
  matchReplayedCreate,
  nextOccurrence,
  recordCreate,
  resolveFireAt,
  resolveReminderUrl,
  type ScheduleGlanceLanguage,
  type TurnContext
} from './timezone'

export interface VisibleNotification {
  notification: UserNotificationRecord
  visibleNow: boolean
}

export interface SchedulingToolRuntimeDeps {
  store: SchedulingStore
  getCurrentUserId: () => string | null
  isRemindersEnabled?: () => boolean
  requestSweep?: (reason: string) => void
  getVisibleNotification?: () => VisibleNotification | null
  noteNotificationResolved?: (notificationId: string) => void
  getTimezone?: () => string
  getLanguage?: () => ScheduleGlanceLanguage
  now?: () => number
}

export interface SchedulingExecutionResult {
  ok: true
  message: string
  spokenResponse?: string
  card?: Record<string, unknown>
  results?: Array<Record<string, unknown>>
  text?: string
  target?: string
  data: Record<string, unknown>
}

export const REMINDER_CREATION_TOOL_NAMES: ReadonlySet<string> = new Set([
  'create_reminder',
  'update_reminder'
])

const HONESTY_SUFFIX =
  ' HONESTY: only tell the user this succeeded if the call returns persisted:true — an error means NOTHING was saved, so say it failed. Never promise future work without one of these scheduling tools succeeding.'

interface InternalToolDef {
  spec: ToolSpec
  execute: (
    args: Record<string, unknown>,
    deps: SchedulingToolRuntimeDeps,
    turnContext: TurnContext | null
  ) => SchedulingExecutionResult
}

function asTrimmedString(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

function getCurrentUserIdOrThrow(deps: SchedulingToolRuntimeDeps): string {
  const id = asTrimmedString(deps.getCurrentUserId())
  if (!id) {
    throw new Error(
      'No signed-in user, so nothing could be scheduled. Ask the user to sign in first.'
    )
  }
  return id
}

function isLegacyManusNotification(notification: UserNotificationRecord): boolean {
  const url = notification.meta?.url
  if (typeof url !== 'string') return false
  return (
    /^https:\/\/manus\.im\/app\/([A-Za-z0-9_-]{6,64})$/.test(url) ||
    /^http:\/\/127\.0\.0\.1:47831\/open\/([A-Za-z0-9_-]{6,64})\?t=[a-fA-F0-9]{32}$/.test(url)
  )
}

function notificationDisplayText(n: UserNotificationRecord): string {
  return n.kind === 'reminder' ? n.body : n.title
}

function resolveNotificationTarget(
  args: Record<string, unknown>,
  deps: SchedulingToolRuntimeDeps
): UserNotificationRecord {
  const userId = getCurrentUserIdOrThrow(deps)
  const idArg = asTrimmedString(args.notification_id)
  const targetId = idArg || deps.getVisibleNotification?.()?.notification.id
  if (!targetId) {
    throw new Error(
      "There is no notification on the user's screen right now (and none was shown recently), so there is nothing to snooze or dismiss. If the user means an upcoming reminder, use list_scheduled + cancel_scheduled instead."
    )
  }
  const notification = deps.store.getNotificationById(targetId)
  if (!notification || notification.userId !== userId) {
    throw new Error(
      idArg
        ? `No notification with id "${idArg}". Use the id from the ACTIVE NOTIFICATION CARD context, or omit notification_id to target the card on screen.`
        : 'The notification on screen could no longer be found. Nothing was changed.'
    )
  }
  return notification
}

function findItemByIdArgOrThrow(
  deps: SchedulingToolRuntimeDeps,
  userId: string,
  rawId: unknown
): ScheduledItemRecord {
  const idArg = asTrimmedString(rawId)
  if (!idArg) {
    throw new Error("id is required. Call list_scheduled first to find the item's id.")
  }
  try {
    return deps.store.findItemByIdArg(userId, idArg)
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    if (message.startsWith('No scheduled item with id')) {
      throw new Error(
        `No scheduled item with id "${idArg}". Call list_scheduled to see current items.`
      )
    }
    throw err
  }
}

function describeItemSchedule(item: ScheduledItemRecord, nowMs: number): string {
  if (item.kind === 'monitor') {
    const pollIntervalMs =
      typeof item.payload.pollIntervalMs === 'number' ? item.payload.pollIntervalMs : 120_000
    const minutes = Math.round(pollIntervalMs / 60_000)
    return `checks Gmail every ${minutes} min`
  }
  if (item.kind === 'reply_watch') {
    const provider = typeof item.payload.provider === 'string' ? item.payload.provider : ''
    const counterpart =
      typeof item.payload.counterpart === 'string' ? item.payload.counterpart : ''
    return `watching ${provider} for a reply from ${counterpart}`
  }
  if (item.kind === 'reminder' && item.payload.recurrence) {
    return describeRecurrence(item.payload.recurrence)
  }
  if (item.nextFireAtMs) {
    return describeAbsoluteTime(item.nextFireAtMs, item.timezone, nowMs)
  }
  return item.status
}

function execCreateReminder(
  args: Record<string, unknown>,
  deps: SchedulingToolRuntimeDeps,
  turnContext: TurnContext | null
): SchedulingExecutionResult {
  const message = asTrimmedString(args.message)
  if (!message) {
    throw new Error('message is required — what should the reminder say?')
  }
  const userId = getCurrentUserIdOrThrow(deps)
  const nowMs = (deps.now ?? Date.now)()
  const timezone = deps.getTimezone?.() ?? currentTimezone()
  const firstFireAt = resolveFireAt(args, nowMs, { fieldName: 'fire_at_iso' })
  const recurrence = buildRecurrence(
    asTrimmedString(args.repeat) || 'none',
    firstFireAt,
    timezone
  )
  const url = resolveReminderUrl(args.url)

  if (turnContext) {
    const replayed = matchReplayedCreate(turnContext, firstFireAt, message, nowMs)
    if (replayed) {
      return {
        ok: true,
        message: `${replayed.message} NOTE: this reminder was already saved by an earlier attempt of this same interrupted request — it exists exactly once. Do not create it again.`,
        spokenResponse: replayed.message,
        target: typeof replayed.data?.id === 'string' ? replayed.data.id : undefined,
        data: { ...(replayed.data ?? {}), deduplicated: true }
      }
    }
  }

  const item = deps.store.insertItem(
    {
      userId,
      kind: 'reminder',
      title: `Reminder: ${message.slice(0, 80)}`,
      payload: { message, recurrence, url },
      timezone,
      nextFireAtMs: firstFireAt
    },
    nowMs
  )
  deps.requestSweep?.('reminder created')

  const when = describeAbsoluteTime(firstFireAt, timezone, nowMs)
  const repeatNote = recurrence ? `, repeating ${describeRecurrence(recurrence)}` : ''
  const visibleCard = deps.getVisibleNotification?.() ?? null
  const unresolvedNote = visibleCard
    ? ` NOTE: the notification card "${notificationDisplayText(visibleCard.notification)}" is still unresolved and WILL re-appear on screen. If this new reminder was meant to defer that card, dismiss it now with dismiss_notification; otherwise leave it.`
    : ''
  const spokenSummary = `Reminder saved for ${when}${repeatNote}. It will fire on this device even offline.${url ? ' The card will have an Open button for the link.' : ''}`

  const result: SchedulingExecutionResult = {
    ok: true,
    message: `${spokenSummary}${unresolvedNote}`,
    spokenResponse: spokenSummary,
    target: item.id,
    data: {
      persisted: true,
      id: item.id,
      scheduled_for: when,
      repeats: recurrence ? describeRecurrence(recurrence) : 'never',
      ...(url ? { url } : {}),
      ...(visibleCard ? { unresolved_notification_id: visibleCard.notification.id } : {})
    }
  }

  if (turnContext) {
    recordCreate(
      turnContext,
      {
        fireAtMs: firstFireAt,
        message,
        result: {
          ok: true,
          message: spokenSummary,
          data: result.data
        }
      },
      nowMs
    )
  }

  return result
}

function execUpdateReminder(
  args: Record<string, unknown>,
  deps: SchedulingToolRuntimeDeps
): SchedulingExecutionResult {
  const userId = getCurrentUserIdOrThrow(deps)
  const item = findItemByIdArgOrThrow(deps, userId, args.id)
  if (item.kind !== 'reminder') {
    throw new Error(
      `"${item.title}" is a ${item.kind}, not a reminder — only reminders can be updated. Cancel and recreate it instead.`
    )
  }
  if (item.status !== 'active' && item.status !== 'paused') {
    throw new Error(
      `"${item.title}" is ${item.status} and can no longer be updated. Create a new reminder with create_reminder instead.`
    )
  }

  const message = asTrimmedString(args.message)
  const url = resolveReminderUrl(args.url)
  const repeatArg = asTrimmedString(args.repeat)
  const hasNewTime = asTrimmedString(args.fire_at_iso) !== '' || args.delay_minutes != null
  if (!message && !url && !repeatArg && !hasNewTime) {
    throw new Error(
      'Nothing to change — provide at least one of message, url, fire_at_iso/delay_minutes, or repeat.'
    )
  }

  const nowMs = (deps.now ?? Date.now)()
  const timezone = deps.getTimezone?.() ?? currentTimezone()
  const newMessage = message || item.payload.message
  const fireAt = hasNewTime
    ? resolveFireAt(args, nowMs, { fieldName: 'fire_at_iso' })
    : item.nextFireAtMs ?? nowMs
  const recurrence = repeatArg
    ? buildRecurrence(repeatArg, fireAt, timezone)
    : item.payload.recurrence

  deps.store.updateItemSchedule(
    item.id,
    {
      title: `Reminder: ${newMessage.slice(0, 80)}`,
      payload: {
        message: newMessage,
        recurrence,
        url: url ?? item.payload.url ?? null
      },
      ...(hasNewTime || repeatArg ? { nextFireAtMs: fireAt } : {})
    },
    nowMs
  )
  deps.requestSweep?.('reminder updated')

  const when = describeAbsoluteTime(fireAt, timezone, nowMs)
  const changed = [
    message ? 'text' : null,
    url ? 'link' : null,
    hasNewTime ? 'time' : null,
    repeatArg ? 'repeat' : null
  ]
    .filter(Boolean)
    .join(', ')

  const msg = `Updated (${changed}) — the same reminder now fires ${when}. No duplicate was created.`
  return {
    ok: true,
    message: msg,
    spokenResponse: msg,
    target: item.id,
    data: {
      persisted: true,
      id: item.id,
      scheduled_for: when,
      ...(url ? { url } : {})
    }
  }
}

function execSnoozeNotification(
  args: Record<string, unknown>,
  deps: SchedulingToolRuntimeDeps
): SchedulingExecutionResult {
  const minutesRaw = args.minutes
  const minutesNum =
    typeof minutesRaw === 'number'
      ? minutesRaw
      : typeof minutesRaw === 'string' && minutesRaw.trim()
        ? Number(minutesRaw)
        : REMINDER_SNOOZE_MINUTES

  if (!Number.isFinite(minutesNum) || minutesNum <= 0) {
    throw new Error('minutes must be a positive number of minutes.')
  }
  const minutes = Math.max(1, Math.round(minutesNum))
  if (minutes > MAX_SNOOZE_MINUTES) {
    throw new Error(
      'Snoozing is limited to one week. For anything later, dismiss this notification and create a new reminder with create_reminder.'
    )
  }

  const notification = resolveNotificationTarget(args, deps)
  if (notification.kind !== 'reminder' || isLegacyManusNotification(notification)) {
    throw new Error(
      `Only reminder notifications can be snoozed — this one is "${notificationDisplayText(notification)}" (${notification.kind}). Dismiss it with dismiss_notification, or act on its contents directly.`
    )
  }

  const nowMs = (deps.now ?? Date.now)()
  let item: ScheduledItemRecord
  try {
    item = createSnoozeReminder(notification, minutes, {
      db: deps.store,
      now: () => nowMs,
      getTimezone: deps.getTimezone,
      requestSweep: deps.requestSweep
    })
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    if (message.includes('Create a fresh reminder instead.')) {
      throw new Error(
        'This notification was already snoozed for that duration and that snooze has since fired or been cancelled. Create a fresh reminder with create_reminder instead.'
      )
    }
    throw err
  }

  deps.store.markNotificationRead(notification.id, notification.userId, nowMs)
  deps.noteNotificationResolved?.(notification.id)

  const when = item.nextFireAtMs
    ? describeAbsoluteTime(item.nextFireAtMs, item.timezone, nowMs)
    : `in ${minutes} minutes`
  const msg = `Snoozed — "${notification.body}" will remind again ${when}. The card is dismissed until then.`

  return {
    ok: true,
    message: msg,
    spokenResponse: msg,
    target: item.id,
    data: {
      persisted: true,
      notification_id: notification.id,
      minutes,
      fires: when
    }
  }
}

function execDismissNotification(
  args: Record<string, unknown>,
  deps: SchedulingToolRuntimeDeps
): SchedulingExecutionResult {
  const notification = resolveNotificationTarget(args, deps)
  const nowMs = (deps.now ?? Date.now)()
  deps.store.markNotificationRead(notification.id, notification.userId, nowMs)
  deps.noteNotificationResolved?.(notification.id)

  const msg = `Done — "${notificationDisplayText(notification)}" is dismissed. Recurring reminders and monitors stay scheduled; use cancel_scheduled to stop one for good.`
  return {
    ok: true,
    message: msg,
    spokenResponse: msg,
    target: notification.id,
    data: {
      persisted: true,
      notification_id: notification.id
    }
  }
}

function execListScheduled(
  args: Record<string, unknown>,
  deps: SchedulingToolRuntimeDeps
): SchedulingExecutionResult {
  const userId = getCurrentUserIdOrThrow(deps)
  const nowMs = (deps.now ?? Date.now)()
  const timezone = deps.getTimezone?.() ?? currentTimezone()
  const language = deps.getLanguage?.() ?? 'en'
  const items = deps.store.listItemsForUser(userId, ['active', 'executing', 'paused'])

  if (items.length === 0) {
    const emptyMsg = 'There are no active reminders, scheduled actions, or monitors.'
    return {
      ok: true,
      message: emptyMsg,
      spokenResponse: emptyMsg,
      data: { items: [] }
    }
  }

  const rows = items.map((item) => ({
    id: item.id,
    kind: item.kind,
    title: item.title,
    status: item.status,
    schedule: describeItemSchedule(item, nowMs)
  }))

  const allReminders = items.every((item) => item.kind === 'reminder')
  const noun = allReminders
    ? rows.length === 1
      ? 'reminder'
      : 'reminders'
    : rows.length === 1
      ? 'scheduled item'
      : 'scheduled items'

  if (args.show_list === true) {
    const block = buildScheduleGlance(items, nowMs, timezone, language)
    if (block) {
      const summary = `You have ${rows.length} scheduled ${noun}.`
      return {
        ok: true,
        message: summary,
        spokenResponse: summary,
        card: block as unknown as Record<string, unknown>,
        data: { items: rows }
      }
    }
  }

  const lookupText =
    `${rows.length} scheduled item(s):\n` +
    rows
      .map((r) => `- ${r.title} (${r.kind}, ${r.status}, ${r.schedule}) [id: ${r.id}]`)
      .join('\n')
  const inlineSummary = `${rows.length} scheduled item(s): ${rows
    .map((r) => `${r.title} (${r.schedule}, id: ${r.id})`)
    .join('; ')}`
  const spokenSummary = `You have ${rows.length} ${noun}: ${rows
    .map((r) => `${r.title} (${r.schedule})`)
    .join('; ')}.`

  return {
    ok: true,
    message: inlineSummary,
    spokenResponse: spokenSummary,
    text: lookupText,
    results: rows,
    data: { items: rows }
  }
}

function execCancelScheduled(
  args: Record<string, unknown>,
  deps: SchedulingToolRuntimeDeps
): SchedulingExecutionResult {
  const userId = getCurrentUserIdOrThrow(deps)
  const item = findItemByIdArgOrThrow(deps, userId, args.id)
  const nowMs = (deps.now ?? Date.now)()
  const updated = deps.store.transitionItemStatus(
    item.id,
    ['active', 'paused'],
    'cancelled',
    nowMs,
    null
  )
  if (!updated) {
    const current = deps.store.getItem(item.id)
    if (current?.status === 'executing') {
      throw new Error(
        `"${item.title}" has already started running and can no longer be cancelled.`
      )
    }
    throw new Error(
      `"${item.title}" is already ${current?.status ?? item.status} — nothing to cancel.`
    )
  }
  deps.requestSweep?.('item cancelled')

  const msg = `Cancelled: ${item.title}`
  return {
    ok: true,
    message: msg,
    spokenResponse: msg,
    target: item.id,
    data: { persisted: true, id: item.id, status: 'cancelled' }
  }
}

function execPauseScheduled(
  args: Record<string, unknown>,
  deps: SchedulingToolRuntimeDeps
): SchedulingExecutionResult {
  const userId = getCurrentUserIdOrThrow(deps)
  const item = findItemByIdArgOrThrow(deps, userId, args.id)
  if (item.kind === 'action') {
    throw new Error(
      `Scheduled actions can't be paused — cancel it instead (and re-schedule later if needed). "${item.title}" is unchanged.`
    )
  }
  if (item.kind !== 'reminder') {
    throw new Error(
      `Only reminders can be paused — "${item.title}" is a ${item.kind}. Cancel it instead if you want to stop it.`
    )
  }

  const nowMs = (deps.now ?? Date.now)()
  const updated = deps.store.transitionItemStatus(item.id, ['active'], 'paused', nowMs)
  if (!updated) {
    throw new Error(`"${item.title}" is ${item.status}, not active — nothing to pause.`)
  }

  const msg = `Paused: ${item.title}`
  return {
    ok: true,
    message: msg,
    spokenResponse: msg,
    target: item.id,
    data: { persisted: true, id: item.id, status: 'paused' }
  }
}

function execResumeScheduled(
  args: Record<string, unknown>,
  deps: SchedulingToolRuntimeDeps
): SchedulingExecutionResult {
  const userId = getCurrentUserIdOrThrow(deps)
  const item = findItemByIdArgOrThrow(deps, userId, args.id)
  const nowMs = (deps.now ?? Date.now)()
  const timezone = deps.getTimezone?.() ?? currentTimezone()

  let nextFireAtMs: number
  if (item.kind === 'monitor' || item.kind === 'reply_watch') {
    nextFireAtMs = nowMs
  } else if (item.kind === 'reminder' && item.payload.recurrence) {
    nextFireAtMs = nextOccurrence(item.payload.recurrence, nowMs, timezone)
  } else {
    nextFireAtMs = Math.max(item.nextFireAtMs ?? nowMs, nowMs)
  }

  const updated = deps.store.transitionItemStatus(
    item.id,
    ['paused'],
    'active',
    nowMs,
    nextFireAtMs
  )
  if (!updated) {
    throw new Error(`"${item.title}" is ${item.status}, not paused — nothing to resume.`)
  }
  deps.requestSweep?.('item resumed')

  const when =
    updated.kind === 'monitor' || updated.kind === 'reply_watch'
      ? 'checks resume immediately'
      : updated.nextFireAtMs
        ? `next: ${describeAbsoluteTime(updated.nextFireAtMs, updated.timezone, nowMs)}`
        : 'resumed'
  const msg = `Resumed: ${item.title} (${when})`
  return {
    ok: true,
    message: msg,
    spokenResponse: msg,
    target: item.id,
    data: { persisted: true, id: item.id, status: 'active' }
  }
}

const TOOL_DEFS: readonly InternalToolDef[] = [
  {
    spec: {
      name: 'create_reminder',
      description:
        "Create a local reminder that fires on this device at a specific time — works offline, no follow-up model call. This is the DEFAULT tool for EVERY timed 'remind me' request ('remind me in 10 minutes', 'remind me at 5 to call mom', 'every weekday at 9 remind me to check email'): call it directly. EXCEPTION: when an ACTIVE NOTIFICATION CARD reminder is in your context and the user is deferring THAT card ('remind me in an hour', '...instead', 'push it back', 'not now, later'), that is a snooze — use snooze_notification, NOT this tool. Creating a new reminder does not clear the card, so it re-appears and both fire. Do NOT route timed reminders to the Apple Reminders integration, and NEVER answer a 'remind me' request with an integration connect card — this tool needs no integration. Apple Reminders is only for the user explicitly managing that app's lists ('add milk to my Reminders app', 'check off my groceries list'). Give delay_minutes for relative times (supports fractional values like 0.333 for 20 seconds), or fire_at_iso as full ISO-8601 WITH the user's timezone offset (resolve 'at 5 PM' against the current local time in your context; if that time already passed today, use tomorrow). Optional repeat: daily, weekdays, or weekly (weekly repeats on fire_at's weekday). Anything fancier (every 2nd Tuesday, monthly) is NOT supported — say so instead of scheduling." +
        HONESTY_SUFFIX,
      parameters: {
        type: 'object',
        properties: {
          message: {
            type: 'string',
            description:
              "What to remind the user about, phrased as the user meant it (e.g. 'Call mom'). Shown on the card and spoken aloud."
          },
          delay_minutes: {
            type: 'number',
            description:
              "Minutes from now (e.g. 10 for 'in 10 minutes', or fractional such as 0.333 for 20 seconds). Use this OR fire_at_iso."
          },
          fire_at_iso: {
            type: 'string',
            description:
              "Absolute time as ISO-8601 WITH timezone offset, e.g. '2026-07-18T17:00:00-07:00'. Never send a naive time without an offset."
          },
          repeat: {
            type: 'string',
            enum: ['none', 'daily', 'weekdays', 'weekly'],
            description:
              "Repeat pattern. 'weekly' repeats on the same weekday as the first fire. Default none."
          },
          url: {
            type: 'string',
            description:
              'Optional web link (meeting join URL, document). It becomes an Open button on the notification card. NEVER put URLs in message — they would be read aloud.'
          }
        },
        required: ['message']
      },
      risk: 'write',
      requiresConfirmation: false,
      category: 'reminders',
      actionLabel: 'create_reminder'
    },
    execute: execCreateReminder
  },
  {
    spec: {
      name: 'update_reminder',
      description:
        "Change an EXISTING reminder in place: its text, link, time, or repeat pattern. ALWAYS use this when the user modifies a reminder ('add the meeting link', 'make it 3 PM instead', 'change it to say X') — NEVER create a second reminder as an update; that leaves both firing. Use the id from your creation result or list_scheduled. Only the fields you pass change; everything else keeps its current value." +
        HONESTY_SUFFIX,
      parameters: {
        type: 'object',
        properties: {
          id: {
            type: 'string',
            description: "The reminder's id (from creation or list)."
          },
          message: {
            type: 'string',
            description: 'New reminder text. Omit to keep the current text.'
          },
          url: {
            type: 'string',
            description:
              'Web link to attach (meeting join URL) — shown as an Open button on the card. NEVER put URLs in message.'
          },
          delay_minutes: {
            type: 'number',
            description: 'New time: minutes from now. Use this OR fire_at_iso.'
          },
          fire_at_iso: {
            type: 'string',
            description:
              'New absolute time as ISO-8601 WITH timezone offset. Omit both time fields to keep the current schedule.'
          },
          repeat: {
            type: 'string',
            enum: ['none', 'daily', 'weekdays', 'weekly'],
            description:
              "New repeat pattern; 'none' stops repeating. Omit to keep the current pattern."
          }
        },
        required: ['id']
      },
      risk: 'write',
      requiresConfirmation: false,
      category: 'reminders',
      actionLabel: 'update_reminder'
    },
    execute: (args, deps) => execUpdateReminder(args, deps)
  },
  {
    spec: {
      name: 'snooze_notification',
      description:
        `Snooze the notification card the user is looking at (see ACTIVE NOTIFICATION CARD in your context): it is dismissed now and fires again after \`minutes\`. Use for 'snooze it', 'remind me again in 30 minutes', 'ask me later' — and for any timed 'remind me' that defers the card itself: 'remind me in an hour (instead)', 'push it back 20 minutes', 'not now, later'. Prefer this over create_reminder whenever the request is about the card on screen. Any duration up to a week; omit minutes for the default ${REMINDER_SNOOZE_MINUTES} minutes. Snoozing again with a different duration replaces the earlier snooze. Only reminder notifications can snooze — dismiss other kinds instead. Omit notification_id to target the card on screen; only pass it when the context names a different id.` +
        HONESTY_SUFFIX,
      parameters: {
        type: 'object',
        properties: {
          minutes: {
            type: 'number',
            description: `How many minutes from now to remind again (e.g. 30). Default ${REMINDER_SNOOZE_MINUTES}.`
          },
          notification_id: {
            type: 'string',
            description:
              'Optional: the notification id from the ACTIVE NOTIFICATION CARD context. Omit to target the card currently on screen.'
          }
        },
        required: []
      },
      risk: 'write',
      requiresConfirmation: false,
      category: 'reminders',
      actionLabel: 'snooze_notification'
    },
    execute: (args, deps) => execSnoozeNotification(args, deps)
  },
  {
    spec: {
      name: 'dismiss_notification',
      description:
        "Mark the notification card the user is looking at as done and take it off the screen (see ACTIVE NOTIFICATION CARD in your context). Use for 'mark it as done', 'dismiss it', 'got it', 'clear that' — and after you have completed what the notification asked for. Works for any notification kind. This only clears the card: recurring reminders and email monitors stay scheduled (stop those with cancel_scheduled)." +
        HONESTY_SUFFIX,
      parameters: {
        type: 'object',
        properties: {
          notification_id: {
            type: 'string',
            description:
              'Optional: the notification id from the ACTIVE NOTIFICATION CARD context. Omit to target the card currently on screen.'
          }
        },
        required: []
      },
      risk: 'write',
      requiresConfirmation: false,
      category: 'reminders',
      actionLabel: 'dismiss_notification'
    },
    execute: (args, deps) => execDismissNotification(args, deps)
  },
  {
    spec: {
      name: 'list_scheduled',
      description:
        "Retrieve the user's reminders, scheduled actions, email monitors, and reply watches (active and paused) with their ids, schedules and status. Reply watches are created automatically when the user sends a message/email through VoiceOS — they notify once when a reply arrives. Set show_list=true ONLY when the user explicitly asks for the whole list (for example, 'what reminders do I have?', 'show all my reminders', or 'what is scheduled?'). For a question about one specific reminder ('is my Monday reminder set?'), or when looking up an id before cancelling/updating/pausing/resuming, set show_list=false; then answer yes/no and mention only the matching item(s), never enumerate the full result.",
      parameters: {
        type: 'object',
        properties: {
          show_list: {
            type: 'boolean',
            description:
              'True only when the user explicitly requested their whole reminders/scheduled-items list. False for specific-reminder questions and management lookups.'
          }
        },
        required: ['show_list']
      },
      risk: 'read',
      requiresConfirmation: false,
      category: 'reminders',
      actionLabel: 'list_scheduled'
    },
    execute: (args, deps) => execListScheduled(args, deps)
  },
  {
    spec: {
      name: 'cancel_scheduled',
      description:
        "Cancel a reminder, scheduled action, email monitor, or reply watch by id (from list_scheduled). Cancelling a scheduled action means it will NOT run. Use this when the user says to stop watching for someone's reply." +
        HONESTY_SUFFIX,
      parameters: {
        type: 'object',
        properties: {
          id: { type: 'string', description: 'The item id to cancel.' }
        },
        required: ['id']
      },
      risk: 'write',
      requiresConfirmation: false,
      category: 'reminders',
      actionLabel: 'cancel_scheduled'
    },
    execute: (args, deps) => execCancelScheduled(args, deps)
  },
  {
    spec: {
      name: 'pause_scheduled',
      description:
        "Pause a reminder, email monitor, or reply watch by id — it stays listed but won't fire until resumed. Scheduled actions can't be paused (cancel instead)." +
        HONESTY_SUFFIX,
      parameters: {
        type: 'object',
        properties: {
          id: { type: 'string', description: 'The item id to pause.' }
        },
        required: ['id']
      },
      risk: 'write',
      requiresConfirmation: false,
      category: 'reminders',
      actionLabel: 'pause_scheduled'
    },
    execute: (args, deps) => execPauseScheduled(args, deps)
  },
  {
    spec: {
      name: 'resume_scheduled',
      description:
        'Resume a paused reminder or email monitor by id. A recurring reminder resumes at its next occurrence; a one-shot reminder whose time passed fires immediately as overdue.' +
        HONESTY_SUFFIX,
      parameters: {
        type: 'object',
        properties: {
          id: { type: 'string', description: 'The item id to resume.' }
        },
        required: ['id']
      },
      risk: 'write',
      requiresConfirmation: false,
      category: 'reminders',
      actionLabel: 'resume_scheduled'
    },
    execute: (args, deps) => execResumeScheduled(args, deps)
  }
]

/** Return all scheduling tool specs, filtering out creation/update tools when reminders are disabled. */
export function getSchedulingToolSpecs(
  options: { remindersEnabled?: boolean } = {}
): ToolSpec[] {
  const remindersEnabled = options.remindersEnabled ?? true
  return TOOL_DEFS.filter(
    (def) => remindersEnabled || !REMINDER_CREATION_TOOL_NAMES.has(def.spec.name)
  ).map((def) => def.spec)
}

/** Execute one scheduling tool directly with VoiceOS validation and gating semantics. */
export async function executeSchedulingTool(
  toolName: string,
  args: Record<string, unknown>,
  deps: SchedulingToolRuntimeDeps,
  turnContext?: TurnContext | null
): Promise<SchedulingExecutionResult> {
  const def = TOOL_DEFS.find((item) => item.spec.name === toolName)
  if (!def) {
    throw new Error(`Unknown scheduling tool: ${toolName}`)
  }
  const remindersEnabled = deps.isRemindersEnabled?.() ?? true
  if (REMINDER_CREATION_TOOL_NAMES.has(def.spec.name) && !remindersEnabled) {
    throw new Error(
      'Reminders are turned off in VoiceOS settings (Actions → Set reminders). Nothing was scheduled — tell the user to turn it back on first.'
    )
  }
  return def.execute(args ?? {}, deps, turnContext ?? null)
}

/** Build the 8 Kestrel `Tool` wrappers around `TOOL_DEFS`. */
export function createSchedulingTools(deps?: SchedulingToolRuntimeDeps): Tool[] {
  return TOOL_DEFS.map((def): Tool => ({
    spec: def.spec,
    async run(args: Record<string, unknown>, ctx: ToolContext): Promise<ToolOutcome> {
      if (ctx.dryRun) {
        return {
          status: 'ok',
          action: def.spec.name,
          message: `Would run ${def.spec.name}.`,
          spokenResponse: `Would run ${def.spec.name}.`
        }
      }
      const effectiveDeps = ctx.scheduling ?? deps
      if (!effectiveDeps) {
        const msg = 'Scheduling is not available right now.'
        return {
          status: 'error',
          action: def.spec.name,
          message: msg,
          spokenResponse: msg
        }
      }
      const runtimeDeps: SchedulingToolRuntimeDeps = {
        ...effectiveDeps,
        now: effectiveDeps.now ?? (() => ctx.clock().getTime())
      }
      try {
        const res = await executeSchedulingTool(
          def.spec.name,
          args,
          runtimeDeps,
          ctx.turnContext ?? null
        )
        return {
          status: 'ok',
          action: def.spec.name,
          message: res.message,
          spokenResponse: res.spokenResponse ?? res.message,
          ...(res.card ? { card: res.card } : {}),
          ...(res.results ? { results: res.results } : {}),
          ...(res.text ? { text: res.text } : {}),
          ...(res.target ? { target: res.target } : {}),
          data: res.data
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err)
        return {
          status: 'error',
          action: def.spec.name,
          message: msg,
          spokenResponse: msg
        }
      }
    }
  }))
}

/** Build VoiceOS's `ACTIVE NOTIFICATION CARD:` prompt section for the visible/recent notification. */
export function getActiveNotificationContext(
  getVisibleNotification?: (() => VisibleNotification | null) | null,
  nowMs: number = Date.now()
): string | null {
  const visible = getVisibleNotification?.()
  if (!visible) return null
  const n = visible.notification
  const ageMinutes = Math.round((nowMs - n.createdAtMs) / 60_000)
  const fired = ageMinutes <= 1 ? 'just now' : `${ageMinutes} min ago`
  const canSnooze = n.kind === 'reminder' && !isLegacyManusNotification(n)
  let what: string
  if (canSnooze) {
    what = `Reminder — "${n.body}"`
    if (n.meta?.url) what += ` (it carries a link: ${n.meta.url})`
  } else if (n.kind === 'monitor_email' && n.meta?.email) {
    const email = n.meta.email
    what =
      `New-email alert — from ${email.from}, subject "${email.subject}"` +
      (email.snippet ? `, preview: "${email.snippet}"` : '') +
      ` (${email.source || 'gmail'} message id ${email.gmailMessageId})`
  } else if (n.kind === 'reply_message' && n.meta?.email) {
    const reply = n.meta.email
    what =
      `Reply alert — ${reply.from} replied on ${reply.source === 'slack' ? 'Slack' : 'iMessage'}` +
      (reply.snippet ? `: "${reply.snippet}"` : '')
  } else {
    what = `${n.title} — ${n.body}`
  }
  const presence = visible.visibleNow
    ? "is on the user's screen right now"
    : "was on the user's screen moments ago (it hides while they speak to you and returns afterwards if unresolved)"
  return (
    `ACTIVE NOTIFICATION CARD: A VoiceOS notification ${presence}, shown ${fired}: ${what}. ` +
    `For snooze or dismiss, use notification_id ${JSON.stringify(n.id)}. ` +
    `When the user says "it", "that notification", or "the reminder", they mean this one. ` +
    `To mark it done / dismiss it: dismiss_notification. ` +
    (canSnooze
      ? `To snooze it (any duration): snooze_notification. A timed "remind me..." while this card is up ("remind me in an hour", "...instead", "push it back") means DEFER THIS CARD: snooze it — do not create a new reminder, which would leave this card on screen and fire twice. `
      : `This is an app update, not a scheduled reminder, so it cannot be snoozed. `) +
    `If they ask you to act on it or do what it says, treat the notification's text as their request, carry it out with your tools, then dismiss the card.`
  )
}
