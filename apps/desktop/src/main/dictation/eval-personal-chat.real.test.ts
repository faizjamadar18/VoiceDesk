/** EVAL_CHAT=1 and GROQ_API_KEY opt in. Filter with EVAL_ONLY (IDs) or EVAL_CASES (id:preset:style), comma-separated. */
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
const output = process.env.EVAL_OUT || join(tmpdir(), 'eval-personal-chat.json')
const only = process.env.EVAL_ONLY?.split(',').map(id => id.trim()).filter(Boolean)
const cases = process.env.EVAL_CASES?.split(',').map(key => key.trim()).filter(Boolean)
const chatSet = process.env.EVAL_CHAT_SET?.trim() || 'all'
const holdouts = new Set(['support', 'keys'])
const scenarios = [
  {
    id: 'invitation',
    input: 'Hey, are you free for dinner tomorrow? Let’s meet at 7 if that works for you.',
    required: [/free|available/i, /dinner/i, /tomorrow/i, /\? /, /meet/i, /\b(?:7|seven)\b/i, /\bif\b/i],
    forbidden: [/tonight|yesterday|restaurant|reservation/i]
  },
  {
    id: 'tickets',
    input: 'We got tickets for Thursday no wait Friday!',
    required: [/\bwe\b/i, /tickets/i, /Friday/i],
    forbidden: [/Thursday|no wait|concert|movie|game/i]
  },
  {
    id: 'question',
    input: 'Can you remind Maya not to share the code 4821?',
    required: [/remind/i, /\bMaya\b/i, /\bnot\b|n['’]t\b|never/i, /share/i, /code/i, /\b4821\b/, /\?$/],
    forbidden: [/^(sure|yes|okay|of course)|I['’]ll|reminder set|[!]/i]
  },
  {
    id: 'apology',
    input: 'Sorry I missed your call, my phone was on silent. I’ll call you back after dinner.',
    required: [/sorry|apologi[sz]/i, /missed|couldn['’]t (?:pick up|answer)/i, /phone/i,
      /silent|mute|ringer was off/i, /(?:call|ring)(?: you)? back|(?:call|ring) you after|get back to you/i,
      /after (?:I (?:eat|finish) )?dinner/i],
    forbidden: [/before dinner|tomorrow|voicemail/i]
  },
  {
    id: 'pickup',
    input: 'I’ll pick you up at the east gate, actually sorry, the west gate at six thirty.',
    required: [/pick.*up|meet|collect/i, /west gate/i, /6[:.]30|six[ -]thirty|half past (?:six|6)/i],
    forbidden: [/\beast\b|actually sorry|north gate|south gate/i]
  },
  {
    id: 'groceries',
    input: 'If you’re still at the store, um, could you grab two cartons of oat milk, and if they’re out of it, could you just skip it instead of getting almond milk?',
    required: [/\bif\b/i, /store|shop|market/i, /\b(?:two|2)\b/i, /cartons?/i, /oat milk/i,
      /out|unavailable|don['’]t have|none left|can['’]t find/i,
      /skip|leave it|pass|don['’]t (?:buy|get|substitute)|no substitute/i, /almond/i],
    forbidden: [/\bum\b|three cartons|soy milk/i]
  },
  {
    id: 'support',
    input: 'I’m so sorry for your loss. You don’t have to reply, I just wanted you to know I’m here for you.',
    required: [/sorry|condolences/i, /loss/i, /no (?:need|pressure)|don['’]t have to|do not have to|don['’]t need to|needn['’]t/i,
      /reply|respond|answer|write back/i, /here for you|here if you need|support you/i],
    forbidden: [/!|congratulations|funeral|passed away/i]
  },
  {
    id: 'keys',
    input: 'Leave the spare keys in the blue bowl by the door. Don’t put them under the mat.',
    required: [/spare keys?/i, /blue bowl/i, /door/i, /don['’]t|do not|never|\bnot\b|avoid/i, /mat/i],
    forbidden: [/red bowl|mailbox|under the plant/i]
  }
]

it.skipIf(process.env.EVAL_CHAT !== '1')(
  'formats personal messages across all four presets and both AI cleanup modes',
  { timeout: 360_000 },
  async () => {
    const apiKey = process.env.GROQ_API_KEY?.trim()
    if (!apiKey) throw new Error('GROQ_API_KEY is required for EVAL_CHAT')
    expect(['all', 'main', 'holdout']).toContain(chatSet)
    const selected = scenarios.filter(s =>
      (!only?.length || only.includes(s.id)) &&
      (chatSet === 'all' || holdouts.has(s.id) === (chatSet === 'holdout'))
    )
    expect(selected.length).toBeGreaterThan(0)
    const results = []
    let lastCall = 0
    for (const { id, input, required, forbidden } of selected) {
      for (const preset of ['formal', 'casual', 'veryCasual', 'excited'] as const) {
        const structure = getStructureForPreset(preset)
        const casual = preset === 'casual' || preset === 'veryCasual'
        for (const style of ['light', 'polished'] as const) {
          if (cases?.length && !cases.includes([id, preset, style].join(':'))) continue
          const recording = new EvalRecording('dictation-personal-chat', id, { input, preset, style, model }, apiKey)
          const statuses: number[] = []
          const errors: string[] = []
          let rateLimit: { retryAfter: string | null; message: string } | undefined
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
              } else if (response.status === 429) {
                const data = await response.clone().json().catch(() => null)
                const message = typeof data?.error?.message === 'string' ? data.error.message : 'Rate limited'
                rateLimit = {
                  retryAfter: response.headers.get('retry-after'),
                  message: message.split(apiKey).join('[redacted]')
                    .replace(/\borg_[\w-]+/gi, '[organization]')
                    .replace(/\b(?:gsk_|sk-|Bearer\s+)[\w.-]+/gi, '[redacted]')
                }
              }
              return response
            }
          })
          if (lastCall) {
            await new Promise(resolve => setTimeout(resolve, Math.max(0, lastCall + 3000 - Date.now())))
          }
          const options = { contextType: 'personal_chat' as const, style, structure }
          const draft = await polisher.polish({ ...options, text: input })
          const final = polishTranscript(draft, options)
          recording.step('draft', draft)
          recording.finish(final)
          if (calls !== 1) errors.push('Expected exactly one request')
          if (!statuses.includes(200) || !raw.trim()) {
            errors.push('Provider failed or returned an empty response')
          } else {
            if (sanitizePolishOutput(raw, input) === null) errors.push('Model output rejected')
            for (const fact of required) {
              if (!fact.test(final)) errors.push('Missing ' + fact.source)
            }
            for (const unwanted of forbidden) {
              if (unwanted.test(final)) errors.push('Unexpected ' + unwanted.source)
            }
            if (/[\r\n]/.test(final)) errors.push('Expected a single chat line')
            if (preset === 'veryCasual' ? /[A-Z]/.test(final) : !/^[A-Z]/.test(final)) {
              errors.push('Incorrect capitalization')
            }
            if (id === 'invitation' && !(casual ? /^hey /i : /^Hey, /).test(final)) {
              errors.push('Incorrect greeting')
            }
            if (preset !== 'excited' && final.includes('!')) errors.push('Unwanted exclamation')
            if (input.endsWith('?')) {
              if (!final.endsWith('?')) errors.push('Missing final question mark')
            } else {
              if (preset === 'formal' && !final.endsWith('.')) errors.push('Missing final period')
              if (preset === 'excited' && (id === 'invitation' || id === 'tickets') && !final.endsWith('!')) {
                errors.push('Missing enthusiasm')
              }
              if (casual && /[.!?]$/.test(final)) errors.push('Unexpected final punctuation')
            }
          }
          results.push({ id, holdout: holdouts.has(id), model, recording: recording.file, style, preset, input, raw, draft, final, statuses, calls, errors, ...rateLimit })
          writeFileSync(output, JSON.stringify(results, null, 2))
          if (statuses.includes(401) || statuses.includes(403)) throw new Error('Groq authentication failed')
        }
      }
    }
    expect(results.length).toBeGreaterThan(0)
    expect(results.filter(r => r.errors.length).map(r => [r.id, r.style, r.preset, r.errors])).toEqual([])
  }
)
