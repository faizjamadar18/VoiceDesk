import type {
  NotchScheduleCard,
  ReminderRecurrenceRule,
  ScheduleGlanceEntry,
  ScheduleGlanceGroup,
  ScheduledItemRecord
} from '../../shared/types'

export const PAST_SLACK_MS = 60_000
export const MAX_SCHEDULE_AHEAD_MS = 366 * 86_400_000
export const MAX_SNOOZE_MINUTES = 7 * 24 * 60
export const REMINDER_SNOOZE_MINUTES = 10

export const TURN_RECORD_TTL_MS = 30 * 60_000
export const MAX_CREATES_PER_TURN = 20
export const FIRE_TIME_TOLERANCE_MS = 180_000
export const SIMILARITY_THRESHOLD = 0.6

export const SCHEDULE_GLANCE_MAX_GROUPS = 5
export const SCHEDULE_GLANCE_MAX_ENTRIES = 50
const MAX_DAY_GROUPS = 3

export type ScheduleGlanceLanguage = 'en' | 'ja'

export interface ZonedWallClock {
  year: number
  month: number
  day: number
  hour: number
  minute: number
  weekday: number
}

export interface TurnContext {
  turnId: string
  attempt: number
}

export interface RecordedCreateResult {
  ok: boolean
  message: string
  data?: Record<string, unknown>
}

interface CreateRecordEntry {
  attempt: number
  fireAtMs: number
  message: string
  result: RecordedCreateResult
  consumedByAttempts: Set<number>
}

interface TurnRecord {
  touchedAtMs: number
  creates: CreateRecordEntry[]
}

const WEEKDAY_INDEX: Record<string, number> = {
  Sun: 0,
  Mon: 1,
  Tue: 2,
  Wed: 3,
  Thu: 4,
  Fri: 5,
  Sat: 6
}

const MONTH_SHORT = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec'
] as const

const WEEKDAY_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const
const WEEKDAY_LONG = [
  'Sunday',
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday'
] as const
const WEEKDAY_PLURAL = [
  'Sundays',
  'Mondays',
  'Tuesdays',
  'Wednesdays',
  'Thursdays',
  'Fridays',
  'Saturdays'
] as const
const WEEKDAY_JA = ['日', '月', '火', '水', '木', '金', '土'] as const

const wallClockFormatters = new Map<string, Intl.DateTimeFormat>()
const turnRecords = new Map<string, TurnRecord>()

function formatterFor(timeZone: string): Intl.DateTimeFormat {
  let fmt = wallClockFormatters.get(timeZone)
  if (!fmt) {
    fmt = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hour12: false,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      weekday: 'short'
    })
    wallClockFormatters.set(timeZone, fmt)
  }
  return fmt
}

/** Return the system's active IANA timezone, falling back to UTC. */
export function currentTimezone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'
  } catch {
    return 'UTC'
  }
}

/** Convert an epoch UTC millisecond timestamp into wall-clock fields in `timeZone`. */
export function utcToZoned(ms: number, timeZone: string): ZonedWallClock {
  const parts = formatterFor(timeZone).formatToParts(new Date(ms))
  const get = (type: Intl.DateTimeFormatPartTypes): string =>
    parts.find((p) => p.type === type)?.value ?? ''
  const rawHour = Number(get('hour'))
  return {
    year: Number(get('year')),
    month: Number(get('month')),
    day: Number(get('day')),
    hour: rawHour === 24 ? 0 : rawHour,
    minute: Number(get('minute')),
    weekday: WEEKDAY_INDEX[get('weekday')] ?? 0
  }
}

/** Alias matching VoiceOS internal naming. */
export const wallClockInZone = utcToZoned

/** Convert a wall-clock date/time in `timeZone` to UTC epoch ms using 3-iteration convergence. */
export function zonedTimeToUtc(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  timeZone: string
): number {
  const targetAsUtc = Date.UTC(year, month - 1, day, hour, minute)
  let guess = targetAsUtc
  for (let i = 0; i < 3; i++) {
    const wc = utcToZoned(guess, timeZone)
    const guessAsUtc = Date.UTC(wc.year, wc.month - 1, wc.day, wc.hour, wc.minute)
    const diff = targetAsUtc - guessAsUtc
    if (diff === 0) break
    guess += diff
  }
  return guess
}

/** Compute the next UTC millisecond timestamp strictly after `afterMs` for a recurrence rule. */
export function nextOccurrence(
  rule: ReminderRecurrenceRule,
  afterMs: number,
  timeZone: string
): number {
  const start = utcToZoned(afterMs, timeZone)
  for (let offset = 0; offset <= 8; offset++) {
    const cal = new Date(Date.UTC(start.year, start.month - 1, start.day + offset))
    const y = cal.getUTCFullYear()
    const mo = cal.getUTCMonth() + 1
    const d = cal.getUTCDate()
    const weekday = cal.getUTCDay()
    if (rule.type === 'weekdays' && (weekday === 0 || weekday === 6)) continue
    if (rule.type === 'weekly' && weekday !== (rule.weekday ?? 0)) continue
    const t = zonedTimeToUtc(y, mo, d, rule.hour, rule.minute, timeZone)
    if (t > afterMs) return t
  }
  throw new Error(
    `nextOccurrence found no match within 8 days for rule ${JSON.stringify(rule)}`
  )
}

/** Parse an ISO-8601 timestamp string only when it carries an explicit timezone offset. */
export function parseIsoWithExplicitOffset(iso: string): number | null {
  const trimmed = iso.trim()
  if (!/(Z|z|[+-]\d{2}:?\d{2})$/.test(trimmed)) return null
  const ms = Date.parse(trimmed)
  return Number.isNaN(ms) ? null : ms
}

function asTrimmedString(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

/** Resolve and validate a reminder/action fire time from `delay_minutes` or an ISO field. */
export function resolveFireAt(
  args: Record<string, unknown>,
  nowMs: number,
  options: { fieldName?: string } = {}
): number {
  const fieldName = options.fieldName ?? 'fire_at_iso'
  const iso = asTrimmedString(args[fieldName])
  const delayRaw = args.delay_minutes
  const delayMinutes =
    typeof delayRaw === 'number'
      ? delayRaw
      : typeof delayRaw === 'string' && delayRaw.trim()
        ? Number(delayRaw)
        : null

  let fireAt: number | null = null
  if (delayMinutes !== null && Number.isFinite(delayMinutes)) {
    if (delayMinutes <= 0) {
      throw new Error('delay_minutes must be a positive number of minutes.')
    }
    fireAt = nowMs + Math.round(delayMinutes * 60_000)
  } else if (iso) {
    fireAt = parseIsoWithExplicitOffset(iso)
    if (fireAt === null) {
      throw new Error(
        `${fieldName} must be a full ISO-8601 datetime WITH a timezone offset (e.g. "2026-07-18T17:00:00-07:00"). Resolve the user's phrase against their local time and timezone from your context, then retry.`
      )
    }
  } else {
    throw new Error(
      `Provide either ${fieldName} (ISO-8601 with timezone offset) or delay_minutes.`
    )
  }

  if (fireAt < nowMs - PAST_SLACK_MS) {
    throw new Error(
      `That time is in the past (${new Date(fireAt).toISOString()}). Resolve it against the user's CURRENT local time from your context — for a time that already passed today, they probably mean tomorrow.`
    )
  }
  if (fireAt > nowMs + MAX_SCHEDULE_AHEAD_MS) {
    throw new Error('Scheduling is limited to one year ahead.')
  }
  return Math.max(fireAt, nowMs + 1000)
}

/** Format a 24-hour clock into 12-hour `H:MM AM/PM`. */
export function formatClock(hour: number, minute: number): string {
  const h12 = hour % 12 === 0 ? 12 : hour % 12
  const ampm = hour < 12 ? 'AM' : 'PM'
  return `${h12}:${String(minute).padStart(2, '0')} ${ampm}`
}

/** Format an epoch timestamp in `timeZone` relative to `nowMs` (`today at ...`, `tomorrow at ...`, etc.). */
export function describeAbsoluteTime(
  ms: number,
  timeZone: string,
  nowMs: number = Date.now()
): string {
  const target = utcToZoned(ms, timeZone)
  const now = utcToZoned(nowMs, timeZone)
  const clockStr = formatClock(target.hour, target.minute)
  const dayKey = (wc: ZonedWallClock): number => wc.year * 10_000 + wc.month * 100 + wc.day
  const targetDayUtc = Date.UTC(target.year, target.month - 1, target.day)
  const nowDayUtc = Date.UTC(now.year, now.month - 1, now.day)
  const dayDiff = Math.round((targetDayUtc - nowDayUtc) / 86_400_000)
  if (dayKey(target) === dayKey(now)) return `today at ${clockStr}`
  if (dayDiff === 1) return `tomorrow at ${clockStr}`
  if (dayDiff === -1) return `yesterday at ${clockStr}`
  const datePart = `${WEEKDAY_SHORT[target.weekday]}, ${MONTH_SHORT[target.month - 1]} ${target.day}`
  const yearPart = target.year === now.year ? '' : `, ${target.year}`
  return `${datePart}${yearPart} at ${clockStr}`
}

/** Format an epoch timestamp in `timeZone` (alias of `describeAbsoluteTime`). */
export const formatInTimezone = describeAbsoluteTime

/** Describe a recurrence rule in plain English. */
export function describeRecurrence(rule: ReminderRecurrenceRule): string {
  const clockStr = formatClock(rule.hour, rule.minute)
  if (rule.type === 'daily') return `every day at ${clockStr}`
  if (rule.type === 'weekdays') return `every weekday at ${clockStr}`
  return `every ${WEEKDAY_LONG[rule.weekday ?? 0]} at ${clockStr}`
}

/** Build a `ReminderRecurrenceRule` from a repeat string and first fire timestamp. */
export function buildRecurrence(
  repeat: string | null | undefined,
  fireAtMs: number,
  timezone: string
): ReminderRecurrenceRule | null {
  if (!repeat || repeat === 'none') return null
  const wc = utcToZoned(fireAtMs, timezone)
  if (repeat === 'daily') {
    return { type: 'daily', hour: wc.hour, minute: wc.minute }
  }
  if (repeat === 'weekdays') {
    return { type: 'weekdays', hour: wc.hour, minute: wc.minute }
  }
  if (repeat === 'weekly') {
    return {
      type: 'weekly',
      hour: wc.hour,
      minute: wc.minute,
      weekday: wc.weekday
    }
  }
  throw new Error(
    `Unsupported repeat value "${repeat}". Supported: none, daily, weekdays, weekly. For anything else, tell the user that repeat pattern isn't supported — do NOT claim it was scheduled.`
  )
}

/** Validate and normalize an optional reminder link URL. */
export function resolveReminderUrl(urlInput: unknown): string | null {
  const url = asTrimmedString(urlInput)
  if (!url) return null
  if (!/^https?:\/\//i.test(url)) {
    throw new Error(
      "url must be a full web link starting with http(s):// — it becomes the card's Open button. Leave it out if there is no link."
    )
  }
  return url
}

/** Build the spoken notification line for a reminder message. */
export function naturalReminderSpeech(message: string): string {
  const content = message
    .trim()
    .replace(/^reminder\s*[:—-]\s*/i, '')
    .replace(/\s+/g, ' ')
  if (!content) return 'Hey, you have a reminder.'
  const punctuated = /[.!?]$/.test(content) ? content : `${content}.`
  return `Hey, just a reminder: ${punctuated}`
}

function pruneStaleTurns(nowMs: number): void {
  for (const [turnId, record] of turnRecords) {
    if (nowMs - record.touchedAtMs > TURN_RECORD_TTL_MS) {
      turnRecords.delete(turnId)
    }
  }
}

function normalizeReplayText(text: string): string {
  return text.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim()
}

function wordsOf(text: string): string[] {
  return text.split(/[^\p{L}\p{N}]+/u).filter(Boolean)
}

function bigramCounts(text: string): Map<string, number> {
  const counts = new Map<string, number>()
  for (let i = 0; i < text.length - 1; i++) {
    const gram = text.slice(i, i + 2)
    counts.set(gram, (counts.get(gram) ?? 0) + 1)
  }
  return counts
}

function jaccard(a: string[], b: string[]): number {
  const setA = new Set(a)
  const setB = new Set(b)
  let shared = 0
  for (const word of setA) {
    if (setB.has(word)) shared += 1
  }
  const union = setA.size + setB.size - shared
  return union === 0 ? 0 : shared / union
}

function bigramDice(a: string, b: string): number {
  const countsA = bigramCounts(a)
  const countsB = bigramCounts(b)
  let totalA = 0
  let totalB = 0
  let shared = 0
  for (const n of countsA.values()) totalA += n
  for (const n of countsB.values()) totalB += n
  for (const [gram, n] of countsA) {
    shared += Math.min(n, countsB.get(gram) ?? 0)
  }
  const denominator = totalA + totalB
  return denominator === 0 ? 0 : (2 * shared) / denominator
}

/** Score similarity between two reminder phrasings in [0, 1]. */
export function replayPhrasingScore(a: string, b: string): number {
  const normA = normalizeReplayText(a)
  const normB = normalizeReplayText(b)
  if (!normA || !normB) return 0
  if (normA === normB) return 1
  const shorter = normA.length <= normB.length ? normA : normB
  const longer = normA.length <= normB.length ? normB : normA
  if (shorter.length >= 4 && longer.includes(shorter)) return 1
  let score = 0
  const wordsA = wordsOf(normA)
  const wordsB = wordsOf(normB)
  if (wordsA.length >= 3 && wordsB.length >= 3) {
    score = Math.max(score, jaccard(wordsA, wordsB))
  }
  if (shorter.length >= 4) {
    score = Math.max(score, bigramDice(normA, normB))
  }
  return score
}

/** Record a reminder creation against the current turn for reconnect replay deduplication. */
export function recordCreate(
  context: TurnContext,
  create: { fireAtMs: number; message: string; result: RecordedCreateResult },
  nowMs: number = Date.now()
): void {
  pruneStaleTurns(nowMs)
  let record = turnRecords.get(context.turnId)
  if (!record) {
    record = { touchedAtMs: nowMs, creates: [] }
    turnRecords.set(context.turnId, record)
  }
  record.touchedAtMs = nowMs
  if (record.creates.length >= MAX_CREATES_PER_TURN) return
  record.creates.push({
    attempt: context.attempt,
    fireAtMs: create.fireAtMs,
    message: create.message,
    result: create.result,
    consumedByAttempts: new Set()
  })
}

/** Match an interrupted turn retry against an earlier created reminder in the same turn. */
export function matchReplayedCreate(
  context: TurnContext,
  fireAtMs: number,
  message: string,
  nowMs: number = Date.now()
): RecordedCreateResult | null {
  if (context.attempt <= 0) return null
  const record = turnRecords.get(context.turnId)
  if (!record) return null
  record.touchedAtMs = nowMs
  let best: CreateRecordEntry | null = null
  let bestScore = 0
  let bestDistance = Number.POSITIVE_INFINITY

  for (const candidate of record.creates) {
    if (candidate.attempt >= context.attempt) continue
    if (candidate.consumedByAttempts.has(context.attempt)) continue
    const distance = Math.abs(candidate.fireAtMs - fireAtMs)
    if (distance > FIRE_TIME_TOLERANCE_MS) continue
    const score = replayPhrasingScore(candidate.message, message)
    if (score < SIMILARITY_THRESHOLD) continue
    if (score > bestScore || (score === bestScore && distance < bestDistance)) {
      best = candidate
      bestScore = score
      bestDistance = distance
    }
  }

  if (!best) return null
  best.consumedByAttempts.add(context.attempt)
  return best.result
}

/** Clear in-memory replay dedup state (intended for unit tests). */
export function resetReplayRecordsForTests(): void {
  turnRecords.clear()
}

function truncateTitle(text: string): string {
  return text.length > 60 ? `${text.slice(0, 59)}…` : text
}

function formatGlanceClock(wc: ZonedWallClock, language: ScheduleGlanceLanguage): string {
  const mm = String(wc.minute).padStart(2, '0')
  if (language === 'ja') return `${wc.hour}:${mm}`
  const h12 = wc.hour % 12 === 0 ? 12 : wc.hour % 12
  return `${h12}:${mm} ${wc.hour < 12 ? 'AM' : 'PM'}`
}

function shortDate(wc: ZonedWallClock, language: ScheduleGlanceLanguage): string {
  return language === 'ja' ? `${wc.month}月${wc.day}日` : `${MONTH_SHORT[wc.month - 1]} ${wc.day}`
}

function dayLabel(
  wc: ZonedWallClock,
  dayDiff: number,
  language: ScheduleGlanceLanguage
): string {
  if (dayDiff === 0) return language === 'ja' ? '今日' : 'Today'
  if (dayDiff === 1) return language === 'ja' ? '明日' : 'Tomorrow'
  return language === 'ja'
    ? `${wc.month}月${wc.day}日(${WEEKDAY_JA[wc.weekday]})`
    : `${WEEKDAY_SHORT[wc.weekday]}, ${MONTH_SHORT[wc.month - 1]} ${wc.day}`
}

function recurrenceNote(rule: ReminderRecurrenceRule, language: ScheduleGlanceLanguage): string {
  if (rule.type === 'daily') return language === 'ja' ? '毎日' : 'daily'
  if (rule.type === 'weekdays') return language === 'ja' ? '平日' : 'weekdays'
  const weekday = rule.weekday ?? 0
  return language === 'ja' ? `毎週${WEEKDAY_JA[weekday]}` : WEEKDAY_PLURAL[weekday]
}

function relativeNote(deltaMs: number, language: ScheduleGlanceLanguage): string | null {
  if (deltaMs < 60_000) return language === 'ja' ? 'まもなく' : 'now'
  const minutes = Math.round(deltaMs / 60_000)
  if (minutes < 60) return language === 'ja' ? `あと${minutes}分` : `in ${minutes} min`
  const hours = Math.round(minutes / 60)
  if (hours < 24) return language === 'ja' ? `あと${hours}時間` : `in ${hours} h`
  return null
}

function displayTitle(item: ScheduledItemRecord): string {
  return truncateTitle(item.kind === 'reminder' ? item.payload.message : item.title)
}

function dayDiffFrom(nowWc: ZonedWallClock, wc: ZonedWallClock): number {
  const utc = (w: ZonedWallClock): number => Date.UTC(w.year, w.month - 1, w.day)
  return Math.round((utc(wc) - utc(nowWc)) / 86_400_000)
}

/** Build a grouped schedule glance card for the notch UI, capped at 5 groups and 50 entries. */
export function buildScheduleGlance(
  items: readonly ScheduledItemRecord[],
  nowMs: number,
  timeZone: string,
  language: ScheduleGlanceLanguage = 'en'
): NotchScheduleCard | null {
  const isPoller = (item: ScheduledItemRecord): boolean =>
    item.kind === 'monitor' || item.kind === 'reply_watch'

  const timed = items
    .filter(
      (item) =>
        !isPoller(item) &&
        (item.status === 'active' || item.status === 'executing') &&
        typeof item.nextFireAtMs === 'number'
    )
    .sort((a, b) => (a.nextFireAtMs ?? 0) - (b.nextFireAtMs ?? 0))

  const paused = items.filter((item) => !isPoller(item) && item.status === 'paused')
  if (timed.length === 0 && paused.length === 0) return null

  const monitors = items.filter((item) => item.kind === 'monitor').length
  const replyWatches = items.filter((item) => item.kind === 'reply_watch').length
  const nowWc = utcToZoned(nowMs, timeZone)

  const shownTimed = timed.slice(0, SCHEDULE_GLANCE_MAX_ENTRIES)
  const pausedBudget = SCHEDULE_GLANCE_MAX_ENTRIES - shownTimed.length
  const shownPaused = paused.slice(0, Math.max(0, pausedBudget))

  const groups: ScheduleGlanceGroup[] = []
  const dayKeys: number[] = []
  let laterGroup: ScheduleGlanceGroup | null = null

  shownTimed.forEach((item, index) => {
    const fireMs = item.nextFireAtMs as number
    const wc = utcToZoned(fireMs, timeZone)
    const dayDiff = dayDiffFrom(nowWc, wc)
    const entry: ScheduleGlanceEntry = {
      title: displayTitle(item)
    }

    const recurrence = item.kind === 'reminder' ? item.payload.recurrence : null
    if (item.status === 'executing') {
      entry.state = 'now'
      entry.note = language === 'ja' ? '実行中' : 'now'
    } else if (index === 0) {
      entry.state = 'next'
      if (!recurrence) {
        const note = relativeNote(fireMs - nowMs, language)
        if (note) entry.note = note
      }
    }

    if (recurrence) {
      entry.repeat = true
      entry.note = recurrenceNote(recurrence, language)
    }

    const named = dayKeys.indexOf(dayDiff)
    if (named >= 0) {
      entry.time = formatGlanceClock(wc, language)
      groups[named].entries.push(entry)
      return
    }

    if (dayKeys.length < MAX_DAY_GROUPS && !laterGroup) {
      dayKeys.push(dayDiff)
      entry.time = formatGlanceClock(wc, language)
      groups.push({ label: dayLabel(wc, dayDiff, language), entries: [entry] })
      return
    }

    if (!laterGroup) {
      laterGroup = {
        label: language === 'ja' ? '以降' : 'Later',
        entries: []
      }
    }
    entry.time =
      dayDiff < 7
        ? `${language === 'ja' ? WEEKDAY_JA[wc.weekday] : WEEKDAY_SHORT[wc.weekday]} ${formatGlanceClock(wc, language)}`
        : shortDate(wc, language)
    laterGroup.entries.push(entry)
  })

  if (laterGroup) groups.push(laterGroup)
  if (shownPaused.length > 0) {
    groups.push({
      label: language === 'ja' ? '一時停止中' : 'Paused',
      entries: shownPaused.map((item) => ({
        title: displayTitle(item),
        state: 'paused'
      }))
    })
  }

  const footnoteParts: string[] = []
  const timedOverflow = timed.length - shownTimed.length
  if (timedOverflow > 0) {
    footnoteParts.push(language === 'ja' ? `他${timedOverflow}件` : `+${timedOverflow} more`)
  }
  const pausedOverflow = paused.length - shownPaused.length
  if (pausedOverflow > 0) {
    footnoteParts.push(
      language === 'ja' ? `一時停止${pausedOverflow}件` : `${pausedOverflow} paused`
    )
  }
  if (monitors > 0) {
    const base = language === 'ja' ? 'Gmail監視中' : 'watching Gmail'
    footnoteParts.push(monitors > 1 ? `${base} ×${monitors}` : base)
  }
  if (replyWatches > 0) {
    const base = language === 'ja' ? '返信待ち' : 'watching for replies'
    footnoteParts.push(replyWatches > 1 ? `${base} ×${replyWatches}` : base)
  }

  const card: NotchScheduleCard = {
    kind: 'schedule',
    title: language === 'ja' ? 'リマインダー' : 'Reminders',
    trailing: String(timed.length + paused.length),
    groups: groups.slice(0, SCHEDULE_GLANCE_MAX_GROUPS)
  }
  if (footnoteParts.length > 0) {
    card.footnote = footnoteParts.join(' · ')
  }
  return card
}
