/**
 * Text-only planner evaluation. Uses synthetic requests and never executes tools.
 * Runs only when GROQ_API_KEY is set.
 */
import { writeFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DEFAULT_NATIVE_ACTION_TOGGLES } from '../../shared/types'
import type { TurnStage } from './types'
import { GroqPlanner } from './planner'
import { EvalRecording } from '../eval-recording'
import { resilientForConfig } from './groq'
import { buildDefaultRegistry } from './tools'
import { createGmailTools } from './composio/gmail'
import { createCalendarTools } from './composio/calendar'
import { createDriveTools } from './composio/drive'
import { createNotionTools } from './composio/notion'
import { createSlackTools } from './composio/slack'

const KEY = process.env.GROQ_API_KEY?.trim() ?? ''
const MODEL = process.env.EVAL_MODEL?.trim() || 'qwen/qwen3.8-27b'
const OUT = process.env.EVAL_OUT || join(tmpdir(), 'eval-two-call-summary.json')
const expected: Record<string, [string, string, Record<string, RegExp[]>]> = {
  'open-notepad': ['apps', 'open_app', { app: [/^notepad$/i] }],
  'open-slack': ['apps', 'open_app', { app: [/^slack$/i] }],
  'send-email': ['gmail', 'gmail_send_email', { recipient: [/^sarah$/i], body: [/late/i, /tomorrow/i] }],
  'send-slack': ['slack', 'slack_send_message', { recipient: [/^#?general$/i], message: [/standup|stand.up/i, /10|ten/i] }],
  'gmail-draft': ['gmail', 'gmail_create_draft', { recipient: [/^mike$/i], body: [/deck/i, /friday/i] }],
  'asr-typo-email': ['gmail', 'gmail_send_email', { recipient: [/^sarah$/i], body: [/late/i] }],
  'weather': ['information', 'get_weather', { location: [/pune/i] }],
  'date': ['information', 'current_date', {}],
  'time': ['information', 'current_time', {}],
  'weather-now': ['information', 'get_weather', { location: [/mumbai/i] }],
  'edit-selection': ['writing', 'edit_text', { new_text: [/meeting/i, /tomorrow/i, /rain/i, /umbrella/i, /should have|should've/i] }],
  'follow-up-reply': ['gmail', 'gmail_reply_email', { message: [/paid/i, /monday/i] }],
  'drive-find': ['drive', 'drive_find_files', { query: [/budget/i] }],
  'local-find': ['local_files', 'search_files', { query: [/budget/i] }],
  'notion-find': ['notion', 'notion_search', { query: [/onboarding/i] }],
  'calendar-list': ['calendar', 'calendar_list_events', {}],
  'chat': ['chat', '', {}]
}
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))

interface Call {
  status: number
  prompt: number
  completion: number
  tools: number
  ms: number
  model: string
}

function registry() {
  const reg = buildDefaultRegistry()
  const callTool = async () => ({ text: '{"ok":true}', isError: false })
  const opts = { callTool, timezone: () => 'Asia/Kolkata' }
  for (const tool of [
    ...createGmailTools(opts),
    ...createCalendarTools(opts),
    ...createDriveTools(opts),
    ...createNotionTools(opts),
    ...createSlackTools(opts)
  ]) {
    if (reg.get(tool.spec.name) === undefined) reg.register(tool)
  }
  return reg
}

describe.skipIf(KEY === '')('real two-call evaluation', () => {
  it(
    'runs all scenarios',
    { timeout: 600_000 },
    async () => {
      const reg = registry()
      const calls: Call[] = []
      let recording: EvalRecording
      const fetchImpl = async (url: string, init: RequestInit): Promise<Response> => {
        const body = JSON.parse(String(init.body ?? '{}')) as Record<string, unknown>
        const started = Date.now()
        const res = await recording.fetch(url, init)
        const data = (await res.clone().json().catch(() => null)) as Record<string, unknown> | null
        const usage = (data?.['usage'] ?? {}) as Record<string, unknown>
        calls.push({
          status: res.status,
          prompt: typeof usage['prompt_tokens'] === 'number' ? usage['prompt_tokens'] : 0,
          completion:
            typeof usage['completion_tokens'] === 'number' ? usage['completion_tokens'] : 0,
          tools: Array.isArray(body['tools']) ? body['tools'].length : 0,
          ms: Date.now() - started,
          model: typeof body['model'] === 'string' ? body['model'] : '?'
        })
        return res
      }
      const scenarios: Array<{
        id: string
        text: string
        selectedText?: string
        targetEditable?: boolean
        history?: Array<{ role: 'user' | 'assistant'; content: string }>
      }> = [
        { id: 'open-notepad', text: 'Open Notepad' },
        { id: 'send-email', text: "Email Sarah and tell her I'll be late tomorrow" },
        { id: 'open-slack', text: 'Open Slack' },
        {
          id: 'send-slack',
          text: 'Send a Slack message to #general saying the standup moved to 10'
        },
        {
          id: 'edit-selection',
          text: 'Make this grammatically correct',
          selectedText:
            'their going to the meeting tomorrow , i think its going to rain and we should of brought umbrellas',
          targetEditable: true
        },
        {
          id: 'gmail-draft',
          text: 'Create a Gmail draft to Mike saying I will send the deck on Friday'
        },
        { id: 'asr-typo-email', text: 'male Sarah and tell her I am running late' },
        { id: 'weather', text: 'What is the weather in Pune right now?' },
        { id: 'date', text: "What's today's date?" },
        { id: 'time', text: 'What time is it right now?' },
        { id: 'weather-now', text: 'How is the weather in Mumbai today?' },
        {
          id: 'follow-up-reply',
          text: 'Reply to her and say yes, it was paid on Monday',
          history: [
            { role: 'user', content: 'read my last email from Sarah' },
            { role: 'assistant', content: 'Sarah asked whether the invoice had been paid.' }
          ]
        },
        { id: 'ambiguous', text: 'Can you do the thing for me?' },
        { id: 'drive-find', text: 'Find my budget file in Google Drive' },
        { id: 'local-find', text: 'Find the budget file on my computer' },
        { id: 'notion-find', text: 'Search Notion for pages named Onboarding' },
        { id: 'calendar-list', text: 'List my upcoming Google Calendar events' },
        { id: 'chat', text: 'What is two plus two?' }
      ]

      const results = []
      const requestedIds = process.env.EVAL_CASES?.split(',')
      const active = scenarios.filter(s => !requestedIds || requestedIds.includes(s.id))
      expect(active.length).toBeGreaterThan(0)
      for (const scenario of active) {
        recording = new EvalRecording('two-call', scenario.id, { scenario, model: MODEL }, KEY)
        const before = calls.length
        const stages: TurnStage[] = []
        // Fresh client per turn so a 429 cooldown from the previous turn does
        // not silently switch the model under test.
        const turnClient = resilientForConfig({
          apiKey: KEY,
          provider: 'groq',
          model: MODEL,
          fetch: fetchImpl as never
        })
        const planner = new GroqPlanner(
          reg,
          turnClient,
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
            installedAppNames: ['Notepad', 'Notepad++', 'Slack', 'Google Chrome'],
            onStage: (stage) => stages.push(stage)
          })
          outcome = directive as unknown as Record<string, unknown>
          recording.finish(directive)
        } catch (error) {
          recording.fail(error)
          outcome = {
            kind: 'threw',
            message: error instanceof Error ? `${error.name}: ${error.message}` : String(error)
          }
        }
        const turnCalls = calls.slice(before)
        const route = stages.find((stage) => stage.kind === 'route')
        const toolCall =
          outcome['kind'] === 'tool'
            ? (outcome['call'] as { name?: string } | undefined)
            : undefined
        const categories = route?.kind === 'route' ? route.categories : []
        const args = (outcome.call as {arguments?: Record<string, unknown>} | undefined)?.arguments ?? {}
        const errors: string[] = []
        if (!turnCalls.some(call => call.status === 200)) errors.push('No successful provider response')
        const wanted = expected[scenario.id]
        if (scenario.id === 'ambiguous') {
          if (toolCall || !/\?/.test(String(outcome.message ?? ''))) errors.push('Expected clarification')
        } else if (wanted) {
          if (!categories.includes(wanted[0])) errors.push('Expected category ' + wanted[0])
          if (wanted[1] && toolCall?.name !== wanted[1]) errors.push('Expected tool ' + wanted[1])
          if (!wanted[1] && (outcome.kind !== 'answer' || !/\b(4|four)\b/i.test(String(outcome.message)))) errors.push('Expected answer of four')
          for (const [key, patterns] of Object.entries(wanted[2])) {
            if (!patterns.every(re => re.test(String(args[key] ?? '')))) errors.push('Wrong argument: ' + key)
          }
        } else errors.push('Missing expected outcome')
        const row = {
          recording: recording.file,
          errors,
          id: scenario.id,
          categories: route?.kind === 'route' ? route.categories : [],
          outcome,
          calls: turnCalls,
          prompt: turnCalls.reduce((sum, call) => sum + call.prompt, 0),
          completion: turnCalls.reduce((sum, call) => sum + call.completion, 0),
          wallMs: Date.now() - started
        }
        results.push(row)
        console.log(
          `[${row.id}] cats=${row.categories.join(',')} kind=${String(outcome['kind'])} tool=${toolCall?.name ?? '-'} model=${turnCalls.map((c) => c.model).join(',')} calls=${turnCalls.length} (${turnCalls.map((c) => c.status).join('/')}) tok=${row.prompt}+${row.completion}`
        )
        if (scenario.id !== active[active.length - 1]!.id) {
          await sleep(Number(process.env.EVAL_DELAY_MS ?? 30_000))
        }
      }

      const totalCalls = calls.length
      const prompt = calls.reduce((sum, call) => sum + call.prompt, 0)
      const completion = calls.reduce((sum, call) => sum + call.completion, 0)
      const summary = {
        model: MODEL,
        turns: active.length,
        calls: totalCalls,
        callsPerTurn: totalCalls / active.length,
        promptTokens: prompt,
        completionTokens: completion,
        avgTokensPerTurn: Math.round((prompt + completion) / active.length),
        failedCalls: calls.filter((call) => call.status >= 400).length
      }
      writeFileSync(OUT, JSON.stringify({ summary, results }, null, 2))
      expect(results.filter(r => r.errors.length).map(r => [r.id, r.errors])).toEqual([])
      console.log('SUMMARY', JSON.stringify(summary))
    }
  )
})
