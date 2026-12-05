import {
  getAgentVoiceOptionById,
  normalizeAgentVoiceSpeed
} from '../../shared/agent-voices'
import type { KestrelSettings, SpeechSynthesizeOptions } from '../../shared/types'

export interface NotchAgentVoiceSettings {
  voiceId: string
  speed: number
  enabled: boolean
}

export type NotchSpeechPlan =
  | { shouldSpeak: false }
  | { shouldSpeak: true; text: string; options: SpeechSynthesizeOptions }

/** Normalize persisted Kestrel settings into Notch agent voice state. */
export function resolveNotchAgentVoiceSettings(
  settings?: Partial<
    Pick<KestrelSettings, 'agentVoiceId' | 'agentVoiceSpeed' | 'agentVoiceEnabled'>
  > | null
): NotchAgentVoiceSettings {
  return {
    voiceId: getAgentVoiceOptionById(settings?.agentVoiceId).id,
    speed: normalizeAgentVoiceSpeed(settings?.agentVoiceSpeed),
    enabled: settings?.agentVoiceEnabled !== false
  }
}

/** Decide whether Notch should speak a response and with what voice/speed options. */
export function getNotchSpeechPlan(params: {
  spoken?: string | null
  voiceId: string
  speed: number
  enabled: boolean
}): NotchSpeechPlan {
  if (!params.enabled) {
    return { shouldSpeak: false }
  }
  const trimmed = typeof params.spoken === 'string' ? params.spoken.trim() : ''
  if (!trimmed) {
    return { shouldSpeak: false }
  }
  return {
    shouldSpeak: true,
    text: trimmed,
    options: {
      voice: params.voiceId,
      speed: params.speed
    }
  }
}

/** Toggle Notch agent voice mute state, stopping speech on mute and persisting the setting. */
export function toggleNotchAgentVoice(params: {
  currentEnabled: boolean
  stopSpeech: () => void
  saveSettings?: (patch: Partial<KestrelSettings>) => Promise<unknown> | void
}): boolean {
  const nextEnabled = !params.currentEnabled
  if (!nextEnabled) {
    params.stopSpeech()
  }
  void Promise.resolve(
    params.saveSettings?.({ agentVoiceEnabled: nextEnabled })
  ).catch(() => undefined)
  return nextEnabled
}
