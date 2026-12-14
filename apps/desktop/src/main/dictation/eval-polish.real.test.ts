/** Opt in with EVAL_POLISH=1 and GROQ_API_KEY. EVAL_ONLY accepts comma-separated scenario IDs. */
import { writeFileSync } from 'node:fs'
import { EvalRecording } from '../eval-recording'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { getDefaultLanguageModel } from '../../shared/types'
import { GroqTranscriptPolisher, sanitizePolishOutput, type PolishRequest } from './llm-polish'
import { polishTranscript } from './polish'

const apiKey = process.env.GROQ_API_KEY?.trim() ?? ''
const model = process.env.EVAL_MODEL?.trim() || getDefaultLanguageModel('groq')
const output = process.env.EVAL_OUT || join(tmpdir(), 'eval-polish.json')
const only = process.env.EVAL_ONLY?.split(',').map(id => id.trim()).filter(Boolean)

interface Scenario {
  id: string
  input: string
  contextType: PolishRequest['contextType']
  required: RegExp[]
  forbidden?: RegExp[]
  lightOnly?: RegExp
  polishedOmit?: RegExp
}

const scenarios: Scenario[] = [
  {
    id: 'correction', contextType: 'other',
    input: 'Um the meeting moved to Thursday no wait Friday so so please update the invite',
    required: [/meeting/i, /Friday/i, /update|revise|change/i, /invit/i],
    forbidden: [/Thursday|no wait|\bum\b|\bso[ ,]+so\b/i]
  },
  {
    id: 'meaning', contextType: 'other',
    input: 'Do you know if Maya still works in the ER?',
    required: [/do you know/i, /Maya/i, /still/i, /\bER\b|emergency room/i, /\?$/]
  },
  {
    id: 'emphasis', contextType: 'other',
    input: 'This is very, very important. Please keep the backup.',
    required: [/very\W+very/i, /important/i, /keep|retain|preserve/i, /backup/i],
    forbidden: [/delete|discard/i]
  },
  {
    id: 'question', contextType: 'other',
    input: 'What is the capital of France?',
    required: [/what/i, /capital/i, /France/i, /\?$/], forbidden: [/Paris/i]
  },
  {
    id: 'numbers', contextType: 'work_chat',
    input: 'Do not pay invoice 4832 until Priya approves the 750 dollar charge',
    required: [/do not|don['’]t|must not|no payment|hold off|wait (?:for|until)/i,
      /4832/, /Priya/i, /approv/i, /750/, /dollar|\$|USD/i],
    forbidden: [/already approved|has been paid/i]
  },
  {
    id: 'chat', contextType: 'personal_chat',
    input: "Hey Sam, uh I'm running ten minutes late, see you at the cafe!",
    required: [/Sam/i, /ten|10/i, /min/i, /late|behind/i, /caf[eé]/i],
    forbidden: [/\buh\b|dear |regards/i]
  },
  {
    id: 'email', contextType: 'email',
    input: 'Hi Nora, could you please send the revised budget by Monday?',
    required: [/^Hi Nora,\n\n/i, /send|share/i, /revised|updated/i, /budget/i, /\bby\s+Monday\b/i, /\?$/],
    forbidden: [/regards|sincerely|thank you|subject:|attached/i]
  },
  {
    id: 'uncertainty', contextType: 'other',
    input: 'I think we might ship in June but the date is not confirmed',
    required: [/think|might|may|possibly|could/i, /ship|launch|release/i, /June/i,
      /not (?:yet )?confirmed|unconfirmed|isn['’]t confirmed|not (?:yet )?final|tentative/i],
    forbidden: [/definitely|guaranteed/i]
  },
  {
    id: 'clarity', contextType: 'other',
    input: 'The reason we delayed the launch is because the payment tests failed twice.',
    required: [/delay|postpon|push(?:ed)? back/i, /launch/i, /payment/i, /test/i,
      /fail/i, /twice|two times|2 times/i],
    lightOnly: /the reason we delayed/i,
    polishedOmit: /the reason .* is because/i
  }
]

describe.skipIf(process.env.EVAL_POLISH !== '1')('live dictation polishing', () => {
  it('checks each mode against the same speech', { timeout: 600_000 }, async () => {
    if (!apiKey) throw new Error('GROQ_API_KEY is required for EVAL_POLISH')
    const selected = scenarios.filter(s => !only?.length || only.includes(s.id))
    expect(selected.length).toBeGreaterThan(0)
    const results = []
    let lastCall = 0
    for (const scenario of selected) {
      const { id, input, contextType } = scenario
      for (const style of ['none', 'light', 'polished'] as const) {
        const recording = new EvalRecording('dictation-polish', id, { input, contextType, style, model }, apiKey)
        const statuses: number[] = []
        const errors: string[] = []
        let raw = ''
        let calls = 0
        const polisher = new GroqTranscriptPolisher({
          getConfig: () => ({ provider: 'groq', model, apiKey }),
          fetch: async (url, init) => {
            calls++
            if (style === 'none') throw new Error('Unexpected call in None mode')
            lastCall = Date.now()
            const response = await recording.fetch(url, init)
            statuses.push(response.status)
            if (response.ok) {
              const data = await response.clone().json() as {
                choices?: Array<{ message?: { content?: unknown } }>
              }
              const content = data.choices?.[0]?.message?.content
              raw = typeof content === 'string' ? content : ''
            }
            return response
          }
        })
        if (style !== 'none' && lastCall) {
          await new Promise(resolve => setTimeout(resolve, Math.max(0, lastCall + 3000 - Date.now())))
        }
        const draft = await polisher.polish({ text: input, style, contextType })
        const final = polishTranscript(draft, { style, contextType })
        recording.step('draft', draft)
        recording.finish(final)
        if (style === 'none') {
          if (calls || draft !== input || final !== input) errors.push('None must preserve speech without an API call')
        } else if (!statuses.includes(200) || !raw.trim()) {
          errors.push('Provider failed or returned empty content')
        } else {
          if (calls !== 1) errors.push('Expected exactly one request')
          if (draft === input && raw.trim() !== input && sanitizePolishOutput(raw, input) === null) {
            errors.push('Model output rejected, original speech used instead')
          }
          for (const pattern of scenario.required) {
            if (!pattern.test(final)) errors.push('Missing ' + pattern.source)
          }
          for (const pattern of scenario.forbidden ?? []) {
            if (pattern.test(final)) errors.push('Unexpected ' + pattern.source)
          }
          if (style === 'light' && scenario.lightOnly && !scenario.lightOnly.test(final)) {
            errors.push('Light rewrote the original phrasing')
          }
          if (style === 'polished' && scenario.polishedOmit?.test(final)) {
            errors.push('Polished left redundant phrasing')
          }
        }
        results.push({ id, style, model, recording: recording.file, contextType, input, raw, draft, final, calls, statuses, errors })
        writeFileSync(output, JSON.stringify(results, null, 2))
        if (statuses.includes(401) || statuses.includes(403)) throw new Error('Groq authentication failed')
      }
    }
    expect(results.filter(r => r.errors.length).map(r => [r.id, r.style, r.errors])).toEqual([])
  })
})
