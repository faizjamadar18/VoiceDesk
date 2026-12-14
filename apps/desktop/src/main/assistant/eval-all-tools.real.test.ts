/**
 * Real-provider evaluation for the tool calls that the first evaluation did
 * not cover. Excludes `look_at_screen` by request.
 *
 * It runs only when GROQ_API_KEY is set, so the normal suite never makes
 * network calls.
 *
 * Run all:
 *   $env:GROQ_API_KEY='...'; npx vitest run apps/desktop/src/main/assistant/eval-all-tools.real.test.ts --reporter=verbose
 *
 * Run a subset (ids from SCENARIOS):
 *   $env:EVAL_ONLY='web-search,create-reminder'; npx vitest run ...
 *
 * Free-tier pacing: the default gap between turns is 30s. Lower it only on a
 * paid tier. One turn makes two calls (router + worker), plus retries.
 */
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { SchedulingStore } from '../scheduling/scheduling-store'
import { getActiveNotificationContext } from '../scheduling/scheduling-tools'
import { readFileSync, writeFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { DEFAULT_NATIVE_ACTION_TOGGLES } from '../../shared/types'
import type { TurnStage } from './types'
import { GroqPlanner } from './planner'
import { EvalRecording } from '../eval-recording'
import { validateArguments } from './service'
import { resilientForConfig } from './groq'
import { buildDefaultRegistry } from './tools'
import { createGmailTools } from './composio/gmail'
import { createCalendarTools } from './composio/calendar'
import { createDriveTools } from './composio/drive'
import { createNotionTools } from './composio/notion'
import { createSlackTools } from './composio/slack'

const KEY = process.env.GROQ_API_KEY?.trim() ?? ''
const MODEL = process.env.EVAL_MODEL?.trim() || 'qwen/qwen3.8-27b'
const DELAY_MS = Number(process.env.EVAL_DELAY_MS ?? 30_000)
const OUT = process.env.EVAL_OUT || join(tmpdir(), 'eval-all-tools.json')
const ONLY = (process.env.EVAL_ONLY ?? '')
  .split(',')
  .map((item) => item.trim())
  .filter(Boolean)

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

interface CallRecord {
  model: string
  status: number
  promptTokens: number
  completionTokens: number
  requestTools: string[]
  ms: number
}

interface Scenario {
  id: string
  text: string
  /** Category the router should pick. */
  category: string
  /** Tool call the worker should make. */
  tool: string
  args?: Record<string, string | number | boolean | RegExp | Date>
  clarify?: boolean
  selectedText?: string
  targetEditable?: boolean
  activeNotificationContext?: string
  history?: Array<{ role: 'user' | 'assistant'; content: string }>
}

function buildEvalRegistry() {
  const registry = buildDefaultRegistry(undefined, {
    get store(): SchedulingStore { throw new Error('Planner eval cannot execute scheduling actions') },
    getCurrentUserId: () => 'eval'
  })
  const callTool = async () => ({ text: '{"ok":true}', isError: false })
  const composio = { callTool, timezone: () => 'Asia/Kolkata' }

  for (const tool of [
    ...createGmailTools(composio),
    ...createCalendarTools(composio),
    ...createDriveTools(composio),
    ...createNotionTools(composio),
    ...createSlackTools(composio)
  ]) {
    if (registry.get(tool.spec.name) === undefined) registry.register(tool)
  }

  return registry
}

function visibleReminder(body: string): string {
  const now = Date.parse('2027-01-11T09:00:00+05:30')
  return getActiveNotificationContext(() => ({
    visibleNow: true,
    notification: {
      id: 'notice-73', userId: 'eval', itemId: 'r-73', fireId: null,
      kind: 'reminder', title: 'Reminder', body, spokenText: null, meta: null,
      createdAtMs: now, spokenAtMs: null, presentedAtMs: now, presentAttempts: 1, readAtMs: null
    }
  }), now)!
}

const SCENARIOS: Scenario[] = [
  // Built-ins not covered by the first evaluation.
  {
    id: 'web-search',
    text: 'Search the web for the latest Nvidia stock price',
    category: 'information',
    tool: 'web_search', args: { query: /nvidia/i }
  },
  {
    id: 'type-text',
    text: 'Type "thanks, will do" in the message box',
    category: 'writing',
    tool: 'type_text', args: { text: /^thanks, will do[.!]?$/i },
    targetEditable: true
  },
  {
    id: 'current-time',
    text: 'What time is it right now?',
    category: 'information',
    tool: 'current_time'
  },
  {
    id: 'current-date',
    text: "What is today's date?",
    category: 'information',
    tool: 'current_date'
  },
  {
    id: 'search-files',
    text: 'Find my tax return PDF on this computer',
    category: 'local_files',
    tool: 'search_files', args: { query: /tax.*return/i }
  },
  {
    id: 'create-folder',
    text: 'Create a folder called Invoices on my Desktop',
    category: 'local_files',
    tool: 'create_folder', args: { name: /^invoices$/i }
  },
  {
    id: 'create-file',
    text: 'Create a file called notes.txt in Documents',
    category: 'local_files',
    tool: 'create_file', args: { name: /^notes\.txt$/i, location: /documents/i }
  },
  {
    id: 'delete-file',
    text: 'Delete the file report.pdf from Downloads',
    category: 'local_files',
    tool: 'delete_file', args: { query: /report\.pdf/i }
  },
  {
    id: 'draft-reply',
    text: 'Draft a reply in this email window saying I will confirm by Friday',
    category: 'writing',
    tool: 'draft_reply', args: { text: /confirm.*friday/is },
    selectedText:
      'Hi, can you confirm whether the proposal is approved by Friday? Thanks, Mike'
  },
  {
    id: 'create-prompt',
    text: 'Create a prompt I can use with ChatGPT about writing a cover letter',
    category: 'writing',
    tool: 'create_prompt', args: { prompt: /cover letter/i }
  },

  // Gmail tools not covered before.
  {
    id: 'gmail-list',
    text: 'Check my inbox for unread emails',
    category: 'gmail',
    tool: 'gmail_list_emails', args: { unread_only: true }
  },
  {
    id: 'gmail-read',
    text: 'Read the second email in my inbox',
    category: 'gmail',
    tool: 'gmail_read_email', args: { position: 2 }
  },

  // Calendar.
  {
    id: 'calendar-create',
    text: 'Schedule a meeting with Sarah tomorrow at 3pm',
    category: 'calendar',
    tool: 'calendar_create_event', args: { title: /sarah/i, start: new Date('2027-01-12T15:00:00+05:30') }
  },
  {
    id: 'calendar-list',
    text: "What's on my calendar tomorrow?",
    category: 'calendar',
    tool: 'calendar_list_events', args: { time_min: /2027-01-12T/ }
  },
  {
    id: 'calendar-move',
    text: 'Move my 3pm meeting to 5pm',
    category: 'calendar',
    tool: 'calendar_move_event', args: { query: /3|15:00/i, new_start: new Date('2027-01-11T17:00:00+05:30') }
  },
  {
    id: 'calendar-cancel',
    text: 'Cancel my 3pm meeting',
    category: 'calendar',
    tool: 'calendar_cancel_event', args: { query: /3|15:00/i }
  },

  // Drive.
  {
    id: 'drive-find',
    text: 'Find the Q4 budget spreadsheet in Google Drive',
    category: 'drive',
    tool: 'drive_find_files', args: { query: /budget/i }
  },
  {
    id: 'drive-create',
    text: 'Create a Google Doc called Meeting Notes in Drive',
    category: 'drive',
    tool: 'drive_create_file', args: { name: /meeting notes/i }
  },
  {
    id: 'drive-delete',
    text: 'Delete the old roadmap file from Google Drive',
    category: 'drive',
    tool: 'drive_delete_file', args: { file: /roadmap/i }
  },
  {
    id: 'drive-share',
    text: 'Share the Q4 budget file in Google Drive with sarah@example.com as a viewer',
    category: 'drive',
    tool: 'drive_share_file', args: { email: 'sarah@example.com', file: /budget/i }
  },

  // Notion.
  {
    id: 'notion-search',
    text: 'Search Notion for the DP notes',
    category: 'notion',
    tool: 'notion_search', args: { query: /dp/i }
  },
  {
    id: 'notion-read',
    text: 'Read the project page in Notion',
    category: 'notion',
    tool: 'notion_read_page', args: { page: /project/i }
  },
  {
    id: 'notion-query',
    text: 'Query the tasks database in Notion',
    category: 'notion',
    tool: 'notion_query_database', args: { database: /tasks/i }
  },
  {
    id: 'notion-create',
    text: 'Create a Notion page called Weekly Plan',
    category: 'notion',
    tool: 'notion_create_page', args: { title: /weekly plan/i }
  },

  // Slack tools not covered before.
  {
    id: 'slack-open-dm',
    text: 'Open a direct message with Sarah on Slack',
    category: 'slack',
    tool: 'slack_open_dm', args: { recipient: /sarah/i }
  },
  {
    id: 'slack-read',
    text: 'Read the latest messages in the #general channel on Slack',
    category: 'slack',
    tool: 'slack_read_messages', args: { recipient: /^#?general$/i }
  },
  {
    id: 'slack-reminder',
    text: 'Remind me on Slack to send the report at 4pm',
    category: 'slack',
    tool: 'slack_reminder', args: { text: /report/i, when: /T16:00/ }
  },
  {
    id: 'slack-schedule',
    text: 'Schedule a Slack message to #general for 9am tomorrow saying breakfast is ready',
    category: 'slack',
    tool: 'slack_schedule_message', args: { recipient: /^#?general$/i, message: /breakfast is ready/i, when: new Date('2027-01-12T09:00:00+05:30') }
  },

  { id: 'slack-missing-message', text: 'Schedule a Slack message to #general for 9am tomorrow', category: 'slack', tool: 'slack_schedule_message', clarify: true },
  // Local scheduling and notification actions.
  {
    id: 'create-reminder',
    text: 'Remind me to call the dentist at 6pm',
    category: 'reminders',
    tool: 'create_reminder', args: { message: /dentist/i, fire_at_iso: /T18:00/ }
  },
  {
    id: 'update-reminder',
    text: 'Change my dentist reminder to 7pm',
    category: 'reminders',
    history: [{role: 'user', content: 'List my reminders'}, {role: 'assistant', content: 'dentist reminder (id: r-73)'}],
    args: { id: 'r-73', fire_at_iso: new Date('2027-01-11T19:00:00+05:30') },
    tool: 'update_reminder'
  },
  {
    id: 'list-scheduled',
    text: 'What reminders do I have?',
    category: 'reminders',
    tool: 'list_scheduled'
  },
  {
    id: 'cancel-scheduled',
    text: 'Cancel my dentist reminder',
    category: 'reminders',
    history: [{role: 'user', content: 'List my reminders'}, {role: 'assistant', content: 'dentist reminder (id: r-73)'}],
    args: { id: 'r-73' },
    tool: 'cancel_scheduled'
  },
  {
    id: 'pause-scheduled',
    text: 'Pause my daily standup reminder',
    category: 'reminders',
    history: [{role: 'user', content: 'List my reminders'}, {role: 'assistant', content: 'daily standup reminder (id: r-82)'}],
    args: { id: 'r-82' },
    tool: 'pause_scheduled'
  },
  {
    id: 'resume-scheduled',
    text: 'Resume my daily standup reminder',
    category: 'reminders',
    history: [{role: 'user', content: 'List my reminders'}, {role: 'assistant', content: 'daily standup reminder (id: r-82)'}],
    args: { id: 'r-82' },
    tool: 'resume_scheduled'
  },
  {
    id: 'snooze-notification',
    text: 'Snooze this notification for 10 minutes',
    category: 'reminders',
    tool: 'snooze_notification', args: { minutes: 10 },
    activeNotificationContext:
      visibleReminder('Dentist appointment in 10 minutes')
  },
  {
    id: 'dismiss-notification',
    text: 'Dismiss that notification',
    category: 'reminders',
    tool: 'dismiss_notification',
    activeNotificationContext:
      visibleReminder('Standup meeting in 5 minutes')
  }
]

describe.skipIf(KEY === '')('real two-call evaluation: all remaining tools', () => {
  it(
    'runs every remaining tool scenario',
    { timeout: 1_800_000 },
    async () => {
      const registry = buildEvalRegistry()
      const scenarios = ONLY.length
        ? SCENARIOS.filter((scenario) => ONLY.includes(scenario.id))
        : SCENARIOS

      expect(scenarios.length).toBeGreaterThan(0)
      const results: Array<Record<string, unknown>> = []
      let passed = 0

      for (const [index, scenario] of scenarios.entries()) {
        const recording = new EvalRecording('all-tools', scenario.id, { scenario, model: MODEL }, KEY)
        const calls: CallRecord[] = []
        const stages: TurnStage[] = []

        const fetchImpl = async (url: string, init: RequestInit): Promise<Response> => {
          const body = JSON.parse(String(init.body ?? '{}')) as Record<string, unknown>
          const started = Date.now()
          const response = await recording.fetch(url, init)
          const data = (await response.clone().json().catch(() => null)) as Record<
            string,
            unknown
          > | null
          const usage = (data?.['usage'] ?? {}) as Record<string, unknown>
          const tools = Array.isArray(body['tools']) ? body['tools'] : []
          calls.push({
            model: typeof body['model'] === 'string' ? body['model'] : '?',
            status: response.status,
            promptTokens:
              typeof usage['prompt_tokens'] === 'number' ? usage['prompt_tokens'] : 0,
            completionTokens:
              typeof usage['completion_tokens'] === 'number'
                ? usage['completion_tokens']
                : 0,
            requestTools: tools
              .map((tool) =>
                typeof tool === 'object' && tool !== null
                  ? (tool as Record<string, unknown>)['function']
                  : undefined
              )
              .map((fn) =>
                typeof fn === 'object' && fn !== null
                  ? String((fn as Record<string, unknown>)['name'] ?? '')
                  : ''
              )
              .filter(Boolean),
            ms: Date.now() - started
          })
          return response
        }

        // Fresh client per turn: a 429 cooldown must not silently switch models
        // for the next scenario.
        const client = resilientForConfig({
          promptClock: () => new Date('2027-01-11T09:00:00+05:30'),
          getTimezone: () => 'Asia/Kolkata',
          apiKey: KEY,
          provider: 'groq',
          model: MODEL,
          fetch: fetchImpl as never
        })
        const planner = new GroqPlanner(
          registry,
          client,
          () => scenario.history ?? [],
          () => true
        )

        const started = Date.now()
        let outcome: Record<string, unknown>
        try {
          const directive = await planner.plan(scenario.text, {
            selectedText: scenario.selectedText ?? null,
            targetEditable: scenario.targetEditable ?? null,
            toggles: DEFAULT_NATIVE_ACTION_TOGGLES,
            installedAppNames: ['Notepad', 'Slack', 'Google Chrome', 'Visual Studio Code'],
            ...(scenario.activeNotificationContext
              ? { activeNotificationContext: scenario.activeNotificationContext }
              : {}),
            onStage: (stage) => stages.push(stage)
          })
          outcome = directive as unknown as Record<string, unknown>
          recording.finish(directive)
        } catch (error) {
          recording.fail(error)
          outcome = {
            kind: 'threw',
            message:
              error instanceof Error ? `${error.name}: ${error.message}` : String(error)
          }
        }

        const route = stages.find((stage) => stage.kind === 'route')
        const categories = route?.kind === 'route' ? route.categories : []
        const toolCall =
          outcome['kind'] === 'tool'
            ? (outcome['call'] as { name?: string; arguments?: unknown } | undefined)
            : undefined
        const categoryOk = categories.includes(scenario.category)
        const toolOk = toolCall?.name === scenario.tool
        const args = toolCall?.arguments as Record<string, unknown> | undefined
        const wrongArguments = Object.entries(scenario.args ?? {}).filter(([key, wanted]) => {
          const actual = args?.[key]
          if (wanted instanceof Date) return typeof actual !== 'string' ||
            !/(Z|[+-]\d\d:\d\d)$/i.test(actual) || Date.parse(actual) !== wanted.getTime()
          return wanted instanceof RegExp ? !wanted.test(String(actual ?? '')) : actual !== wanted
        }).map(([key]) => key)
        if (scenario.activeNotificationContext && args?.notification_id !== undefined &&
            args.notification_id !== 'notice-73') wrongArguments.push('notification_id')
        const spec = registry.get(scenario.tool)?.spec
        const argsOk = wrongArguments.length === 0 && !!spec && validateArguments(spec, args)
        const ok = scenario.clarify
          ? categoryOk && outcome.kind === 'answer' && /\?/.test(String(outcome.message)) && /message|say|text|content/i.test(String(outcome.message))
          : categoryOk && toolOk && argsOk
        if (ok) passed += 1

        const row = {
          recording: recording.file,
          id: scenario.id,
          text: scenario.text,
          expectedCategory: scenario.category,
          expectedTool: scenario.clarify ? null : scenario.tool,
          categories,
          kind: outcome['kind'] ?? null,
          tool: toolCall?.name ?? null,
          arguments: toolCall?.arguments ?? null,
          content: outcome['kind'] === 'tool' ? null : outcome['message'],
          ok, argsOk, wrongArguments,
          categoryOk,
          toolOk,
          calls,
          promptTokens: calls.reduce((sum, call) => sum + call.promptTokens, 0),
          completionTokens: calls.reduce((sum, call) => sum + call.completionTokens, 0),
          wallMs: Date.now() - started
        }
        results.push(row)
        writeFileSync(OUT, JSON.stringify({ results }, null, 2))
        if (calls.some(c => c.status === 401 || c.status === 403)) {
          throw new Error('Groq rejected the evaluation credential. See report for HTTP status.')
        }
        console.log(
          `[${row.id}] ${ok ? 'PASS' : 'FAIL'} expected=${scenario.clarify ? 'clarification' : scenario.tool} cats=${categories.join(',') || '-'} got=${toolCall?.name ?? String(outcome['kind'] ?? '?')} calls=${calls.length} (${calls.map((call) => call.status).join('/')}) tok=${row.promptTokens}+${row.completionTokens}`
        )

        if (index < scenarios.length - 1) await sleep(DELAY_MS)
      }

      const summary = {
        model: MODEL,
        scenarios: scenarios.length,
        passed,
        failed: scenarios.length - passed,
        calls: results.reduce(
          (sum, row) => sum + (row['calls'] as CallRecord[]).length,
          0
        ),
        promptTokens: results.reduce((sum, row) => sum + Number(row['promptTokens']), 0),
        completionTokens: results.reduce(
          (sum, row) => sum + Number(row['completionTokens']),
          0
        )
      }
      writeFileSync(OUT, JSON.stringify({ summary, results }, null, 2))
      console.log(`SUMMARY ${JSON.stringify(summary)}`)
      console.log(`Full report: ${OUT}`)

      expect(
        summary.failed,
        `${summary.failed} of ${summary.scenarios} scenarios missed the expected outcome`
      ).toBe(0)
    }
  )
})

// Recheck stored real responses against the same argument validator used before
// execution. Read reports oldest first so a targeted recheck replaces its case.
const replayFiles = process.env.EVAL_REPLAY?.split(';').filter(Boolean) ?? []
it.skipIf(!replayFiles.length)('accepts the latest recorded plan for each scenario', () => {
  const registry = buildEvalRegistry()
  type Row = { id: string; ok: boolean; kind: string; tool: string | null; arguments: unknown }
  const latest = new Map<string, Row>()
  for (const path of replayFiles) {
    const { results } = JSON.parse(readFileSync(path, 'utf8')) as { results: Row[] }
    for (const row of results) latest.set(row.id, row)
  }
  const failures = SCENARIOS.filter(scenario => {
    const row = latest.get(scenario.id)
    if (!row?.ok) return true
    if (scenario.clarify) return row.kind !== 'answer'
    const tool = registry.get(scenario.tool)
    return !tool || row.tool !== scenario.tool || !validateArguments(tool.spec, row.arguments)
  })
  expect(failures.map(scenario => scenario.id)).toEqual([])
})
