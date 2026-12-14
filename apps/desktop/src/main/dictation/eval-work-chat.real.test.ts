/** EVAL_WORK_CHAT=1 and GROQ_API_KEY opt in. EVAL_ONLY accepts IDs, EVAL_CASES accepts id:preset:style. */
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
const output = process.env.EVAL_OUT || join(tmpdir(), 'eval-work-chat.json')
const only = process.env.EVAL_ONLY?.split(',').map(id => id.trim()).filter(Boolean)
const cases = process.env.EVAL_CASES?.split(',').map(id => id.trim()).filter(Boolean)

const previews = {
  formal: "Hey, if you have time, let's talk about the project updates.",
  casual: "Hey, if you have time let's talk about the project updates",
  excited: "Hey, if you have time, let's talk about the project updates!"
}

const scenarios = [
  { id: 'ui', input: previews.formal, required: [], forbidden: [] },
  {
    id: 'meeting',
    input: 'Move the design review to Tuesday, sorry, Wednesday at 3:30 PM.',
    required: [/move|reschedul|shift/i, /design review/i, /Wednesday/i,
      /(?:3[:.]30\s*p\.?m\.?|15:30|three thirty (?:pm|in the afternoon))/i],
    forbidden: [/Tuesday|sorry|Thursday/i]
  },
  {
    id: 'blocker',
    input: 'Please do not release the update until PR #4182 is merged.',
    required: [/do not|don['’]t|must not|hold|wait|block/i, /release|ship|deploy/i,
      /(?:PR|pull request)\s*#?4182\b/i, /until|before|pending/i, /merg/i],
    forbidden: [/already merged|has been released|!/i]
  },
  {
    id: 'achievement',
    input: 'Great work team, we closed 24 support tickets today!',
    required: [/great|nice|excellent|well done|amazing|awesome|good|fantastic/i, /team/i,
      /closed|resolved|cleared/i, /\b24\b|twenty[ -]four/i, /support tickets/i, /today/i],
    forbidden: [/yesterday|tomorrow|this week/i]
  },
  {
    // Reserved for verification after any prompt changes.
    id: 'holdout',
    input: 'Rina, if the client approves the estimate, could you share it with finance before lunch?',
    required: [/\bRina\b/i, /\bif\b|provided|assuming/i, /client/i, /approv|signs? off/i,
      /estimate/i, /share|send|forward/i, /finance/i, /before lunch/i, /\?$/],
    forbidden: [/after lunch|already sent|^(sure|yes|okay|of course)|I['’]ll|!/i]
  }
]

it.skipIf(process.env.EVAL_WORK_CHAT !== '1')(
  'formats work messages across three styles and both AI polishing modes',
  { timeout: 360_000 },
  async () => {
    const apiKey = process.env.GROQ_API_KEY?.trim()
    if (!apiKey) throw new Error('GROQ_API_KEY is required for EVAL_WORK_CHAT')
    const results = []
    let lastCall = 0
    for (const { id, input, required, forbidden } of scenarios) {
      if (only?.length && !only.includes(id)) continue
      for (const preset of ['formal', 'casual', 'excited'] as const) {
        const structure = getStructureForPreset(preset)
        for (const style of ['light', 'polished'] as const) {
          if (cases?.length && !cases.includes([id, preset, style].join(':'))) continue
          const recording = new EvalRecording('dictation-work-chat', id, { input, preset, style, model }, apiKey)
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
          const options = { contextType: 'work_chat' as const, style, structure }
          const draft = await polisher.polish({ ...options, text: input })
          const final = polishTranscript(draft, options)
          recording.step('draft', draft)
          recording.finish(final)
          if (calls !== 1) errors.push('Expected exactly one request')
          if (!statuses.includes(200) || !raw.trim()) {
            errors.push('Provider failed or returned empty content')
          } else {
            if (sanitizePolishOutput(raw, input, 'work_chat') === null) errors.push('Model output rejected')
            if (id === 'ui' && final.replace(/’/g, "'") !== previews[preset]) {
              errors.push('Does not match the VoiceOS preview')
            }
            for (const fact of required) {
              if (!fact.test(final)) errors.push('Missing ' + fact.source)
            }
            for (const unwanted of forbidden) {
              if (unwanted.test(final)) errors.push('Unexpected ' + unwanted.source)
            }
            if (/[\r\n]/.test(final)) errors.push('Expected a single chat line')
            if (!/^[A-Z]/.test(final)) errors.push('Incorrect capitalization')
            if (preset !== 'excited' && final.includes('!')) errors.push('Unwanted exclamation')
            if (!input.endsWith('?')) {
              if (preset === 'formal' && !final.endsWith('.')) errors.push('Missing final period')
              if (preset === 'casual' && /[.!?]$/.test(final)) errors.push('Unexpected final punctuation')
              if (preset === 'excited' && id === 'achievement' && !final.endsWith('!')) {
                errors.push('Missing enthusiasm')
              }
            }
          }
          results.push({ id, preset, style, input, model, recording: recording.file, raw, draft, final, statuses, calls, errors })
          writeFileSync(output, JSON.stringify(results, null, 2))
          if (statuses.includes(401) || statuses.includes(403)) throw new Error('Groq authentication failed')
        }
      }
    }
    expect(results.length).toBeGreaterThan(0)
    expect(results.filter(r => r.errors.length).map(r => [r.id, r.preset, r.style, r.errors])).toEqual([])
  }
)
