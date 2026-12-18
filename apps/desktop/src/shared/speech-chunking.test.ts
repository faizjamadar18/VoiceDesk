import { describe, expect, it } from 'vitest'
import { splitSpeechChunks } from './speech-chunking'

describe('splitSpeechChunks', () => {
  it('returns an empty array for whitespace-only text and keeps very short text as one chunk', () => {
    expect(splitSpeechChunks('   \n\t ')).toEqual([])
    expect(splitSpeechChunks('All set, your meeting is ready.')).toEqual([
      'All set, your meeting is ready.'
    ])
  })

  it('splits a short ~6-word opening chunk by default for faster first audio while keeping later chunks normal size', () => {
    const text =
      'I checked your inbox and found three urgent messages waiting from Sarah about tomorrow morning review.'
    const chunks = splitSpeechChunks(text)

    expect(chunks.length).toBeGreaterThanOrEqual(2)
    expect(chunks[0]?.split(' ')).toHaveLength(6)
    expect(chunks.join(' ')).toBe(text)
    expect(chunks[1]?.split(' ').length).toBeGreaterThan(6)
  })

  it('prefers an early terminator on the opening chunk once it reaches the opening minimum width', () => {
    const text =
      'I checked your inbox. Here are three messages from Sarah waiting for your reply this afternoon.'
    const chunks = splitSpeechChunks(text)

    expect(chunks[0]).toBe('I checked your inbox.')
    expect(chunks.join(' ')).toBe(text)
  })

  it('folds a tiny trailing tail back into the previous chunk within bounds', () => {
    const text =
      'One two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen'
    const chunks = splitSpeechChunks(text)

    expect(chunks).toHaveLength(2)
    expect(chunks[0]?.split(' ')).toHaveLength(6)
    expect(chunks[1]?.split(' ')).toHaveLength(13)
    expect(chunks.join(' ')).toBe(text)
  })

  it('respects explicit word options uniformly without overriding chunk 0', () => {
    const text =
      'One two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen'
    const chunks = splitSpeechChunks(text, { targetWords: 9, maxWords: 12, minWords: 4 })

    expect(chunks[0]?.split(' ')).toHaveLength(9)
    expect(chunks.join(' ')).toBe(text)
  })
})
