/** EVAL_AGENT_VOICE=1 and GROQ_API_KEY opt in. EVAL_ONLY accepts comma-separated IDs.
 * Render warning.jpg and calendar.jpg in coverage/screen-eval before running vision cases. */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { EvalRecording } from '../eval-recording'
import { GroqClient } from './groq'
import { ToolRegistry } from './registry'
import { AssistantService } from './service'

const cases = [
  { id: 'read', question: 'When is the launch according to the release notes in Notion?' },
  { id: 'warning', question: 'What’s the warning here?', image: 'warning.jpg', marked: false },
  { id: 'calendar', question: 'When and where is the circled meeting?', image: 'calendar.jpg', marked: true },
  { id: 'technical', question: 'Why does my terminal say “Cannot find module src/lib/config.ts”? Explain the error.' },
  { id: 'verbatim', question: 'Read this path word for word: src/main/index.ts' }
]

const pathPattern = /(?:[a-z]:[\\/]|(?:[\w.-]+[\\/]){2}|\b[\w.-]+\.(?:tsx?|jsx?)\b)/i
const leakedMarker = /(?:<\/?(?:spoken|display|speech|written|answer)[^>]*>|\[(?:spoken|display|speech|written|answer)\]|["']?spokenResponse["']?\s*:)/i

it.skipIf(process.env.EVAL_AGENT_VOICE !== '1')(
  'keeps useful detail on screen and speaks a natural answer without extra requests',
  { timeout: 420_000 },
  async () => {
    const apiKey = process.env.GROQ_API_KEY?.trim()
    if (!apiKey) throw new Error('GROQ_API_KEY is required for EVAL_AGENT_VOICE')
    const only = process.env.EVAL_ONLY?.split(',').map(id => id.trim()).filter(Boolean)
    const model = 'qwen/qwen3.8-27b'
    const dir = join(process.cwd(), 'coverage', 'screen-eval')
    mkdirSync(dir, { recursive: true })
    const output = join(dir, 'voice-' + Date.now() + '.json')
    const results = []
    for (const { id, question, image, marked } of cases) {
      if (only?.length && !only.includes(id)) continue
      if (results.length) await new Promise(resolve => setTimeout(resolve, 30_000))
      const recording = new EvalRecording('agent-voice', id, { question, model, image, marked }, apiKey)
      const statuses: number[] = []
      const bodies: string[] = []
      const request = recording.fetch as typeof fetch
      const groqFetch = (async (url: Parameters<typeof fetch>[0], init?: RequestInit) => {
        const response = await request(url, init)
        statuses.push(response.status)
        if (response.ok) {
          const json = await response.clone().json()
          bodies.push(json.choices?.[0]?.message?.content ?? '')
        }
        return response
      }) as typeof fetch
      const registry = new ToolRegistry()
      if (id === 'read') {
        registry.register({
          spec: {
            name: 'notion_read_page',
            description: 'read',
            parameters: { type: 'object', properties: {}, required: [] },
            risk: 'read',
            requiresConfirmation: false
          },
          run: () => ({
            status: 'ok',
            action: 'notion_read_page',
            message: 'Release notes: Launch on Friday. Checklist: https://example.com/launch/release-checklist'
          })
        })
      }
      const service = id === 'read'
        ? new AssistantService({
            registry,
            planner: { plan: async () => ({ kind: 'tool', call: { name: 'notion_read_page', arguments: {} } }) },
            client: new GroqClient(apiKey, { model, fetch: groqFetch })
          })
        : new AssistantService({
            registry,
            getLanguageModelConfig: () => ({ provider: 'groq', model, visionModel: model, apiKey }),
            groqFetch
          })
      const issues: string[] = []
      let shown = ''
      let spoken = ''
      try {
        const response = await recording.run(async () => {
          if (!image) return service.act(question)
          const imageBase64 = readFileSync(join(dir, image)).toString('base64')
          recording.screenshot(imageBase64)
          return service.askScreen({ question, imageBase64, marked: marked === true })
        })
        shown = ('answer' in response ? response.answer : response.message)?.trim() ?? ''
        const explicit = 'spokenResponse' in response && typeof response.spokenResponse === 'string'
          ? response.spokenResponse.trim() : ''
        spoken = explicit || shown
        if (!shown) issues.push('Missing written answer')
        if (!explicit) issues.push('Missing explicit spokenResponse')
        if ([shown, spoken].some(text => leakedMarker.test(text) || /⟦VOICE⟧|LIVE_RESPONSE/i.test(text))) {
          issues.push('Response marker leaked')
        }
        if (id === 'read') {
          if (![shown, spoken].every(text => /\bFriday\b/i.test(text))) issues.push('Missing Friday launch date')
          if (/https?:|example\.com|release-checklist/i.test(spoken)) issues.push('Speech read a URL')
        }
        if (id === 'warning') {
          if (!/\b[\w.-]+\.(?:tsx?|jsx?)\b/i.test(shown)) issues.push('Missing warning filename')
          if (!/dynamic|lazy|on demand/i.test(spoken) || !/static|direct|already imported|regular import/i.test(spoken)) {
            issues.push('Speech missed the dynamic and static import conflict')
          }
        }
        if (id === 'technical' && !/config\.ts/i.test(shown)) issues.push('Missing config.ts')
        if ((id === 'warning' || id === 'technical') && pathPattern.test(spoken)) issues.push('Speech read a path')
        if (id === 'calendar') {
          for (const text of [shown, spoken]) {
            if (!/Cedar/i.test(text) || !/2:30|14:30|two[ -]thirty/i.test(text)) issues.push('Missing meeting details')
          }
        }
        if (id === 'verbatim' && (![shown, spoken].every(text => text.includes('src/main/index.ts')))) {
          issues.push('Verbatim path changed')
        }
      } catch {
        issues.push('Assistant request failed. See recording.')
      }
      const expected = image || id === 'read' ? 1 : 2
      if (statuses.length !== expected || statuses.some(status => status !== 200)) issues.push('Unexpected request count or status')
      if (bodies.length !== expected || bodies.some(body => !body.trim())) issues.push('Missing model response body')
      results.push({ id, question, model, recording: recording.file, statuses, bodies, shown, spoken, issues })
      writeFileSync(output, JSON.stringify(results, null, 2))
      console.log(id, statuses, issues, output)
      if (statuses.includes(401) || statuses.includes(403)) throw new Error('Groq authentication failed')
    }
    expect(results.length).toBeGreaterThan(0)
    expect(results.filter(row => row.issues.length).map(row => [row.id, row.issues])).toEqual([])
  }
)
