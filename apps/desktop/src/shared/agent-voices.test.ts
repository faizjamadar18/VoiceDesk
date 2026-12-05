import { describe, expect, it } from 'vitest'
import {
  AGENT_VOICE_OPTIONS,
  AGENT_VOICE_SPEED_PRESETS,
  DEFAULT_AGENT_VOICE_ID,
  DEFAULT_AGENT_VOICE_SPEED,
  LEGACY_AGENT_VOICE_ID_ALIASES,
  getAgentVoiceOptionById,
  getAgentVoiceSpeedPreset,
  normalizeAgentVoiceSpeed,
  resolveKokoroVoiceId
} from './agent-voices'

describe('agent-voices catalog and helpers', () => {
  it('defines the 5 curated VoiceOS personas with matching Kokoro voices', () => {
    expect(AGENT_VOICE_OPTIONS).toHaveLength(5)
    expect(DEFAULT_AGENT_VOICE_ID).toBe('gemini-live-zephyr')

    expect(AGENT_VOICE_OPTIONS).toEqual([
      {
        id: 'gemini-live-zephyr',
        name: 'Sky',
        description: 'Warm and friendly',
        cloudTone: 'blue',
        glowColor: 'rgba(56, 189, 248, 0.5)',
        previewText: 'I can help you communicate clearly and naturally.',
        kokoroVoice: 'af_heart'
      },
      {
        id: 'gemini-live-umbriel',
        name: 'Dawn',
        description: 'Energetic and upbeat',
        cloudTone: 'orange',
        glowColor: 'rgba(251, 146, 60, 0.5)',
        previewText: "I'll keep things moving and make the next step feel easy.",
        kokoroVoice: 'af_bella'
      },
      {
        id: 'gemini-live-laomedeia',
        name: 'Dusk',
        description: 'Smooth and balanced',
        cloudTone: 'pink',
        glowColor: 'rgba(168, 85, 247, 0.45)',
        previewText: "I'll keep the tone steady while I work through the details.",
        kokoroVoice: 'af_nicole'
      },
      {
        id: 'gemini-live-midnight',
        name: 'Midnight',
        description: 'Deep and steady',
        cloudTone: 'darkBlue',
        glowColor: 'rgba(147, 197, 253, 0.55)',
        previewText: "I'll keep watch on the details while you focus.",
        kokoroVoice: 'am_michael'
      },
      {
        id: 'xai-leo',
        name: 'Jarvis',
        description: 'Authoritative and strong',
        cloudTone: 'darkBlue',
        isCustomIcon: true,
        glowColor: 'rgba(147, 197, 253, 0.55)',
        previewText: "Right away, sir. I'll see to the details and keep you informed.",
        kokoroVoice: 'bm_george'
      }
    ])
  })

  it('resolves persona ids and legacy aliases via getAgentVoiceOptionById', () => {
    expect(getAgentVoiceOptionById('gemini-live-midnight').name).toBe('Midnight')
    expect(getAgentVoiceOptionById('xai-leo').name).toBe('Jarvis')

    for (const [legacyId, canonicalId] of Object.entries(LEGACY_AGENT_VOICE_ID_ALIASES)) {
      expect(getAgentVoiceOptionById(legacyId).id).toBe(canonicalId)
    }

    expect(getAgentVoiceOptionById('xai-ara').id).toBe('gemini-live-zephyr')
    expect(getAgentVoiceOptionById('fish-jarvis').id).toBe('xai-leo')
    expect(getAgentVoiceOptionById('openai-echo').id).toBe('gemini-live-umbriel')
    expect(getAgentVoiceOptionById('unknown-voice').id).toBe(DEFAULT_AGENT_VOICE_ID)
    expect(getAgentVoiceOptionById(undefined).id).toBe(DEFAULT_AGENT_VOICE_ID)
    expect(getAgentVoiceOptionById(null).id).toBe(DEFAULT_AGENT_VOICE_ID)
  })

  it('normalizes agent voice speed presets to slow (0.85), normal (1.2), and fast (2.0)', () => {
    expect(DEFAULT_AGENT_VOICE_SPEED).toBe(1.2)
    expect(AGENT_VOICE_SPEED_PRESETS).toEqual([
      { id: 'slow', speed: 0.85 },
      { id: 'normal', speed: 1.2 },
      { id: 'fast', speed: 2.0 }
    ])

    expect(getAgentVoiceSpeedPreset(0.85)).toEqual({ id: 'slow', speed: 0.85 })
    expect(getAgentVoiceSpeedPreset(0.9)).toEqual({ id: 'slow', speed: 0.85 })
    expect(getAgentVoiceSpeedPreset(1.1)).toEqual({ id: 'normal', speed: 1.2 })
    expect(getAgentVoiceSpeedPreset(1.2)).toEqual({ id: 'normal', speed: 1.2 })
    expect(getAgentVoiceSpeedPreset(1.35)).toEqual({ id: 'fast', speed: 2.0 })
    expect(getAgentVoiceSpeedPreset(2.0)).toEqual({ id: 'fast', speed: 2.0 })
    expect(getAgentVoiceSpeedPreset(Number.NaN)).toEqual({ id: 'normal', speed: 1.2 })
    expect(getAgentVoiceSpeedPreset('fast')).toEqual({ id: 'normal', speed: 1.2 })

    expect(normalizeAgentVoiceSpeed(0.7)).toBe(0.85)
    expect(normalizeAgentVoiceSpeed(undefined)).toBe(1.2)
    expect(normalizeAgentVoiceSpeed(1.8)).toBe(2.0)
  })

  it('maps persona ids and aliases to kokoroVoice, passes through Kokoro ids, and falls back to af_heart', () => {
    expect(resolveKokoroVoiceId('gemini-live-zephyr')).toBe('af_heart')
    expect(resolveKokoroVoiceId('gemini-live-umbriel')).toBe('af_bella')
    expect(resolveKokoroVoiceId('gemini-live-laomedeia')).toBe('af_nicole')
    expect(resolveKokoroVoiceId('gemini-live-midnight')).toBe('am_michael')
    expect(resolveKokoroVoiceId('xai-leo')).toBe('bm_george')

    // Legacy aliases map to their canonical persona's kokoroVoice
    expect(resolveKokoroVoiceId('fish-jarvis')).toBe('bm_george')
    expect(resolveKokoroVoiceId('openai-verse')).toBe('bm_george')
    expect(resolveKokoroVoiceId('xai-eve')).toBe('af_bella')
    expect(resolveKokoroVoiceId('xai-sal')).toBe('af_nicole')

    // Direct Kokoro voice ids pass through unchanged
    expect(resolveKokoroVoiceId('af_heart')).toBe('af_heart')
    expect(resolveKokoroVoiceId('bm_george')).toBe('bm_george')
    expect(resolveKokoroVoiceId('af_sky')).toBe('af_sky')
    expect(resolveKokoroVoiceId('bf_emma')).toBe('bf_emma')

    // Unknown or empty values fall back to af_heart
    expect(resolveKokoroVoiceId('not-a-voice')).toBe('af_heart')
    expect(resolveKokoroVoiceId('')).toBe('af_heart')
    expect(resolveKokoroVoiceId(undefined)).toBe('af_heart')
    expect(resolveKokoroVoiceId(null)).toBe('af_heart')
  })
})
