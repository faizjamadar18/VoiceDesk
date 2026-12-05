import {
  AGENT_VOICE_OPTIONS,
  AGENT_VOICE_SPEED_PRESETS,
  DEFAULT_AGENT_VOICE_ID,
  DEFAULT_AGENT_VOICE_SPEED,
  getAgentVoiceOptionById,
  getAgentVoiceSpeedPreset
} from '../../../../shared/agent-voices'
import type {
  AgentActionItem,
  AgentSettings,
  AgentSpeedPreset,
  AgentVoiceOption
} from './types'

export interface AgentSpeedOption {
  id: AgentSpeedPreset
  label: string
  speed: number
}

const SPEED_LABELS: Record<AgentSpeedPreset, string> = {
  slow: 'Slow',
  normal: 'Normal',
  fast: 'Fast'
}

export const AGENT_SPEED_OPTIONS: AgentSpeedOption[] = AGENT_VOICE_SPEED_PRESETS.map(
  (preset) => ({
    id: preset.id,
    label: SPEED_LABELS[preset.id],
    speed: preset.speed
  })
)

export { AGENT_VOICE_OPTIONS }

export const INITIAL_ACTIONS: AgentActionItem[] = [
  {
    id: 'insertText',
    title: 'Point and ask about your screen',
    description: 'Point your cursor at anything on screen and ask about it',
    enabled: true,
    available: true,
    glyph: 'pointerTrail'
  },
  {
    id: 'createPrompt',
    title: 'Create prompt',
    description: 'Circle things on screen while you talk — get a ready-to-paste prompt for Claude, ChatGPT, or Cursor',
    enabled: true,
    available: true,
    glyph: 'promptDocument'
  },
  {
    id: 'editText',
    title: 'Edit selected text',
    description: 'Rewrite, translate, or fix highlighted text, then replace your selection',
    enabled: true,
    available: true,
    glyph: 'textSelection'
  },
  {
    id: 'reminders',
    title: 'Set reminders',
    description: 'Remind you at a time you pick (e.g. "remind me in 10 minutes")',
    enabled: true,
    available: true,
    glyph: 'clock'
  },
  {
    id: 'openApp',
    title: 'Open app',
    description: 'Launch or focus an app by name (e.g. "open Chrome")',
    enabled: true,
    available: true,
    glyph: 'appLaunch'
  }
]

export const DEFAULT_AGENT_SETTINGS: AgentSettings = {
  voiceId: DEFAULT_AGENT_VOICE_ID,
  voiceSpeed: getAgentVoiceSpeedPreset(DEFAULT_AGENT_VOICE_SPEED).id,
  voiceConfirmationEnabled: true,
  userProfile: {
    firstName: '',
    lastName: '',
    preferencesMd: '',
    hasPreviousPreferences: false
  },
  preferencesMd: '',
  previousPreferencesMd: null,
  isSavingPreferences: false,
  memories: [],
  actions: INITIAL_ACTIONS
}

export function getVoiceById(id?: string | null): AgentVoiceOption {
  return getAgentVoiceOptionById(id)
}
