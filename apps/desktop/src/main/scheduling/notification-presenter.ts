import { shell } from 'electron'
import { normalizeAgentVoiceSpeed, resolveKokoroVoiceId } from '../../shared/agent-voices'
import type {
  NotificationAction,
  NotificationPayload,
  NotificationResultOutcome,
  NotificationShowPayload,
  UserNotificationRecord
} from '../../shared/types'
import type { AttentionArbiter } from './attention-arbiter'
import {
  expandedLayout,
  expandedWindowHeight,
  extractReminderLink,
  firstUrlInText,
  notificationWindowHeight
} from './notification-window'
import type { NewNotificationInput, SchedulingStore } from './scheduling-store'
import { REMINDER_SNOOZE_MINUTES } from './timezone'

export const SURFACE_ACK_MS = 5_000
export const PRESENT_SETTLE_MS = 800
export const BLOCKED_RECHECK_MS = 3_000
export const EMAIL_RECHECK_MS = 15_000
export const EMAIL_CHECK_BUDGET_MS = 5_000
export const SPEECH_PREPARE_HOLD_MS = 1_200
export const CONTINUING_SPEECH_LIMIT_MS = 60_000
export const AGENT_CONTEXT_RECENCY_MS = 30 * 60_000

const OPEN_NOTIFICATION_SOURCE_ACTION = 'voiceos_open_source'
const MANUS_INTEGRATION_ID = 'manus'
const LEGACY_GROK_BOT_VIEW_ACTION = 'voiceos_view_grokbot'

export interface NotificationSpeechClip {
  audioBase64: string
  mimeType: 'audio/wav'
}

export interface NotificationSpeechHandle {
  stop: () => void
}

export interface NotificationSpeechSynthesizerLike {
  synthesize(text: string, options?: { voice?: string; speed?: number }): Promise<Uint8Array | null>
}

export interface NotificationVoiceSettings {
  agentVoiceEnabled?: boolean
  agentVoiceId?: string
  agentVoiceSpeed?: number
}

export interface NotificationBriefing {
  notifications: UserNotificationRecord[]
  text: string
}

export type NotificationPresenterStore = Pick<
  SchedulingStore,
  | 'enqueueNotification'
  | 'listPendingNotifications'
  | 'markNotificationRead'
  | 'claimNotificationBriefing'
  | 'incrementPresentAttempts'
>

export interface NotificationPresenterDeps<TTimer = ReturnType<typeof setTimeout>> {
  store: NotificationPresenterStore
  arbiter: AttentionArbiter
  now?: () => number
  setTimer?: (fn: () => void, ms: number) => TTimer
  clearTimer?: (handle: TTimer) => void
  showCard: (payload: NotificationShowPayload) => boolean
  hideCard: (options?: { preserveSpeechFor?: string }) => void
  speak?: (
    notificationId: string,
    text: string
  ) => Promise<NotificationSpeechHandle | null> | NotificationSpeechHandle | null
  prepareSpeech?: (text: string) => Promise<NotificationSpeechClip | null>
  playPreparedSpeech?: (
    notificationId: string,
    clip: NotificationSpeechClip
  ) => NotificationSpeechHandle | null
  openEmail?: (
    messageId: string,
    threadId: string | null,
    source?: string,
    messageUrl?: string | null
  ) => void
  openUrl: (url: string) => void
  snoozeReminder: (notification: UserNotificationRecord, minutes: number) => void | Promise<void>
  connectIntegration?: (slug: string) => boolean
  broadcastUpdated: () => void
  publishBacklog?: (waiting: NotificationPayload[]) => void
  resizeCard?: (height: number, context: string) => void
  normalizeNotification?: (notification: UserNotificationRecord) => UserNotificationRecord
  isEmailNotificationHandled?: (notification: UserNotificationRecord) => Promise<boolean>
  markTaskSeen?: (sessionId: string) => void
  markHistorySeen?: (receipt: Record<string, unknown>) => void
  openTaskResult?: (notification: UserNotificationRecord) => Promise<boolean>
  openNotificationSource?: (notification: UserNotificationRecord) => Promise<void>
  invokeReminderAction?: (
    notification: UserNotificationRecord,
    actionId: string
  ) => Promise<{
    view?: { blocks: unknown[] }
    responseText?: string
    historyAcknowledgement?: { userId?: string; [key: string]: unknown }
  }>
  presentReminderAction?: (
    notification: UserNotificationRecord,
    result: { view?: { blocks: unknown[] }; responseText?: string }
  ) => boolean
}

function legacyManusTaskId(notification: UserNotificationRecord): string | null {
  if (
    notification.kind !== 'reminder' ||
    notification.itemId !== null ||
    notification.fireId !== null ||
    notification.meta?.sourceApp?.id !== MANUS_INTEGRATION_ID ||
    notification.meta.reminderActions ||
    notification.meta.taskResult
  ) {
    return null
  }
  const url = notification.meta.url
  if (typeof url !== 'string') return null
  return (
    /^https:\/\/manus\.im\/app\/([A-Za-z0-9_-]{6,64})$/.exec(url)?.[1] ??
    /^http:\/\/127\.0\.0\.1:47831\/open\/([A-Za-z0-9_-]{6,64})\?t=[a-fA-F0-9]{32}$/.exec(
      url
    )?.[1] ??
    null
  )
}

function isLegacyManusNotification(notification: UserNotificationRecord): boolean {
  return legacyManusTaskId(notification) !== null
}

function notificationSource(
  n: UserNotificationRecord
): { kind: 'coding' | 'manus' | 'grok'; taskId?: string } | null {
  const source = n.meta?.sourceApp
  const sessionId = n.meta?.taskResult?.sessionId
  if (
    (source?.id === 'codex' || source?.id === 'claude_code') &&
    sessionId?.startsWith('integration-ca-')
  ) {
    return {
      kind: 'coding',
      taskId: sessionId.slice('integration-'.length)
    }
  }
  if (source?.id === 'manus' && sessionId?.startsWith('manus-')) {
    const taskId = sessionId.slice(6)
    if (/^[A-Za-z0-9_-]{6,64}$/.test(taskId)) {
      return { kind: 'manus', taskId }
    }
  }
  if (
    (source?.id === 'com.arav.bot' || source?.id === 'com.arav.grokbot') &&
    n.meta?.reminderActions?.actions.some(
      (a) => a.id === 'view_conversation' || a.id === LEGACY_GROK_BOT_VIEW_ACTION
    )
  ) {
    return { kind: 'grok' }
  }
  return null
}

function notificationActions(n: UserNotificationRecord): NotificationAction[] | undefined {
  const actions = n.meta?.taskResult
    ? [{ id: 'open_task', label: 'View' }]
    : n.meta?.reminderActions?.actions
  if (!actions?.length) return undefined
  const source = notificationSource(n)
  const paired = actions.some((a) => a.id === 'view') && actions.some((a) => a.id === 'open')
  const result: NotificationAction[] = actions.map((action) => {
    if (
      (n.meta?.taskResult && action.id === 'open_task') ||
      (source?.kind === 'grok' &&
        (action.id === 'view_conversation' || action.id === LEGACY_GROK_BOT_VIEW_ACTION)) ||
      (paired && action.id === 'view')
    ) {
      return { ...action, label: 'View', title: 'View in notch' }
    }
    if ((paired || source?.kind === 'grok') && action.id === 'open') {
      return {
        ...action,
        label: 'Open ↗',
        title: `Open in ${n.meta?.sourceApp?.name ?? 'app'}`
      }
    }
    return action
  })
  if (source && !actions.some((a) => a.id === 'open') && n.meta?.sourceApp) {
    result.push({
      id: OPEN_NOTIFICATION_SOURCE_ACTION,
      label: 'Open ↗',
      title: `Open in ${n.meta.sourceApp.name}`
    })
  }
  return result.sort((a, b) => Number(b.label === 'View') - Number(a.label === 'View'))
}

function grokBotNotificationKey(n: UserNotificationRecord): string | null {
  const sourceId = n.meta?.sourceApp?.id
  const actions = n.meta?.reminderActions
  const botId = actions?.data?.botId
  if (
    n.kind !== 'system' ||
    (sourceId !== 'com.arav.bot' && sourceId !== 'com.arav.grokbot') ||
    !actions?.serverId ||
    typeof botId !== 'string' ||
    !botId.trim()
  ) {
    return null
  }
  return JSON.stringify([n.userId, sourceId, actions.serverId, botId])
}

function manusTaskNotificationKey(n: UserNotificationRecord): string | null {
  const sourceId = n.meta?.sourceApp?.id
  const routing = n.meta?.reminderActions
  const taskId = routing?.data?.taskId
  if (
    n.kind !== 'system' ||
    sourceId !== MANUS_INTEGRATION_ID ||
    !routing?.serverId ||
    typeof taskId !== 'string' ||
    !/^[A-Za-z0-9_-]{6,64}$/.test(taskId) ||
    routing.actions.length !== 2 ||
    !routing.actions.some((action) => action.id === 'view') ||
    !routing.actions.some((action) => action.id === 'open')
  ) {
    return null
  }
  return JSON.stringify([n.userId, sourceId, routing.serverId, taskId])
}

/** Build the spoken briefing text and covered notifications for unspoken queued items. */
export function notificationBriefing(
  queued: readonly UserNotificationRecord[]
): NotificationBriefing | null {
  const notifications = queued
    .filter((n) => n.spokenAtMs === null && Boolean(n.spokenText?.trim()))
    .sort((a, b) => Number(b.meta?.urgent === true) - Number(a.meta?.urgent === true))
  if (notifications.length === 0) return null
  if (notifications.length === 1) {
    return { notifications, text: notifications[0].spokenText!.trim() }
  }
  const headlines = notifications.slice(0, 3).map((n) => {
    const text = n.spokenText!.trim().replace(/\s+/g, ' ')
    const short = Array.from(text.split(' ').slice(0, 12).join(' ')).slice(0, 80).join('')
    if (short.length < text.length) {
      return `${short.replace(/[\s,;:.!?]+$/, '')}…`
    }
    return /[.!?。！？]$/.test(short) ? short : `${short}.`
  })
  const remaining = notifications.length - headlines.length
  return {
    notifications,
    text: `You have ${notifications.length} updates. ${headlines.join(' ')}${
      remaining > 0 ? ` And ${remaining} more in your notifications.` : ''
    }`
  }
}

/** Convenience helper returning only the spoken briefing string for unspoken notifications. */
export function briefingSpeechText(queued: readonly UserNotificationRecord[]): string | null {
  return notificationBriefing(queued)?.text ?? null
}

/** Serialize a persisted notification row into the IPC payload expected by the card window. */
export function toNotificationPayload(n: UserNotificationRecord): NotificationPayload {
  const lifted =
    n.kind === 'reminder' && !n.meta?.url
      ? extractReminderLink(n.body)
      : { url: n.meta?.url ?? null, displayBody: n.body }
  const actions = notificationActions(n)
  return {
    id: n.id,
    kind: n.kind,
    title: n.title,
    body: lifted.displayBody,
    createdAtMs: n.createdAtMs,
    readAtMs: n.readAtMs,
    ...(n.meta?.overdueMs !== undefined ? { overdueMs: n.meta.overdueMs } : {}),
    ...(n.meta?.actionOk !== undefined ? { actionOk: n.meta.actionOk } : {}),
    ...(n.meta?.email
      ? {
          email: {
            from: n.meta.email.from,
            subject: n.meta.email.subject,
            snippet: n.meta.email.snippet,
            receivedAtMs: n.meta.email.receivedAtMs,
            gmailMessageId: n.meta.email.gmailMessageId,
            threadId: n.meta.email.threadId,
            ...(n.meta.email.replyThreadTs !== undefined
              ? { replyThreadTs: n.meta.email.replyThreadTs }
              : {}),
            ...(n.meta.email.source !== undefined ? { source: n.meta.email.source } : {}),
            ...(n.meta.email.messageUrl !== undefined
              ? { messageUrl: n.meta.email.messageUrl }
              : {})
          }
        }
      : {}),
    ...(n.meta?.integration
      ? {
          integration: {
            slug: n.meta.integration.slug,
            name: n.meta.integration.name,
            ...(n.meta.integration.logo !== undefined ? { logo: n.meta.integration.logo } : {}),
            ...(n.meta.integration.acceptLabel !== undefined
              ? { acceptLabel: n.meta.integration.acceptLabel }
              : {})
          }
        }
      : {}),
    canSnooze: n.kind === 'reminder' && !isLegacyManusNotification(n),
    ...(n.meta?.sourceApp !== undefined ? { sourceApp: n.meta.sourceApp } : {}),
    ...(actions !== undefined ? { actions } : {}),
    ...(lifted.url ? { url: lifted.url } : {})
  }
}

/** Open a reminder URL externally only when it uses the `http:` or `https:` scheme. */
export function openReminderUrl(
  url: string,
  openExternal: (target: string) => Promise<void> | void = (target) => shell.openExternal(target)
): boolean {
  if (!/^https?:\/\//i.test(url)) {
    console.warn(`[Scheduling] Refusing to open non-web reminder link: ${url}`)
    return false
  }
  void Promise.resolve(openExternal(url)).catch((err) => {
    console.warn('[Scheduling] Failed to open reminder link:', err)
  })
  return true
}

/**
 * Synthesize spoken notification audio using local `SpeechSynthesizer` (Kokoro WAV)
 * while respecting voice settings and degrading cleanly to `null` when unavailable.
 */
export async function prepareNotificationSpeech(
  text: string,
  deps: {
    synthesizer: NotificationSpeechSynthesizerLike | null | undefined
    getSettings: () => NotificationVoiceSettings
  }
): Promise<NotificationSpeechClip | null> {
  if (!text || !text.trim()) return null
  let voiceSettings: NotificationVoiceSettings
  try {
    voiceSettings = deps.getSettings()
  } catch {
    voiceSettings = {}
  }
  if (voiceSettings.agentVoiceEnabled === false) return null
  if (!deps.synthesizer) return null

  const voice = resolveKokoroVoiceId(voiceSettings.agentVoiceId)
  const speed = normalizeAgentVoiceSpeed(voiceSettings.agentVoiceSpeed)

  try {
    const wav = await deps.synthesizer.synthesize(text, { voice, speed })
    if (!wav || wav.byteLength === 0) return null
    return {
      audioBase64: Buffer.from(wav.buffer, wav.byteOffset, wav.byteLength).toString('base64'),
      mimeType: 'audio/wav'
    }
  } catch (err) {
    console.warn('[SchedulingSpeech] Local TTS failed — presenting silently:', err)
    return null
  }
}

interface ActivePresentation<TTimer> {
  notification: UserNotificationRecord
  generation: number
  speech: NotificationSpeechHandle | null
  ackTimer: TTimer | null
  acknowledged: boolean
  briefing: NotificationBriefing | null
  preparedSpeech: NotificationSpeechClip | null
  speechPromise: Promise<NotificationSpeechClip | null> | null
}

interface ContinuingSpeech<TTimer> {
  notificationId: string
  sessionId: string | null
  destination: 'notch' | 'source'
  speech: NotificationSpeechHandle
  timer: TTimer | null
}

/**
 * Coordinates queueing, attention-arbiter gating, settle/recheck timing,
 * spoken-once TTS claims, outcomes, and stack expansion for floating notifications.
 */
export class NotificationPresenter<TTimer = ReturnType<typeof setTimeout>> {
  private readonly deps: NotificationPresenterDeps<TTimer>
  private readonly now: () => number
  private readonly setTimer: (fn: () => void, ms: number) => TTimer
  private readonly clearTimer: (handle: TTimer) => void

  private visibleTaskSessionId: string | null = null
  private readonly taskUpdates = new Map<string, Promise<void>>()

  private userId: string | null = null
  private userGeneration = 0
  private presenting: ActivePresentation<TTimer> | null = null
  private continuingSpeech: ContinuingSpeech<TTimer> | null = null
  private lastShown: { notification: UserNotificationRecord; hiddenAtMs: number | null } | null =
    null
  private waiting: UserNotificationRecord[] = []
  private expanded = false
  private generation = 0
  private supersedeToken = 0
  private quietStack = false
  private queueRevision = 0
  private settleTimer: TTimer | null = null
  private recheckTimer: TTimer | null = null
  private emailRecheckTimer: TTimer | null = null
  private unsubscribes: Array<() => void> = []
  private loggedBlockedId: string | null = null
  private readonly reminderActionsInFlight = new Set<string>()
  private readonly outcomesInFlight = new Set<string>()
  private readonly completedReminderActions = new Map<
    string,
    Map<
      string,
      {
        result: {
          view?: { blocks: unknown[] }
          responseText?: string
          historyAcknowledgement?: { userId?: string; [key: string]: unknown }
        }
        presented: boolean
      }
    >
  >()

  constructor(deps: NotificationPresenterDeps<TTimer>) {
    this.deps = deps
    this.now = deps.now ?? (() => Date.now())
    this.setTimer = deps.setTimer ?? ((fn, ms) => setTimeout(fn, ms) as unknown as TTimer)
    this.clearTimer =
      deps.clearTimer ?? ((handle) => clearTimeout(handle as unknown as ReturnType<typeof setTimeout>))

    this.unsubscribes.push(
      deps.arbiter.onBecameSafe(() => {
        if (this.continuingSpeech?.destination === 'notch') {
          this.stopContinuingSpeech()
        }
        this.schedulePresentSoon()
      }),
      deps.arbiter.onBecameBusy(() => this.hidePresentation('user became busy')),
      deps.arbiter.onSignalChanged((_signal, active) => {
        if (active) this.stopContinuingSpeech()
      })
    )
  }

  private updateTaskNotification(sessionId: string, update: () => Promise<void>): Promise<void> {
    const previous = this.taskUpdates.get(sessionId) ?? Promise.resolve()
    const next = previous.catch(() => undefined).then(update)
    this.taskUpdates.set(sessionId, next)
    void next
      .finally(() => {
        if (this.taskUpdates.get(sessionId) === next) {
          this.taskUpdates.delete(sessionId)
        }
      })
      .catch(() => undefined)
    return next
  }

  setVisibleTaskSession(sessionId: string | null): void {
    if (
      this.continuingSpeech &&
      this.continuingSpeech.sessionId !== sessionId &&
      (sessionId !== null || this.continuingSpeech.destination === 'notch')
    ) {
      this.stopContinuingSpeech()
    }
    if (this.visibleTaskSessionId === sessionId) return
    this.visibleTaskSessionId = sessionId
    if (sessionId) {
      void this.dismissTaskNotification(sessionId).catch((error) =>
        console.warn('[NotificationPresenter] Could not clear an opened task notification', error)
      )
    }
  }

  private async clearTaskNotifications(
    sessionId: string,
    userId: string,
    exceptFireId?: string | null,
    exceptId?: string
  ): Promise<void> {
    const queued = await this.deps.store.listPendingNotifications(userId)
    for (const notification of queued) {
      if (notification.meta?.taskResult?.sessionId !== sessionId) continue
      if (notification.id === exceptId) continue
      if (exceptFireId && notification.fireId === exceptFireId) continue
      await this.deps.store.markNotificationRead(notification.id, userId, this.now())
      if (this.presenting?.notification.id === notification.id) {
        this.yieldPresentation('task opened or superseded')
      }
      if (this.lastShown?.notification.id === notification.id) {
        this.lastShown = null
      }
    }
    if (this.userId === userId) {
      await this.refreshBacklog()
      this.deps.broadcastUpdated()
      this.schedulePresentSoon()
    }
  }

  dismissTaskNotification(sessionId: string): Promise<void> {
    const userId = this.userId
    if (!userId) return Promise.resolve()
    return this.updateTaskNotification(sessionId, () =>
      this.clearTaskNotifications(sessionId, userId)
    )
  }

  enqueueTaskNotification(
    input: NewNotificationInput,
    isChatVisible?: () => boolean
  ): Promise<void> {
    const task = input.meta?.taskResult
    if (!task) return Promise.reject(new Error('Missing task result'))
    return this.updateTaskNotification(task.sessionId, async () => {
      if (this.userId !== input.userId) {
        throw new Error('The signed-in user changed.')
      }
      if (this.visibleTaskSessionId === task.sessionId || isChatVisible?.()) {
        await this.clearTaskNotifications(task.sessionId, input.userId)
        if (this.userId !== input.userId) {
          throw new Error('The signed-in user changed.')
        }
        if (this.visibleTaskSessionId === task.sessionId || isChatVisible?.()) {
          this.deps.markTaskSeen?.(task.sessionId)
          return
        }
      }
      const notification = await this.enqueue(input)
      await this.clearTaskNotifications(
        task.sessionId,
        input.userId,
        input.fireId,
        notification.id
      )
      if (this.visibleTaskSessionId === task.sessionId || isChatVisible?.()) {
        await this.clearTaskNotifications(task.sessionId, input.userId)
      }
    })
  }

  setUser(userId: string | null): void {
    if (this.userId !== userId) {
      this.userGeneration++
      this.clearEmailRecheck()
      this.visibleTaskSessionId = null
      this.yieldPresentation('user changed')
      this.generation++
      this.quietStack = false
      this.waiting = []
      this.lastShown = null
    }
    this.userId = userId
    if (!userId) {
      this.yieldPresentation('logout')
      this.lastShown = null
    } else {
      this.schedulePresentSoon()
    }
  }

  dispose(): void {
    for (const unsub of this.unsubscribes) unsub()
    this.unsubscribes = []
    this.yieldPresentation('dispose')
    this.userId = null
    this.userGeneration++
    this.clearEmailRecheck()
    this.generation++
    this.lastShown = null
    if (this.settleTimer !== null) {
      this.clearTimer(this.settleTimer)
      this.settleTimer = null
    }
    if (this.recheckTimer !== null) {
      this.clearTimer(this.recheckTimer)
      this.recheckTimer = null
    }
  }

  async enqueue(input: NewNotificationInput): Promise<UserNotificationRecord> {
    const saved = await this.deps.store.enqueueNotification(input, this.now())
    const notification = this.deps.normalizeNotification?.(saved) ?? saved
    this.queueRevision++
    this.deps.broadcastUpdated()
    const queued = await this.refreshBacklog(false)
    const active = this.presenting
    if (active && queued && !queued.some((n) => n.id === active.notification.id)) {
      await this.advancePresentation(active)
      return notification
    }
    if (
      active &&
      queued?.[0]?.id === notification.id &&
      notification.id !== active.notification.id &&
      (!this.quietStack || notification.meta?.urgent === true)
    ) {
      await this.supersedePresentation(notification, queued)
      return notification
    }
    if (queued) this.publishWaiting(queued)
    this.schedulePresentSoon()
    return notification
  }

  async readQueue(userId: string): Promise<UserNotificationRecord[]> {
    const userGeneration = this.userGeneration
    let queued = await this.deps.store.listPendingNotifications(userId)
    const emails = queued.filter((n) => this.canCheckEmail(n))
    const handled = await this.checkHandledEmails(emails, userId, userGeneration)
    if (emails.length) {
      queued = await this.deps.store.listPendingNotifications(userId)
    }
    if (this.userId !== userId || this.userGeneration !== userGeneration) return []
    queued = queued.map(
      (notification) => this.deps.normalizeNotification?.(notification) ?? notification
    )
    const seen = new Set<string>()
    const latest: UserNotificationRecord[] = []
    const superseded: UserNotificationRecord[] = []
    for (const notification of queued) {
      const key = grokBotNotificationKey(notification) ?? manusTaskNotificationKey(notification)
      if (handled.has(notification.id) || (key && seen.has(key))) {
        superseded.push(notification)
      } else {
        if (key) seen.add(key)
        latest.push(notification)
      }
    }
    for (const notification of superseded) {
      await this.deps.store.markNotificationRead(notification.id, userId, this.now())
      if (this.userId !== userId || this.userGeneration !== userGeneration) return []
      if (this.lastShown?.notification.id === notification.id) {
        this.lastShown = null
      }
    }
    if (superseded.some((notification) => handled.has(notification.id))) {
      if (
        this.presenting &&
        (handled.has(this.presenting.notification.id) ||
          this.presenting.briefing?.notifications.some((n) => handled.has(n.id)))
      ) {
        this.silenceStack()
      } else {
        this.queueRevision++
      }
      this.schedulePresentSoon()
    }
    if (superseded.length) this.deps.broadcastUpdated()
    this.armEmailRecheck(latest)
    return latest
  }

  private async checkHandledEmails(
    emails: readonly UserNotificationRecord[],
    userId: string,
    userGeneration: number
  ): Promise<Set<string>> {
    const handled = new Set<string>()
    if (!emails.length || !this.deps.isEmailNotificationHandled) return handled
    let stopped = false
    let cursor = 0
    let timer: TTimer | null = null
    const isCurrent = () =>
      !stopped && this.userId === userId && this.userGeneration === userGeneration
    const workers = Array.from({ length: Math.min(4, emails.length) }, async () => {
      while (isCurrent() && cursor < emails.length) {
        const notification = emails[cursor++]
        try {
          const resolved = await this.deps.isEmailNotificationHandled!(notification)
          if (resolved && isCurrent()) handled.add(notification.id)
        } catch (error) {
          console.warn('[NotificationPresenter] Email status check failed:', error)
        }
      }
    })
    try {
      await Promise.race([
        Promise.all(workers),
        new Promise<void>((resolve) => {
          timer = this.setTimer(resolve, EMAIL_CHECK_BUDGET_MS)
        })
      ])
    } finally {
      stopped = true
      if (timer !== null) this.clearTimer(timer)
    }
    return handled
  }

  private canCheckEmail(notification: UserNotificationRecord): boolean {
    const email = notification.meta?.email
    return Boolean(
      this.deps.isEmailNotificationHandled &&
        (notification.kind === 'monitor_email' || notification.kind === 'reply_message') &&
        email?.gmailMessageId &&
        email.threadId &&
        (!email.source || email.source === 'gmail')
    )
  }

  private clearEmailRecheck(): void {
    if (this.emailRecheckTimer === null) return
    this.clearTimer(this.emailRecheckTimer)
    this.emailRecheckTimer = null
  }

  private armEmailRecheck(queued: readonly UserNotificationRecord[]): void {
    if (!this.userId || !queued.some((n) => this.canCheckEmail(n))) {
      this.clearEmailRecheck()
      return
    }
    if (this.emailRecheckTimer !== null) return
    this.emailRecheckTimer = this.setTimer(() => {
      this.emailRecheckTimer = null
      void this.refreshEmailNotifications()
    }, EMAIL_RECHECK_MS)
  }

  private async refreshEmailNotifications(): Promise<void> {
    const userId = this.userId
    const userGeneration = this.userGeneration
    if (!userId) return
    try {
      const queued = await this.readQueue(userId)
      if (this.userId !== userId || this.userGeneration !== userGeneration) return
      const active = this.presenting
      if (active && !queued.some((n) => n.id === active.notification.id)) {
        await this.advancePresentation(active)
      } else {
        this.publishWaiting(queued)
        if (!active) this.schedulePresentSoon()
      }
    } catch (error) {
      console.warn('[NotificationPresenter] Could not refresh email notifications:', error)
      if (this.userId === userId && this.userGeneration === userGeneration) {
        this.armEmailRecheck([
          ...(this.presenting ? [this.presenting.notification] : []),
          ...this.waiting
        ])
      }
    }
  }

  async refreshBacklog(publish = true): Promise<UserNotificationRecord[] | null> {
    if (!this.userId) return null
    const userId = this.userId
    const userGeneration = this.userGeneration
    try {
      const queued = await this.readQueue(userId)
      if (this.userId !== userId || this.userGeneration !== userGeneration) return null
      if (publish) this.publishWaiting(queued)
      return queued
    } catch (err) {
      console.warn('[NotificationPresenter] Failed to read the queue:', err)
      return null
    }
  }

  private publishWaiting(queuedIncludingPresented: readonly UserNotificationRecord[]): void {
    if (queuedIncludingPresented.length === 0) this.quietStack = false
    const active = this.presenting
    const frontId = active?.notification.id
    this.waiting = queuedIncludingPresented.filter((n) => n.id !== frontId)
    if (active) {
      const normalized = this.deps.normalizeNotification?.(active.notification) ?? active.notification
      if (normalized !== active.notification) {
        active.notification = normalized
        if (this.lastShown?.notification.id === normalized.id) {
          this.lastShown.notification = normalized
        }
        const shown = this.deps.showCard({
          notification: toNotificationPayload(normalized),
          waiting: this.waiting.map(toNotificationPayload),
          transition: 'advance',
          expanded: this.expanded
        })
        if (!shown) {
          this.yieldPresentation('restored app actions could not update card')
          this.armBlockedRecheck()
        }
      }
    }
    this.deps.publishBacklog?.(this.waiting.map(toNotificationPayload))
    if (this.expanded) this.applyExpandedGeometry()
  }

  setExpanded(expanded: boolean): void {
    if (this.expanded === expanded) return
    this.expanded = expanded
    this.applyExpandedGeometry()
  }

  handleExpand(expanded: boolean): void {
    this.setExpanded(expanded)
  }

  private applyExpandedGeometry(): void {
    const front = this.presenting?.notification
    if (!front || !this.deps.resizeCard) return
    const frontPayload = toNotificationPayload(front)
    if (!this.expanded || this.waiting.length === 0) {
      this.expanded = false
      this.deps.resizeCard(notificationWindowHeight(frontPayload), 'collapsed')
      return
    }
    const { cards, hidden } = expandedLayout(
      frontPayload,
      this.waiting.map(toNotificationPayload)
    )
    this.deps.resizeCard(
      expandedWindowHeight(cards, hidden),
      `expanded ${cards.length}${hidden > 0 ? ` +${hidden} more` : ''}`
    )
  }

  handleOutcome(
    notificationId: string,
    outcome: NotificationResultOutcome,
    clickedUrl?: string
  ): Promise<void> {
    return this.handleCardResult(notificationId, outcome, clickedUrl)
  }

  async handleCardResult(
    notificationId: string,
    outcome: NotificationResultOutcome,
    clickedUrl?: string
  ): Promise<void> {
    if (
      this.reminderActionsInFlight.has(notificationId) ||
      this.outcomesInFlight.has(notificationId)
    ) {
      return
    }
    this.outcomesInFlight.add(notificationId)
    try {
      const active = this.presenting
      if (
        active?.notification.id === notificationId ||
        this.waiting.some((n) => n.id === notificationId)
      ) {
        this.silenceStack()
      }
      if (!active || active.notification.id !== notificationId) {
        const queued = this.waiting.find((n) => n.id === notificationId)
        if (!queued) return
        if (!(await this.applyOutcome(queued, outcome, clickedUrl))) return
        await this.refreshBacklog()
        this.deps.broadcastUpdated()
        return
      }
      active.speech?.stop()
      active.speech = null
      if (!(await this.applyOutcome(active.notification, outcome, clickedUrl))) {
        return
      }
      if (this.presenting === active) {
        await this.advancePresentation(active)
      }
      this.deps.broadcastUpdated()
    } finally {
      this.outcomesInFlight.delete(notificationId)
    }
  }

  async handleReminderAction(
    notificationId: string,
    actionId: string
  ): Promise<{ ok: boolean; error?: string }> {
    const active = this.presenting
    const candidate =
      active?.notification.id === notificationId
        ? active.notification
        : this.waiting.find((n) => n.id === notificationId)
    const notification = candidate
      ? this.deps.normalizeNotification?.(candidate) ?? candidate
      : undefined
    if (
      !notification ||
      !this.userId ||
      notification.userId !== this.userId ||
      (!(notification.meta?.taskResult && actionId === 'open_task') &&
        !(actionId === OPEN_NOTIFICATION_SOURCE_ACTION && notificationSource(notification)) &&
        !notification.meta?.reminderActions?.actions.some((action) => action.id === actionId))
    ) {
      return { ok: false, error: 'This reminder action is no longer available.' }
    }
    if (this.reminderActionsInFlight.has(notificationId)) {
      return { ok: false, error: 'An action is already running.' }
    }
    const opensSource =
      actionId === OPEN_NOTIFICATION_SOURCE_ACTION && Boolean(notificationSource(notification))
    const keepTaskSpeech =
      (opensSource || (actionId === 'open_task' && Boolean(notification.meta?.taskResult))) &&
      active?.notification.id === notificationId &&
      Boolean(active.speech) &&
      this.deps.arbiter.isSafeToPresent()
    this.silenceStack(keepTaskSpeech)
    this.reminderActionsInFlight.add(notificationId)
    try {
      if (opensSource) {
        if (!this.deps.openNotificationSource) {
          throw new Error('This app is unavailable. Try opening it again.')
        }
        await this.deps.openNotificationSource(notification)
        if (this.userId !== notification.userId) {
          return { ok: false, error: 'The signed-in user changed.' }
        }
      } else if (notification.meta?.taskResult) {
        if (!this.deps.arbiter.isSafeToPresent()) {
          throw new Error('The notch is in use. Open this result again when you are ready.')
        }
        const preserveSpeechFor = keepTaskSpeech && active ? this.retainSpeech(active, 'notch') : undefined
        this.hidePresentation('task notification opened a result', preserveSpeechFor)
        if (!(await this.deps.openTaskResult?.(notification))) {
          throw new Error('The notch is unavailable. Try opening this result again.')
        }
        if (this.userId !== notification.userId) {
          return { ok: false, error: 'The signed-in user changed.' }
        }
      } else {
        if (!this.completedReminderActions.has(notificationId)) {
          this.completedReminderActions.set(notificationId, new Map())
        }
        const completedActions = this.completedReminderActions.get(notificationId)!
        if (!completedActions.has(actionId)) {
          if (!this.deps.invokeReminderAction) {
            throw new Error('Reconnect the app to use this action.')
          }
          const result = await this.deps.invokeReminderAction(notification, actionId)
          completedActions.set(actionId, { result, presented: false })
        }
        if (this.userId !== notification.userId) {
          return { ok: false, error: 'The signed-in user changed.' }
        }
        const completed = completedActions.get(actionId)!
        if (completed.result?.view && !completed.presented) {
          if (!this.deps.arbiter.isSafeToPresent()) {
            throw new Error('The notch is in use. Open this reminder again when you are ready.')
          }
          this.yieldPresentation('reminder action opened a notch card')
          if (!this.deps.presentReminderAction?.(notification, completed.result)) {
            throw new Error('The notch is unavailable. Try opening this reminder again.')
          }
          if (this.userId !== notification.userId) {
            return { ok: false, error: 'The signed-in user changed.' }
          }
          completed.presented = true
          const receipt = completed.result.historyAcknowledgement
          if (receipt?.userId === notification.userId) {
            this.deps.markHistorySeen?.(receipt)
          }
        }
      }
      await this.deps.store.markNotificationRead(notification.id, notification.userId, this.now())
      if (opensSource && this.presenting === active && active?.speech && keepTaskSpeech) {
        const preserveSpeechFor = this.retainSpeech(active, 'source')
        this.hidePresentation('task notification opened its app', preserveSpeechFor)
      }
      if (this.presenting?.notification.id === notificationId) {
        await this.advancePresentation(this.presenting)
      }
      if (this.lastShown?.notification.id === notificationId) {
        this.lastShown = null
      }
      await this.refreshBacklog()
      this.deps.broadcastUpdated()
      this.completedReminderActions.delete(notificationId)
      return { ok: true }
    } catch (error) {
      if (keepTaskSpeech) {
        if (this.continuingSpeech?.notificationId === notificationId) {
          this.stopContinuingSpeech()
        }
        if (this.presenting === active && active?.speech) {
          active.speech.stop()
          active.speech = null
        }
      }
      console.warn('[NotificationPresenter] Reminder action failed:', error)
      return {
        ok: false,
        error:
          error instanceof Error
            ? error.message.slice(0, 500)
            : 'The action failed. Reconnect the app and try again.'
      }
    } finally {
      this.reminderActionsInFlight.delete(notificationId)
    }
  }

  async handleViewInNotch(notificationId: string): Promise<NotificationPayload | null> {
    const active = this.presenting
    const notification =
      active?.notification.id === notificationId
        ? active.notification
        : this.waiting.find((candidate) => candidate.id === notificationId)
    if (
      !notification?.meta?.email ||
      (notification.kind !== 'monitor_email' && notification.kind !== 'reply_message')
    ) {
      return null
    }
    const payload = toNotificationPayload(notification)
    this.silenceStack()
    if (active?.notification.id === notificationId) {
      active.speech?.stop()
      active.speech = null
      if (!(await this.applyOutcome(notification, 'done'))) return null
      this.finishPresentation()
    } else {
      if (!(await this.applyOutcome(notification, 'done'))) return null
      await this.refreshBacklog()
      this.yieldPresentation('message moved to Agent notch')
    }
    this.deps.broadcastUpdated()
    return payload
  }

  private async applyOutcome(
    n: UserNotificationRecord,
    outcome: NotificationResultOutcome,
    clickedUrl?: string
  ): Promise<boolean> {
    try {
      const integrationSlug =
        outcome === 'done' && n.kind === 'integration_suggestion'
          ? n.meta?.integration?.slug?.trim() || null
          : null
      if (outcome === 'done' && n.kind === 'integration_suggestion' && !integrationSlug) {
        return false
      }
      if (outcome === 'snooze') {
        if (n.kind !== 'reminder' || isLegacyManusNotification(n)) return false
        await this.deps.snoozeReminder(n, REMINDER_SNOOZE_MINUTES)
      }
      if (integrationSlug && !this.deps.connectIntegration?.(integrationSlug)) {
        return false
      }
      await this.deps.store.markNotificationRead(n.id, n.userId, this.now())
      if (outcome === 'opened' && n.meta?.email) {
        this.deps.openEmail?.(
          n.meta.email.gmailMessageId,
          n.meta.email.threadId,
          n.meta.email.source,
          n.meta.email.messageUrl
        )
      } else if (outcome === 'opened') {
        const target =
          clickedUrl && (n.body.includes(clickedUrl) || n.meta?.url === clickedUrl)
            ? clickedUrl
            : n.meta?.url ?? firstUrlInText(n.body)
        if (target) this.deps.openUrl(target)
      }
      return true
    } catch (err) {
      console.error('[NotificationPresenter] Failed to record outcome:', err)
      return false
    }
  }

  yieldPresentation(reason: string): void {
    this.stopContinuingSpeech()
    this.hidePresentation(reason)
  }

  private stopContinuingSpeech(): void {
    const continued = this.continuingSpeech
    this.continuingSpeech = null
    if (!continued) return
    if (continued.timer !== null) {
      this.clearTimer(continued.timer)
    }
    continued.speech.stop()
    this.schedulePresentSoon()
  }

  private retainSpeech(
    active: ActivePresentation<TTimer>,
    destination: 'notch' | 'source'
  ): string | undefined {
    if (!active.speech || this.presenting !== active) return undefined
    const notificationId = active.notification.id
    const continued: ContinuingSpeech<TTimer> = {
      notificationId,
      sessionId: active.notification.meta?.taskResult?.sessionId ?? null,
      destination,
      speech: active.speech,
      timer: null
    }
    this.continuingSpeech = continued
    active.speech = null
    continued.timer = this.setTimer(() => {
      if (this.continuingSpeech === continued) this.stopContinuingSpeech()
    }, CONTINUING_SPEECH_LIMIT_MS)
    return notificationId
  }

  handleSpeechFinished(notificationId: string): void {
    if (this.presenting?.notification.id === notificationId) {
      this.presenting.speech = null
    }
    const continued = this.continuingSpeech
    if (continued?.notificationId !== notificationId) return
    this.continuingSpeech = null
    if (continued.timer !== null) {
      this.clearTimer(continued.timer)
    }
    this.schedulePresentSoon()
  }

  private hidePresentation(reason: string, preserveSpeechFor?: string): void {
    const active = this.presenting
    if (!active) return
    this.lastShown = {
      notification: active.notification,
      hiddenAtMs: this.now()
    }
    this.presenting = null
    this.expanded = false
    this.generation++
    if (active.ackTimer !== null) this.clearTimer(active.ackTimer)
    active.speech?.stop()
    this.deps.hideCard(preserveSpeechFor ? { preserveSpeechFor } : undefined)
    console.info(
      `[NotificationPresenter] Yielded presentation of ${active.notification.id} (${reason})`
    )
    this.schedulePresentSoon()
  }

  private finishPresentation(): void {
    const active = this.presenting
    if (!active) return
    this.presenting = null
    if (this.waiting.length === 0) this.quietStack = false
    this.lastShown = null
    this.expanded = false
    this.generation++
    if (active.ackTimer !== null) this.clearTimer(active.ackTimer)
    active.speech?.stop()
    this.deps.hideCard()
    this.schedulePresentSoon()
  }

  private async advancePresentation(active: ActivePresentation<TTimer>): Promise<void> {
    let queued: UserNotificationRecord[]
    try {
      queued = await this.readQueue(active.notification.userId)
    } catch (err) {
      console.warn('[NotificationPresenter] Failed to advance the stack:', err)
      if (this.presenting === active) this.finishPresentation()
      return
    }
    if (this.presenting !== active) return
    this.deps.arbiter.evaluate()
    if (this.presenting !== active) return
    if (!this.deps.arbiter.isSafeToPresent() || queued.length === 0) {
      this.publishWaiting(queued)
      this.finishPresentation()
      return
    }
    if (!this.showPresentation(queued[0], queued, null, null, null, active, true)) {
      this.finishPresentation()
      this.armBlockedRecheck()
    }
  }

  getAgentVisibleNotification(): {
    notification: UserNotificationRecord
    visibleNow: boolean
  } | null {
    if (this.presenting) {
      return { notification: this.presenting.notification, visibleNow: true }
    }
    const last = this.lastShown
    if (
      last &&
      last.notification.readAtMs === null &&
      last.hiddenAtMs !== null &&
      this.now() - last.hiddenAtMs <= AGENT_CONTEXT_RECENCY_MS
    ) {
      return { notification: last.notification, visibleNow: false }
    }
    return null
  }

  noteAgentResolved(notificationId: string): void {
    if (
      this.presenting?.notification.id === notificationId ||
      this.lastShown?.notification.id === notificationId ||
      this.waiting.some((n) => n.id === notificationId)
    ) {
      this.silenceStack()
    }
    if (this.lastShown?.notification.id === notificationId) {
      this.lastShown = null
    }
    if (this.presenting?.notification.id === notificationId) {
      void this.advancePresentation(this.presenting)
    }
    this.deps.broadcastUpdated()
  }

  /** Clear active/recent presentation state after all notifications were marked read externally. */
  noteAllRead(): void {
    this.silenceStack()
    this.lastShown = null
    this.waiting = []
    if (this.presenting) {
      this.finishPresentation()
    }
    this.deps.publishBacklog?.([])
    this.deps.broadcastUpdated()
  }

  private silenceStack(preserveCurrentSpeech = false): void {
    this.stopContinuingSpeech()
    this.quietStack = true
    this.queueRevision++
    if (this.presenting) {
      this.presenting.briefing = null
      if (!preserveCurrentSpeech) {
        this.presenting.speech?.stop()
        this.presenting.speech = null
      }
    }
  }

  private briefingFor(queued: readonly UserNotificationRecord[]): NotificationBriefing | null {
    return notificationBriefing(
      this.quietStack ? queued.filter((n) => n.meta?.urgent === true) : queued
    )
  }

  private schedulePresentSoon(): void {
    if (this.settleTimer !== null) return
    this.settleTimer = this.setTimer(() => {
      this.settleTimer = null
      void this.tryPresentNext()
    }, PRESENT_SETTLE_MS)
  }

  private armBlockedRecheck(): void {
    if (this.recheckTimer !== null) return
    this.recheckTimer = this.setTimer(() => {
      this.recheckTimer = null
      void this.tryPresentNext()
    }, BLOCKED_RECHECK_MS)
  }

  private holdForSpeech(
    promise: Promise<NotificationSpeechClip | null>
  ): Promise<NotificationSpeechClip | null> {
    return new Promise((resolve) => {
      let settled = false
      const timer = this.setTimer(() => {
        if (!settled) {
          settled = true
          resolve(null)
        }
      }, SPEECH_PREPARE_HOLD_MS)
      void promise.then((clip) => {
        if (!settled) {
          settled = true
          this.clearTimer(timer)
          resolve(clip)
        }
      })
    })
  }

  private armSurfaceAckTimer(notificationId: string, generation: number): TTimer {
    return this.setTimer(() => {
      const active = this.presenting
      if (
        !active ||
        active.notification.id !== notificationId ||
        active.generation !== generation ||
        active.acknowledged
      ) {
        return
      }
      console.warn(
        '[NotificationPresenter] Card renderer did not acknowledge presentation; re-queueing'
      )
      this.yieldPresentation('renderer did not acknowledge card')
    }, SURFACE_ACK_MS)
  }

  private async supersedePresentation(
    next: UserNotificationRecord,
    queued: readonly UserNotificationRecord[]
  ): Promise<void> {
    const token = ++this.supersedeToken
    const revision = this.queueRevision
    const replaced = this.presenting
    if (!replaced || replaced.notification.id === next.id) return
    this.deps.arbiter.evaluate()
    if (!this.deps.arbiter.isSafeToPresent()) {
      this.yieldPresentation('user became busy before newer notification')
      return
    }
    let preparedSpeech: NotificationSpeechClip | null = null
    let speechPromise: Promise<NotificationSpeechClip | null> | null = null
    const briefing = this.briefingFor(queued)
    if (this.deps.prepareSpeech && briefing) {
      speechPromise = this.deps.prepareSpeech(briefing.text).catch(() => null)
      preparedSpeech = await this.holdForSpeech(speechPromise)
    }
    if (
      token !== this.supersedeToken ||
      this.presenting !== replaced ||
      revision !== this.queueRevision
    ) {
      return
    }
    if (this.quietStack && next.meta?.urgent !== true) {
      this.publishWaiting(queued)
      return
    }
    this.deps.arbiter.evaluate()
    if (!this.deps.arbiter.isSafeToPresent()) {
      this.yieldPresentation('user became busy before notification swap')
      return
    }
    if (
      !this.showPresentation(
        next,
        queued,
        briefing,
        preparedSpeech,
        speechPromise,
        replaced
      )
    ) {
      this.yieldPresentation('newer notification could not replace card')
      this.armBlockedRecheck()
    }
  }

  private showPresentation(
    next: UserNotificationRecord,
    queued: readonly UserNotificationRecord[],
    briefing: NotificationBriefing | null,
    preparedSpeech: NotificationSpeechClip | null,
    speechPromise: Promise<NotificationSpeechClip | null> | null,
    replaced: ActivePresentation<TTimer> | null = null,
    advance = false
  ): boolean {
    const generation = this.generation + 1
    const notification: UserNotificationRecord = {
      ...next,
      presentAttempts: next.presentAttempts + 1
    }
    const waiting = queued.filter((n) => n.id !== notification.id)
    const expanded = advance && this.expanded && waiting.length > 0
    this.stopContinuingSpeech()
    const shown = this.deps.showCard({
      notification: toNotificationPayload(notification),
      waiting: waiting.map(toNotificationPayload),
      ...(advance ? { transition: 'advance' as const, expanded } : {})
    })
    if (!shown) return false
    if (!briefing && queued.some((n) => n.spokenAtMs !== null)) {
      this.quietStack = true
    }
    if (replaced) {
      if (replaced.ackTimer !== null) this.clearTimer(replaced.ackTimer)
      replaced.speech?.stop()
    }
    this.generation = generation
    const ackTimer = this.armSurfaceAckTimer(notification.id, generation)
    this.presenting = {
      notification,
      generation,
      speech: null,
      ackTimer,
      acknowledged: false,
      briefing,
      preparedSpeech,
      speechPromise
    }
    this.lastShown = { notification, hiddenAtMs: null }
    this.expanded = expanded
    this.publishWaiting(queued)
    try {
      const attemptUpdate = this.deps.store.incrementPresentAttempts(notification.id)
      if (
        attemptUpdate &&
        typeof (attemptUpdate as unknown as PromiseLike<number>).then === 'function'
      ) {
        void Promise.resolve(attemptUpdate).catch((err) => {
          console.warn('[NotificationPresenter] Failed to persist presentation attempt:', err)
        })
      }
    } catch (err) {
      console.warn('[NotificationPresenter] Failed to persist presentation attempt:', err)
    }
    console.info(
      `[NotificationPresenter] Presenting ${notification.kind} ${notification.id} (attempt ${notification.presentAttempts})`
    )
    return true
  }

  async handleCardShown(notificationId: string): Promise<void> {
    const active = this.presenting
    if (!active || active.notification.id !== notificationId || active.acknowledged) {
      return
    }
    active.acknowledged = true
    if (active.ackTimer !== null) {
      this.clearTimer(active.ackTimer)
      active.ackTimer = null
    }
    this.deps.arbiter.evaluate()
    if (!this.deps.arbiter.isSafeToPresent()) {
      this.yieldPresentation('user became busy before card acknowledgement')
      return
    }
    const generation = active.generation
    const briefing = active.briefing
    if (!briefing) return
    this.quietStack = true
    let claimedIds: string[]
    try {
      claimedIds = await this.deps.store.claimNotificationBriefing(
        briefing.notifications.map((n) => n.id),
        active.notification.userId,
        this.now()
      )
    } catch (err) {
      console.error('[NotificationPresenter] Failed to persist speech claim:', err)
      return
    }
    const isCurrent = () =>
      this.presenting === active && this.generation === generation && active.briefing === briefing
    if (claimedIds.length === 0 || !isCurrent()) {
      return
    }
    const claimed = new Set(claimedIds)
    const spokenBriefing = notificationBriefing(
      briefing.notifications
        .filter((n) => claimed.has(n.id))
        .map((n) => ({ ...n, spokenAtMs: null }))
    )
    if (!spokenBriefing) return
    for (const n of [active.notification, ...this.waiting]) {
      if (claimed.has(n.id)) n.spokenAtMs = this.now()
    }
    if (spokenBriefing.text !== briefing.text) {
      active.preparedSpeech = null
      active.speechPromise = this.deps.prepareSpeech
        ? this.deps.prepareSpeech(spokenBriefing.text).catch(() => null)
        : null
    }
    if (active.speechPromise) {
      const clip = active.preparedSpeech ?? (await active.speechPromise)
      if (!isCurrent()) return
      if (clip && this.deps.playPreparedSpeech) {
        const speech = this.deps.playPreparedSpeech(active.notification.id, clip)
        if (speech) active.speech = speech
      }
      return
    }
    if (!this.deps.speak) return
    const speech = await this.deps.speak(active.notification.id, spokenBriefing.text)
    if (!speech) return
    if (!isCurrent()) {
      speech.stop()
      return
    }
    active.speech = speech
  }

  handleSurfaceReady(): void {
    this.stopContinuingSpeech()
    const active = this.presenting
    if (!active) {
      this.schedulePresentSoon()
      return
    }
    active.speech?.stop()
    active.speech = null
    if (active.acknowledged) active.briefing = null
    active.generation = ++this.generation
    active.acknowledged = false
    if (active.ackTimer !== null) this.clearTimer(active.ackTimer)
    active.notification = this.deps.normalizeNotification?.(active.notification) ?? active.notification
    this.waiting = this.waiting.map(
      (notification) => this.deps.normalizeNotification?.(notification) ?? notification
    )
    if (this.lastShown?.notification.id === active.notification.id) {
      this.lastShown.notification = active.notification
    }
    const shown = this.deps.showCard({
      notification: toNotificationPayload(active.notification),
      waiting: this.waiting.map(toNotificationPayload)
    })
    if (!shown) {
      this.yieldPresentation('renderer reported ready but card could not show')
      return
    }
    active.ackTimer = this.armSurfaceAckTimer(active.notification.id, active.generation)
  }

  handleSurfaceUnavailable(): void {
    this.stopContinuingSpeech()
    if (this.presenting) {
      this.yieldPresentation('notification renderer unavailable')
    }
  }

  async tryPresentNext(): Promise<void> {
    if (!this.userId || this.presenting) return
    const userId = this.userId
    const generation = this.generation
    const revision = this.queueRevision
    let queued: UserNotificationRecord[]
    try {
      queued = await this.readQueue(userId)
    } catch (err) {
      console.error('[NotificationPresenter] Failed to read queue:', err)
      return
    }
    if (this.presenting || this.userId !== userId || this.generation !== generation) return
    const next = queued[0] ?? null
    if (!next) {
      this.publishWaiting([])
      return
    }
    if (this.continuingSpeech && next.meta?.urgent !== true) {
      this.publishWaiting(queued)
      return
    }
    this.deps.arbiter.evaluate()
    if (!this.deps.arbiter.isSafeToPresent()) {
      if (this.loggedBlockedId !== next.id) {
        this.loggedBlockedId = next.id
        console.info(
          `[NotificationPresenter] Deferring ${next.kind} ${next.id} (${this.deps.arbiter.describeBusy() ?? 'busy'})`
        )
      }
      this.armBlockedRecheck()
      return
    }
    this.loggedBlockedId = null
    let preparedSpeech: NotificationSpeechClip | null = null
    let speechPromise: Promise<NotificationSpeechClip | null> | null = null
    const briefing = this.briefingFor(queued)
    if (this.deps.prepareSpeech && briefing) {
      speechPromise = this.deps.prepareSpeech(briefing.text).catch(() => null)
      preparedSpeech = await this.holdForSpeech(speechPromise)
      if (this.presenting || this.userId !== userId || this.generation !== generation) return
      this.deps.arbiter.evaluate()
      if (!this.deps.arbiter.isSafeToPresent()) {
        this.armBlockedRecheck()
        return
      }
    }
    if (revision !== this.queueRevision) {
      this.schedulePresentSoon()
      return
    }
    if (!this.showPresentation(next, queued, briefing, preparedSpeech, speechPromise)) {
      console.warn(
        '[NotificationPresenter] Card window unavailable; leaving notification queued'
      )
      this.armBlockedRecheck()
    }
  }
}
