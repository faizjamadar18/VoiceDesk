import { describe, expect, it } from 'vitest'
import { getStructureForPreset } from '../../shared/dictation'
import { GroqTranscriptPolisher } from './llm-polish'
import { polishTranscript } from './polish'

describe('personal chat formatting', () => {
  it('preserves a question mark dropped by the model in a casual message', async () => {
    const text = 'Can you call me?'
    const polisher = new GroqTranscriptPolisher({
      apiKey: 'test',
      fetch: async () => new Response(JSON.stringify({
        choices: [{ message: { content: 'Can you call me' } }]
      }))
    })
    const options = {
      style: 'light',
      contextType: 'personal_chat',
      structure: getStructureForPreset('casual')
    } as const
    const draft = await polisher.polish({ ...options, text })
    expect(polishTranscript(draft, options)).toBe(text)
  })

  const input = 'Hey, are you free for coffee tomorrow? Let’s meet at 2 if that works for you!'
  const examples = {
    formal: 'Hey, are you free for coffee tomorrow? Let’s meet at 2 if that works for you.',
    casual: 'Hey are you free for coffee tomorrow? Let’s meet at 2 if that works for you',
    veryCasual: 'hey are you free for coffee tomorrow? let’s meet at 2 if that works for you',
    excited: input
  }

  for (const preset of ['formal', 'casual', 'veryCasual', 'excited'] as const) {
    it(`keeps the greeting inline and applies ${preset} punctuation`, () => {
      expect(polishTranscript(input, {
        contextType: 'personal_chat',
        style: 'light',
        structure: getStructureForPreset(preset)
      })).toBe(examples[preset])
    })
  }

  it('leaves the message unchanged when polishing is off', () => {
    expect(polishTranscript(input, {
      contextType: 'personal_chat',
      style: 'none',
      structure: getStructureForPreset('veryCasual')
    })).toBe(input)
  })
})
