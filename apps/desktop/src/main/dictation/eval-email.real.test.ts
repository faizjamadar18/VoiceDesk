/** Opt in with EVAL_EMAIL=1 and GROQ_API_KEY. Only synthetic email text is sent. */
import { writeFileSync } from 'node:fs'
import { EvalRecording } from '../eval-recording'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { getStructureForPreset } from '../../shared/dictation'
import { getDefaultLanguageModel } from '../../shared/types'
import { GroqTranscriptPolisher, sanitizePolishOutput } from './llm-polish'
import { polishTranscript } from './polish'

const model = process.env.EVAL_MODEL?.trim() || getDefaultLanguageModel('groq')
const output = process.env.EVAL_OUT || join(tmpdir(), 'eval-email.json')
const scenarios = [
  {
    id: 'warm',
    input: 'Hi Maya, great news, our proposal was approved. I look forward to working with you. Best, Alex',
    greeting: 'Hi Maya,',
    facts: [/great news/i, /proposal/i, /approv/i, /look(?:ing)? forward/i, /work(?:ing)? with you/i]
  },
  {
    id: 'request',
    input: 'Hi Ana Maria, could you please send the revised budget by Thursday no wait Friday?',
    greeting: 'Hi Ana Maria,',
    facts: [/send|share/i, /revised|updated/i, /budget/i, /\bby Friday\b/i, /\?$/]
  },
  {
    id: 'invoice',
    input: 'Please do not pay invoice 4832 until Monday.',
    greeting: '',
    facts: [/do not|don['’]t|must not|hold off|wait until/i, /pay/i, /invoice/i, /\b4832\b/, /until Monday|before Monday/i]
  }
]

it.skipIf(process.env.EVAL_EMAIL !== '1')(
  'formats dictated emails across all presets and both AI cleanup modes',
  { timeout: 300_000 },
  async () => {
    const apiKey = process.env.GROQ_API_KEY?.trim()
    if (!apiKey) throw new Error('GROQ_API_KEY is required for EVAL_EMAIL')
    const results = []
    let lastCall = 0
    for (const { id, input, greeting, facts } of scenarios) {
      for (const preset of ['formal', 'casual', 'excited'] as const) {
        const structure = getStructureForPreset(preset)
        for (const style of ['light', 'polished'] as const) {
          const recording = new EvalRecording('dictation-email', id, { input, preset, style, model }, apiKey)
          const statuses: number[] = []
          const errors: string[] = []
          let raw = ''
          let calls = 0
          const polisher = new GroqTranscriptPolisher({
            getConfig: () => ({ provider: 'groq', model, apiKey }),
            fetch: async (url, init) => {
              calls++
              lastCall = Date.now()
              const response = await recording.fetch(url, init)
              statuses.push(response.status)
              if (response.ok) {
                const data = await response.clone().json()
                raw = data.choices?.[0]?.message?.content ?? ''
              }
              return response
            }
          })
          if (lastCall) {
            await new Promise(resolve => setTimeout(resolve, Math.max(0, lastCall + 3000 - Date.now())))
          }
          const options = { contextType: 'email' as const, style, structure }
          const draft = await polisher.polish({ ...options, text: input })
          const final = polishTranscript(draft, options)
          recording.step('draft', draft)
          recording.finish(final)
          if (calls !== 1) errors.push('Expected exactly one request')
          if (!statuses.includes(200) || !raw.trim()) {
            errors.push('Provider failed or returned an empty response')
          } else {
            if (sanitizePolishOutput(raw, input) === null) errors.push('Model output rejected')
            for (const fact of facts) {
              if (!fact.test(final)) errors.push('Missing ' + fact.source)
            }
            if (greeting) {
              const prefix = greeting + (preset === 'casual' ? ' ' : '\n\n')
              if (!final.startsWith(prefix) || !/^\S/.test(final.slice(prefix.length))) {
                errors.push('Incorrect greeting or spacing')
              }
            } else if (/^(hi|hello|hey|dear|good morning|good afternoon)\b/i.test(final)) {
              errors.push('Invented greeting')
            }
            if (id === 'warm') {
              if (!/\n\nBest,\nAlex$/.test(final)) errors.push('Incorrect closing or signature')
              if (preset === 'excited' && !final.includes('!')) errors.push('Missing enthusiasm')
            } else {
              if (/\b(?:best|regards|sincerely|thanks|thank you|cheers)\b/i.test(final)) {
                errors.push('Invented closing')
              }
              if (id === 'invoice' && !/Monday[.]?$/i.test(final)) errors.push('Unexpected trailing text')
            }
            if (id === 'request' && /Thursday|no wait/i.test(final)) errors.push('Unresolved correction')
            if ((id !== 'warm' || preset !== 'excited') && final.includes('!')) {
              errors.push('Unwanted exclamation')
            }
          }
          results.push({ id, model, recording: recording.file, style, preset, input, raw, draft, final, statuses, calls, errors })
          writeFileSync(output, JSON.stringify(results, null, 2))
          if (statuses.includes(401) || statuses.includes(403)) throw new Error('Groq authentication failed')
        }
      }
    }
    expect(results.filter(r => r.errors.length).map(r => [r.id, r.style, r.preset, r.errors])).toEqual([])
  }
)
