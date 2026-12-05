export type AgentVoiceCloudTone = 'blue' | 'orange' | 'pink' | 'darkBlue'

export type AgentVoiceSpeedPresetId = 'slow' | 'normal' | 'fast'

export interface AgentVoiceOption {
  id: string
  name: string
  description: string
  cloudTone: AgentVoiceCloudTone
  isCustomIcon?: boolean
  glowColor: string
  previewText: string
  kokoroVoice: string
}

export interface AgentVoiceSpeedPreset {
  id: AgentVoiceSpeedPresetId
  speed: number
}

export const AGENT_VOICE_OPTIONS: readonly AgentVoiceOption[] = [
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
]

export const DEFAULT_AGENT_VOICE_ID = AGENT_VOICE_OPTIONS[0].id

export const LEGACY_AGENT_VOICE_ID_ALIASES: Record<string, string> = {
  // xAI-era ids (the picker's ids until Aug 2026). Each maps to the SAME
  // persona so an existing install keeps the voice the user picked.
  'xai-ara': 'gemini-live-zephyr',
  'xai-eve': 'gemini-live-umbriel',
  'xai-sal': 'gemini-live-laomedeia',
  'xai-rex': 'gemini-live-laomedeia',
  // Ids from the short-lived Fish Audio provider trial (Aug 2026).
  'fish-sarah': 'gemini-live-zephyr',
  'fish-hannah': 'gemini-live-umbriel',
  'fish-laura': 'gemini-live-laomedeia',
  'fish-ethan': 'xai-leo',
  // OpenAI Realtime to Gemini Live aliases.
  'openai-alloy': 'gemini-live-zephyr',
  'openai-echo': 'gemini-live-umbriel',
  'openai-marin': 'gemini-live-laomedeia',
  'openai-verse': 'xai-leo',
  // Jarvis legacy ids.
  'gemini-live-algieba': 'xai-leo',
  'fish-jarvis': 'xai-leo'
}

/** Resolve a persona id or legacy alias to its canonical persona option, defaulting to Sky. */
export function getAgentVoiceOptionById(id?: string | null): AgentVoiceOption {
  const trimmed = typeof id === 'string' ? id.trim() : ''
  const canonicalId = trimmed ? (LEGACY_AGENT_VOICE_ID_ALIASES[trimmed] ?? trimmed) : trimmed
  return AGENT_VOICE_OPTIONS.find((option) => option.id === canonicalId) ?? AGENT_VOICE_OPTIONS[0]
}

export const DEFAULT_AGENT_VOICE_SPEED = 1.2

export const AGENT_VOICE_SPEED_PRESETS: readonly AgentVoiceSpeedPreset[] = [
  { id: 'slow', speed: 0.85 },
  { id: 'normal', speed: DEFAULT_AGENT_VOICE_SPEED },
  { id: 'fast', speed: 2.0 }
]

/** Map a numeric speed value to the nearest VoiceOS speed preset, defaulting to Normal (1.2). */
export function getAgentVoiceSpeedPreset(value: unknown): AgentVoiceSpeedPreset {
  const speed = typeof value === 'number' ? value : Number.NaN
  if (!Number.isFinite(speed)) {
    return AGENT_VOICE_SPEED_PRESETS[1]
  }
  if (speed >= 1.35) return AGENT_VOICE_SPEED_PRESETS[2]
  return AGENT_VOICE_SPEED_PRESETS.reduce((closest, preset) =>
    Math.abs(preset.speed - speed) < Math.abs(closest.speed - speed) ? preset : closest
  )
}

/** Snap an arbitrary speed value to one of the supported preset speeds (0.85, 1.2, 2.0). */
export function normalizeAgentVoiceSpeed(value: unknown): number {
  return getAgentVoiceSpeedPreset(value).speed
}

const KOKORO_VOICE_ID_PATTERN = /^[a-z]{2}_[a-z0-9_]+$/
const DEFAULT_KOKORO_VOICE_ID = 'af_heart'

/**
 * Resolve a persona id, legacy alias, or direct Kokoro voice id (e.g. `'af_heart'`, `'bm_george'`)
 * to a concrete Kokoro voice id, falling back to `'af_heart'`.
 */
export function resolveKokoroVoiceId(voiceIdOrKokoroId?: string | null): string {
  if (typeof voiceIdOrKokoroId !== 'string') {
    return DEFAULT_KOKORO_VOICE_ID
  }
  const trimmed = voiceIdOrKokoroId.trim()
  if (!trimmed) {
    return DEFAULT_KOKORO_VOICE_ID
  }

  const canonicalId = LEGACY_AGENT_VOICE_ID_ALIASES[trimmed] ?? trimmed
  const persona = AGENT_VOICE_OPTIONS.find((option) => option.id === canonicalId)
  if (persona) {
    return persona.kokoroVoice
  }

  if (KOKORO_VOICE_ID_PATTERN.test(trimmed)) {
    return trimmed
  }

  return DEFAULT_KOKORO_VOICE_ID
}
