/*
 * VoiceOS notch agent-voice personas + orb textures.
 * Persona metadata is sourced from `shared/agent-voices.ts`.
 */

import {
  AGENT_VOICE_OPTIONS,
  DEFAULT_AGENT_VOICE_ID,
  getAgentVoiceOptionById,
  type AgentVoiceCloudTone,
  type AgentVoiceOption
} from "../../../shared/agent-voices";
import cloudsDarkBlue from "./assets/darkBlueClouds.png";
import cloudsOrange from "./assets/orangeClouds.png";
import cloudsPink from "./assets/pinkClouds.png";
import cloudsBlue from "./assets/cloudsBlue.png";
import jarvisReactor from "./assets/jarvisReactor.png";

/** The four cloud textures the orb can wear (48846, 72211-72213). */
const CLOUD_TEXTURE_BY_TONE: Record<string, string> = {
  blue: cloudsBlue,
  darkBlue: cloudsDarkBlue,
  orange: cloudsOrange,
  pink: cloudsPink
};

export type CloudTone = AgentVoiceCloudTone;
export type { AgentVoiceOption };
export {
  AGENT_VOICE_OPTIONS,
  DEFAULT_AGENT_VOICE_ID,
  getAgentVoiceOptionById
};

/** getAgentVoiceCloudImage(tone) - 72215-72220. */
export function getAgentVoiceCloudImage(tone: string): string {
  return CLOUD_TEXTURE_BY_TONE[tone] ?? cloudsBlue;
}

/** AGENT_VOICE_CUSTOM_ICONS - 72221-72227. */
const AGENT_VOICE_CUSTOM_ICONS: Record<string, string> = {
  "xai-leo": jarvisReactor,
  "fish-jarvis": jarvisReactor,
  "gemini-live-algieba": jarvisReactor,
  "openai-verse": jarvisReactor,
  "fish-ethan": jarvisReactor
};

/** getAgentVoiceCustomIcon(voiceId) - 72228-72230. */
export function getAgentVoiceCustomIcon(voiceId: string): string | undefined {
  return AGENT_VOICE_CUSTOM_ICONS[voiceId];
}
