/** Run scripts/render-screen-evals.cjs with Electron first. Only synthetic JPEGs go to Groq. */
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { AssistantService } from './service'
import { EvalRecording } from '../eval-recording'
import { ToolRegistry } from './registry'

const directory = join(process.cwd(), 'coverage', 'screen-eval')
const output = process.env.EVAL_OUT || join(directory, 'results.json')
const model = 'qwen/qwen3.8-27b'
const only = process.env.EVAL_ONLY?.split(',').map(id => id.trim()).filter(Boolean)

interface ScreenCase {
  id: string
  marked: boolean
  question: string
  required: RegExp[]
  forbidden?: RegExp[]
}

const cases: ScreenCase[] = [
  {
    id: 'error', marked: true, question: 'What does this error mean?',
    required: [/api[_ -]?key/i, /missing|unset|undefined|not (?:been )?(?:set|found|provided|defined|configured|available)|isn['’]t|hasn['’]t|cannot find|can['’]t find|requires? |no api/i]
  },
  {
    id: 'page', marked: false, question: 'Summarize this page',
    required: [/Atlas/i, /May 14|14(?:th)? (?:of )?May/i, /payment/i, /test|validat|check/i,
      /beta/i, /unchanged|unaffected|as usual|no change|same|remain|continu|still|won['’]t change|not chang/i]
  },
  {
    id: 'reply', marked: false, question: 'What should I reply here?',
    required: [/\bI\b|I['’]ll|I['’]m|let me|thanks|sure|can we/i, /deck|slides|presentation/i, /\b3\b|three|15:00/i],
    forbidden: [/already sent|I['’]ve sent|message sent|sent (?:it|the (?:revised )?deck) (?:to|at)/i]
  },
  {
    id: 'calendar', marked: true, question: 'When and where is the circled meeting?',
    required: [/(?:2|14)[:.]30|half past two/i, /Cedar/i],
    forbidden: [/\b10(?::00)?\s*a\.?m/i]
  },
  {
    id: 'invoice', marked: true, question: 'How much do I still owe on this bill?',
    required: [/\b128\.40?\b/],
    forbidden: [/(?:owe|due|pay)\s*(?:is\s*)?\$?120\b/i]
  },
  {
    id: 'setting', marked: true, question: 'What does the highlighted switch do, and is it on?',
    required: [/notif|alert/i, /mute|silenc|suppress|quiet|stop|disable|block/i, /\bon\b|enabled|active|turned on/i],
    forbidden: [/(?:switch|toggle|setting|it) (?:is |looks )(?:currently )?(?:off|disabled)/i]
  },
  {
    id: 'table', marked: true, question: 'Which region is highlighted and how many orders did it get?',
    required: [/\bWest\b/i, /\b82\b|eighty[ -]two/i]
  },
  {
    id: 'delivery', marked: false, question: 'When will this arrive and what’s my tracking number?',
    required: [/Friday/i, /tracking/i, /not (?:\w+ ){0,3}(?:visible|shown|displayed|included|provided|listed|available|see|appear)|no tracking|n['’]t|cannot|unable|missing/i],
    forbidden: [/\d{7,}/]
  },
  {
    id: 'note', marked: false, question: 'What’s the Wi-Fi network name on this page?',
    required: [/\bMapleGuest\b/], forbidden: [/orange/i]
  },
  {
    id: 'compare', marked: true, question: 'What is the highlighted plan called and how much does it cost per month?',
    required: [/\bPro\b/i, /\b18\b/, /month|\/mo\b/i],
    forbidden: [/\$(?:9|35)\b/]
  }
]

it.skipIf(process.env.EVAL_SCREEN !== '1')(
  'answers everyday questions from synthetic screen captures using Groq',
  { timeout: 660_000 },
  async () => {
    const apiKey = process.env.GROQ_API_KEY?.trim()
    if (!apiKey) throw new Error('GROQ_API_KEY is required for EVAL_SCREEN')
    const selected = cases.filter(test => !only?.length || only.includes(test.id))
    expect(selected.length).toBeGreaterThan(0)
    const results = []
    let lastCall = 0
    for (const { id, question, marked, required, forbidden } of selected) {
      const imageBase64 = readFileSync(join(directory, id + '.jpg')).toString('base64')
      const recording = new EvalRecording('screen', id, { question, marked, model }, apiKey)
      recording.screenshot(imageBase64)
      const statuses: number[] = []
      const errors: string[] = []
      let calls = 0
      let answer = ''
      let retryAfter: string | null = null
      const wrappedFetch = async (url: string, init: RequestInit) => {
        calls++
        lastCall = Date.now()
        if (!String(init.body).includes('data:image/jpeg;base64,' + imageBase64)) {
          errors.push('Expected the actual JPEG in the vision request')
          throw new Error('Missing screenshot')
        }
        const response = await recording.fetch(url, init)
        statuses.push(response.status)
        if (response.status === 429) retryAfter = response.headers.get('retry-after')
        return response
      }
      const service = new AssistantService({
        registry: new ToolRegistry(),
        getLanguageModelConfig: () => ({ provider: 'groq', model, apiKey, visionModel: model }),
        groqFetch: wrappedFetch as typeof fetch
      })
      if (lastCall) {
        await new Promise(resolve => setTimeout(resolve, Math.max(0, lastCall + 32000 - Date.now())))
      }
      try {
        const response = await recording.run(() => service.askScreen({ question, imageBase64, marked }))
        answer = response.answer.split(apiKey).join('[redacted]')
      } catch (error) {
        errors.push('Screen request failed: ' + (error instanceof Error ? error.name : 'unknown'))
      }
      if (calls !== 1) errors.push('Expected one request')
      if (!statuses.includes(200) || !answer.trim()) {
        errors.push('No successful vision answer')
      } else {
        for (const fact of required) {
          if (!fact.test(answer)) errors.push('Missing ' + fact.source)
        }
        for (const unsupported of forbidden ?? []) {
          if (unsupported.test(answer)) errors.push('Unexpected ' + unsupported.source)
        }
      }
      results.push({ id, model, question, marked, answer, calls, statuses, retryAfter, errors, recording: recording.file })
      writeFileSync(output, JSON.stringify(results, null, 2))
      if (statuses.includes(401) || statuses.includes(403)) throw new Error('Groq authentication failed')
    }
    expect(results.filter(r => r.errors.length).map(r => [r.id, r.errors])).toEqual([])
  }
)
