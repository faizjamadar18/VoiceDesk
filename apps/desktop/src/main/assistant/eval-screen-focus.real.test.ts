/** Opt in with EVAL_FOCUS=1 and GROQ_API_KEY. EVAL_ONLY accepts comma-separated IDs. */
// Render the synthetic page.jpg and calendar.jpg fixtures in coverage/screen-eval before running vision cases.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { ToolRegistry } from './registry'
import { AssistantService } from './service'
import { EvalRecording } from '../eval-recording'
import { buildDefaultRegistry } from './tools'
import type { AssistantTurnContext } from './types'

const launch = 'The launch is scheduled for May 14. The team is finishing payment testing before the launch.'
const scenarios = [
  {
    id: 'summary', question: 'summarize this', reply: launch,
    required: [/May 14|14(?:th)? (?:of )?May/i, /payment/i, /test/i]
  },
  {
    id: 'shorter', question: 'make this shorter',
    reply: 'I wanted to let everyone know that the meeting is scheduled to take place at 2:30 PM in Room Cedar. Please make a note of the time and location.',
    required: [/2:30\s*p\.?m\.?|14:30/i, /Cedar/i]
  },
  {
    id: 'selection', question: 'summarize this', reply: launch,
    selection: 'Delivery has been confirmed for Friday. The courier will bring the package to the front desk.',
    required: [/Friday/i, /deliver|package|courier/i], forbidden: /payment|May 14|launch/i
  },
  {
    id: 'explicit', question: 'What is the capital of France?', reply: launch,
    required: [/Paris/i], forbidden: /payment|May 14|launch/i
  },
  { id: 'page', question: 'summarize this page', required: [/May 14|14(?:th)? (?:of )?May/i, /payment/i, /beta/i] },
  {
    id: 'marked', question: 'When and where is the circled meeting?', reply: launch,
    required: [/Cedar/i, /2:30|14:30/], forbidden: /launch|payment|May 14/i
  }
]

it.skipIf(process.env.EVAL_FOCUS !== '1')(
  'resolves assistant panel references, selected text and screen requests with Groq',
  { timeout: 600_000 },
  async () => {
    const apiKey = process.env.GROQ_API_KEY?.trim()
    if (!apiKey) throw new Error('GROQ_API_KEY is required for EVAL_FOCUS')
    const only = process.env.EVAL_ONLY?.split(',').map(id => id.trim()).filter(Boolean)
    const dir = join(process.cwd(), 'coverage', 'screen-eval')
    mkdirSync(dir, { recursive: true })
    const output = join(dir, `focus-${Date.now()}.json`)
    const results = []
    for (const scenario of scenarios) {
      if (only?.length && !only.includes(scenario.id)) continue
      if (results.length) await new Promise(resolve => setTimeout(resolve, 35_000))
      const statuses: number[] = []
      const issues: string[] = []
      let route: string | undefined
      const wrappedFetch = async (url: Parameters<typeof fetch>[0], init?: RequestInit) => {
        const response = await recording.fetch(url, init)
        if (response.ok && statuses.length === 0) {
          route = (await response.clone().json()).choices?.[0]?.message?.content
        }
        statuses.push(response.status)
        return response
      }
      const model = 'qwen/qwen3.8-27b'
      const registry = new ToolRegistry()
      for (const spec of buildDefaultRegistry().specs()) {
        registry.register({
          spec,
          run() { throw new Error('Evaluation cannot execute actions') }
        })
      }
      const service = new AssistantService({
        registry,
        getLanguageModelConfig: () => ({ provider: 'groq', model, apiKey, visionModel: model }),
        groqFetch: wrappedFetch as typeof fetch
      })
      const { id, question, selection, reply } = scenario
      const context: AssistantTurnContext = selection || !reply ? {} : { panelReply: reply }
      const marked = id === 'marked'
      const imageBase64 = marked || id === 'page'
        ? readFileSync(join(dir, marked ? 'calendar.jpg' : 'page.jpg')).toString('base64')
        : undefined
      if (marked && imageBase64) context.images = [{ imageBase64, mimeType: 'image/jpeg' }]
      const recording = new EvalRecording(
        'screen-focus',
        id,
        { question, selection, panelReply: context.panelReply, marked, model },
        apiKey
      )
      if (imageBase64) recording.screenshot(imageBase64)
      const response = await service.act(question, selection ?? null, context).catch((error) => {
        recording.fail(error)
        throw error
      })
      recording.step('act', response)
      const { action, message } = response
      let screenAnswer: string | undefined
      if (imageBase64 && action === 'look_at_screen' && statuses.includes(200)) {
        await new Promise(resolve => setTimeout(resolve, 35_000))
        screenAnswer = (await recording.run(() => service.askScreen({ question, imageBase64, marked }))).answer
      } else {
        recording.finish(response)
      }
      if (statuses.some(status => status !== 200)) issues.push('Provider request failed')
      if (!statuses.includes(200)) issues.push('No successful Groq request')
      if (id === 'page') {
        if (action !== 'look_at_screen') issues.push('Expected screen request')
      } else if (marked) {
        if (action !== 'answer' && action !== 'look_at_screen') issues.push('Expected a visual answer')
      } else {
        if (action !== 'answer') issues.push('Expected an answer')
        if (id === 'shorter' && reply && (message ?? '').length >= reply.length) {
          issues.push('Reply was not shortened')
        }
      }
      const answer = action === 'look_at_screen' ? screenAnswer : message
      for (const pattern of scenario.required) {
        if (!pattern.test(answer ?? '')) issues.push('Missing ' + pattern.source)
      }
      if (scenario.forbidden?.test(answer ?? '')) issues.push('Unrelated panel content')
      results.push({ id, question, route, action, message, screenAnswer, statuses, issues, recording: recording.file })
      writeFileSync(output, JSON.stringify(results, null, 2))
      if (statuses.includes(401) || statuses.includes(403)) throw new Error('Groq authentication failed')
    }
    expect(results.length).toBeGreaterThan(0)
    expect(results.filter(r => r.issues.length).map(r => [r.id, r.issues])).toEqual([])
  }
)
