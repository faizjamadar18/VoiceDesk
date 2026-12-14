import { describe, expect, it } from 'vitest'
import { getStructureForPreset } from '../../shared/dictation'
import { GroqTranscriptPolisher } from './llm-polish'
import { polishTranscript } from './polish'

describe('email dictation layout', () => {
  it('retains a dictated question mark when casual email cleanup drops it', async () => {
    const text = 'Hi Ana Maria, can you send it?'
    const polisher = new GroqTranscriptPolisher({
      apiKey: 'test',
      fetch: async () => new Response(JSON.stringify({
        choices: [{ message: { content: 'Hi Ana Maria, can you send it' } }]
      }))
    })
    const options = {
      contextType: 'email',
      style: 'light',
      structure: getStructureForPreset('casual')
    } as const
    const draft = await polisher.polish({ ...options, text })
    expect(polishTranscript(draft, options)).toBe(text)
  })

  it('keeps a sentence beginning with Thanks in the body of a formal email', () => {
    const text = 'Please check the draft. Thanks, I appreciate it.'
    expect(polishTranscript(text, {
      contextType: 'email',
      style: 'light',
      structure: getStructureForPreset('formal')
    })).toBe(text)
  })

  it('keeps the original case, punctuation and inline greeting when polishing is off', () => {
    const text = 'hi Maya, great news! best, Alex'
    expect(polishTranscript(text, {
      contextType: 'email',
      style: 'none',
      structure: getStructureForPreset('formal')
    })).toBe(text)
  })

  const examples = {
    formal: 'Hi Ana Maria,\n\nGreat news.\nThe launch is on Friday.\n\nBest,\nAlex',
    casual: 'Hi Ana Maria, great news.\nThe launch is on Friday.\n\nBest,\nAlex',
    excited: 'Hi Ana Maria,\n\nGreat news!\nThe launch is on Friday.\n\nBest,\nAlex'
  }

  for (const preset of ['formal', 'casual', 'excited'] as const) {
    it('preserves the ' + preset + ' greeting, body lines and signature when pasting', async () => {
      const content = examples[preset]
      const polisher = new GroqTranscriptPolisher({
        apiKey: 'test',
        fetch: async () => new Response(JSON.stringify({ choices: [{ message: { content } }] }))
      })
      const options = {
        contextType: 'email',
        style: 'light',
        structure: getStructureForPreset(preset)
      } as const
      const draft = await polisher.polish({
        ...options,
        text: 'Hi Ana Maria, great news. The launch is on Friday. Best, Alex'
      })
      expect(polishTranscript(draft, options)).toBe(content)
    })
  }
})
