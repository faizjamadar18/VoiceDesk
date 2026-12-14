/** EVAL_OTHER=1 and GROQ_API_KEY opt in. Filter by EVAL_ONLY (IDs) or EVAL_CASES (id:preset:style). */
import { writeFileSync } from 'node:fs'
import { EvalRecording } from '../eval-recording'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { DEFAULT_DICTATION_SETTINGS, getStructureForPreset } from '../../shared/dictation'
import { getDefaultLanguageModel } from '../../shared/types'
import { GroqTranscriptPolisher, sanitizePolishOutput } from './llm-polish'
import { polishTranscript } from './polish'
import { resolveWritingContextForSettings } from './window-context'

const model = process.env.EVAL_MODEL?.trim() || getDefaultLanguageModel('groq')
const output = process.env.EVAL_OUT || join(tmpdir(), 'eval-other.json')
const only = process.env.EVAL_ONLY?.split(',').map(id => id.trim()).filter(Boolean)
const cases = process.env.EVAL_CASES?.split(',').map(id => id.trim()).filter(Boolean)

const previews = {
  formal: 'The new coffee shop downtown is really good, and the pastries are great too.',
  casual: 'The new coffee shop downtown is really good and the pastries are great too.',
  excited: 'The new coffee shop downtown is really good, and the pastries are great too!'
}

const scenarios = [
  { id: 'ui', appName: 'Text Editor', input: previews.formal, required: [], forbidden: [] },
  {
    id: 'ai', appName: 'ChatGPT',
    input: 'Could you summarize this document in three bullet points without including any names?',
    required: [/summari[sz]|sum up|condense/i, /document/i, /\b(?:three|3)\b/i, /bullet/i,
      /without|omit|exclud|no names|leave out|do not|don['’]t/i, /name/i, /\?$/],
    forbidden: [/^(sure|yes|of course|here|please upload)|\n[-*]|four bullet/i]
  },
  {
    id: 'code', appName: 'Visual Studio Code',
    input: 'Do not change the MAX_RETRIES constant until the migration is complete.',
    required: [/do not|don['’]t|must not|avoid|leave|keep/i, /MAX_RETRIES/, /migration/i,
      /until|before|pending/i, /complet|finish|done|over/i],
    forbidden: [/already complete|set (?:it|MAX_RETRIES) to|!/i]
  },
  {
    id: 'note', appName: 'Notepad',
    input: 'The dentist appointment is on Monday, sorry, Wednesday at 4:15 PM.',
    required: [/dentist|dental/i, /Wednesday/i, /4[:.]15\s*p\.?m\.?|16:15|four fifteen (?:pm|in the afternoon)/i],
    forbidden: [/Monday|sorry|Tuesday|tomorrow|!/i]
  },
  {
    id: 'holdout', appName: 'Trail Journal',
    input: 'The sunrise hike was amazing and we spotted two deer by the lake.',
    required: [/sunrise/i, /hik|trek/i, /amazing|incredible|wonderful|fantastic|stunning|beautiful|spectacular/i,
      /\b(?:two|2)\b/i, /deer/i, /lake/i],
    forbidden: [/sunset|river|three deer|yesterday/i]
  },
  {
    id: 'fresh', appName: 'Product Reviews',
    input: 'I love how this portable charger keeps my phone running for two full days.',
    required: [/love|amazing|fantastic|great|impressed|excellent|brilliant/i,
      /portable charger|power bank/i, /phone/i, /\b(?:two|2) full days\b|\b48 hours\b/i],
    forbidden: [/three days|laptop|tablet|week/i]
  }
]

it.skipIf(process.env.EVAL_OTHER !== '1')(
  'resolves unpinned destinations to Other and formats each preset in both AI modes',
  { timeout: 300_000 },
  async () => {
    const apiKey = process.env.GROQ_API_KEY?.trim()
    if (!apiKey) throw new Error('GROQ_API_KEY is required for EVAL_OTHER')
    const results = []
    let lastCall = 0
    for (const { id, appName, input, required, forbidden } of scenarios) {
      if (only?.length && !only.includes(id)) continue
      for (const preset of ['formal', 'casual', 'excited'] as const) {
        const structure = getStructureForPreset(preset)
        const resolved = resolveWritingContextForSettings({ appName }, {
          ...DEFAULT_DICTATION_SETTINGS,
          writingContexts: DEFAULT_DICTATION_SETTINGS.writingContexts.map(c =>
            c.type === 'other' ? { ...c, structure } : c
          )
        })
        expect(resolved.type, appName).toBe('other')
        expect(resolved.structure).toEqual(structure)
        for (const style of ['light', 'polished'] as const) {
          if (cases?.length && !cases.includes([id, preset, style].join(':'))) continue
          const recording = new EvalRecording('dictation-other', id, { input, appName, preset, style, model }, apiKey)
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
          const options = { style, contextType: resolved.type, structure: resolved.structure }
          const draft = await polisher.polish({ text: input, ...options })
          const final = polishTranscript(draft, options)
          recording.step('draft', draft)
          recording.finish(final)
          if (calls !== 1) errors.push('Expected exactly one request')
          if (!statuses.includes(200) || !raw.trim()) {
            errors.push('Provider failed or returned empty content')
          } else {
            if (sanitizePolishOutput(raw, input, resolved.type) === null) errors.push('Model output rejected')
            if (id === 'ui' && final !== previews[preset]) errors.push('Does not match the VoiceOS preview')
            for (const fact of required) {
              if (!fact.test(final)) errors.push('Missing ' + fact.source)
            }
            for (const pattern of forbidden) {
              if (pattern.test(final)) errors.push('Unexpected ' + pattern.source)
            }
            if (!/^[A-Z]/.test(final)) errors.push('Incorrect capitalization')
            if (preset !== 'excited' && final.includes('!')) errors.push('Unwanted exclamation')
            if (id !== 'ai' && preset !== 'excited' && !final.endsWith('.')) errors.push('Missing period')
            if ((id === 'holdout' || id === 'fresh') && preset === 'excited' && !final.endsWith('!')) errors.push('Missing enthusiasm')
          }
          results.push({ id, appName, model, recording: recording.file, preset, style, input, raw, draft, final, statuses, calls, errors })
          writeFileSync(output, JSON.stringify(results, null, 2))
          if (statuses.includes(401) || statuses.includes(403)) throw new Error('Groq authentication failed')
        }
      }
    }
    expect(results.length).toBeGreaterThan(0)
    expect(results.filter(r => r.errors.length).map(r => [r.id, r.preset, r.style, r.errors])).toEqual([])
  }
)
