export type MicNoticeReason = 'no-signal' | 'permission-denied' | 'device-missing'

export const SILENT_SIGNAL_MIN_SAMPLES = 16_000

const PERMISSION_DENIED =
  /access (?:is )?denied|permission denied|permission dismissed|notallowederror|0x80070005|E_ACCESSDENIED/i

const DEVICE_MISSING =
  /failed to find input device|no supported input config|no input device|device not (?:found|available)|notfounderror|requested device not found/i

const WINDOWS_SETTINGS_URL: Record<MicNoticeReason, string> = {
  'no-signal': 'ms-settings:sound',
  'permission-denied': 'ms-settings:privacy-microphone',
  // Sound settings lists input devices and lets a disabled one be re-enabled,
  // which covers both absent hardware and a device Windows is hiding.
  'device-missing': 'ms-settings:sound'
}

const MACOS_SOUND_SETTINGS_URL =
  'x-apple.systempreferences:com.apple.Sound-Settings.extension'

const MACOS_PRIVACY_MICROPHONE_URL =
  'x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone'

export function isMicNoticeReason(value: unknown): value is MicNoticeReason {
  return (
    value === 'no-signal' ||
    value === 'permission-denied' ||
    value === 'device-missing'
  )
}

export function classifyMicError(message: string | null | undefined): MicNoticeReason {
  const text = message ?? ''
  if (PERMISSION_DENIED.test(text)) return 'permission-denied'
  if (DEVICE_MISSING.test(text)) return 'device-missing'
  return 'no-signal'
}

export function formatMicCaptureError(error: unknown): string {
  if (error instanceof Error) {
    const name = error.name?.trim() ?? ''
    const message = error.message?.trim() ?? ''
    if (name && message && !message.includes(name)) return `${name}: ${message}`
    if (message) return message
    if (name) return name
  }
  return 'Microphone capture failed.'
}

export function isAllZeroPcm(
  samples: ArrayLike<number>,
  minSamples = SILENT_SIGNAL_MIN_SAMPLES
): boolean {
  if (samples.length === 0) return true
  if (samples.length < minSamples) return false
  for (let i = 0; i < samples.length; i += 1) {
    if (samples[i] !== 0) return false
  }
  return true
}

export function getMicNoticeSettingsUrl(
  reason: MicNoticeReason,
  platform: string = (globalThis as { process?: { platform?: string } }).process?.platform ?? ''
): string | undefined {
  if (platform === 'darwin') {
    return reason === 'permission-denied'
      ? MACOS_PRIVACY_MICROPHONE_URL
      : MACOS_SOUND_SETTINGS_URL
  }
  if (platform === 'win32') {
    return WINDOWS_SETTINGS_URL[reason]
  }
  return undefined
}

export function getNotchMicFailureTitle(reason: MicNoticeReason): string {
  switch (reason) {
    case 'permission-denied':
      return 'Allow microphone access'
    case 'device-missing':
      return 'No microphone found'
    default:
      return "I couldn't hear you"
  }
}

export interface PillMicNoticeCopy {
  title: string
  detail: string
  action: string
}

export function getPillMicNoticeCopy(reason: MicNoticeReason): PillMicNoticeCopy {
  switch (reason) {
    case 'permission-denied':
      return {
        title: 'Microphone access is blocked',
        detail: "Allow microphone access in your computer's privacy settings.",
        action: 'Allow'
      }
    case 'device-missing':
      return {
        title: 'No microphone found',
        detail: 'Connect one, or enable it in Sound settings.',
        action: 'Sound Settings'
      }
    default:
      return {
        title: "VoiceDesk can't hear your mic",
        detail: "Check it's unmuted and turned up.",
        action: 'Sound Settings'
      }
  }
}
