import { describe, expect, it, vi } from 'vitest'
import { GroqTranscriptPolisher } from './llm-polish'
import { polishTranscript } from './polish'

describe('local dictation formatting', () => {
  for (const style of ['none', 'light', 'polished'] as const) {
    it.each([
      'Do you know the answer?',
      'Like, share and subscribe.',
      'She works in the ER.'
    ])(`${style} preserves meaningful words in "%s"`, (text) => {
      expect(polishTranscript(text, { style, contextType: 'other' })).toBe(text)
    })

    it(`${style} respects the selected capitalization behavior`, () => {
      const text = 'keep my wording.'
      expect(polishTranscript(text, { style, contextType: 'other' })).toBe(
        style === 'none' ? text : 'Keep my wording.'
      )
    })
  }
})

describe('dictation cleanup when the provider is unavailable', () => {
  for (const style of ['none', 'light', 'polished'] as const) {
    it(`${style} preserves the question and respects the request budget`, async () => {
      const fetch = vi.fn(async () => new Response(null, { status: 503 }))
      const polisher = new GroqTranscriptPolisher({ apiKey: 'test', fetch })
      const text = 'Do you know the answer?'
      const draft = await polisher.polish({ text, style, contextType: 'other' })
      expect(fetch).toHaveBeenCalledTimes(style === 'none' ? 0 : 1)
      expect(polishTranscript(draft, { style, contextType: 'other' })).toBe(text)
    })
  }
})
