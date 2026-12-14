import { describe, expect, it } from 'vitest'
import { getStructureForPreset } from '../../shared/dictation'
import { GroqTranscriptPolisher } from './llm-polish'
import { polishTranscript } from './polish'

describe('Work Chat formatting', () => {
  it('keeps the original question mark when Casual cleanup omits it', async () => {
    const text = 'Is the build ready?'
    const polisher = new GroqTranscriptPolisher({
      apiKey: 'test',
      fetch: async () => new Response(JSON.stringify({
        choices: [{ message: { content: 'Is the build ready' } }]
      }))
    })
    const options = {
      style: 'light',
      contextType: 'work_chat',
      structure: getStructureForPreset('casual')
    } as const
    const draft = await polisher.polish({ text, ...options })
    expect(polishTranscript(draft, options)).toBe(text)
  })

  for (const preset of ['formal', 'excited'] as const) {
    it(`keeps the ${preset} greeting inline with its comma`, () => {
      const text = preset === 'formal' ? 'Hey, the project is ready.' : 'Hey, the project is ready!'
      expect(polishTranscript(text, {
        contextType: 'work_chat',
        style: 'light',
        structure: getStructureForPreset(preset)
      })).toBe(text)
    })
  }

  it('keeps the Casual greeting comma and drops the final period on a long update', () => {
    const text = 'Hey, the design team will share the final screens with everyone after the review this afternoon'
    expect(polishTranscript(text + '.', {
      contextType: 'work_chat',
      style: 'polished',
      structure: getStructureForPreset('casual')
    })).toBe(text)
  })

  it('leaves wording and punctuation alone when polishing is off', () => {
    const text = 'hey, the project is ready!'
    expect(polishTranscript(text, {
      contextType: 'work_chat',
      style: 'none',
      structure: getStructureForPreset('formal')
    })).toBe(text)
  })
})
