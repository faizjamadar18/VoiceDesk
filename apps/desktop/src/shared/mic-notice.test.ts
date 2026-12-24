import { describe, expect, it } from 'vitest'
import {
  SILENT_SIGNAL_MIN_SAMPLES,
  classifyMicError,
  getMicNoticeSettingsUrl,
  getNotchMicFailureTitle,
  getPillMicNoticeCopy,
  isAllZeroPcm,
  isMicNoticeReason
} from './mic-notice'

describe('mic-notice', () => {
  it('validates allowlisted MicNoticeReason values', () => {
    expect(isMicNoticeReason('no-signal')).toBe(true)
    expect(isMicNoticeReason('permission-denied')).toBe(true)
    expect(isMicNoticeReason('device-missing')).toBe(true)
    expect(isMicNoticeReason('unknown')).toBe(false)
    expect(isMicNoticeReason('')).toBe(false)
    expect(isMicNoticeReason(null)).toBe(false)
    expect(isMicNoticeReason(undefined)).toBe(false)
  })

  it('classifies permission, device-missing, and no-signal errors using VoiceOS regexes', () => {
    expect(classifyMicError('NotAllowedError: Permission denied')).toBe('permission-denied')
    expect(classifyMicError('Access is denied (0x80070005)')).toBe('permission-denied')
    expect(classifyMicError('Permission dismissed')).toBe('permission-denied')
    expect(classifyMicError('E_ACCESSDENIED')).toBe('permission-denied')

    expect(classifyMicError('NotFoundError: Requested device not found')).toBe('device-missing')
    expect(classifyMicError('failed to find input device')).toBe('device-missing')
    expect(classifyMicError('no supported input config')).toBe('device-missing')
    expect(classifyMicError('Device not available')).toBe('device-missing')

    expect(classifyMicError('produced no audio')).toBe('no-signal')
    expect(classifyMicError('first-chunk timeout')).toBe('no-signal')
    expect(classifyMicError('something unexpected')).toBe('no-signal')
  })

  it('detects empty and strictly all-zero PCM buffers with minSamples threshold', () => {
    expect(SILENT_SIGNAL_MIN_SAMPLES).toBe(16_000)
    expect(isAllZeroPcm(new Float32Array(0))).toBe(true)
    expect(isAllZeroPcm(new Float32Array(15_999))).toBe(false)
    expect(isAllZeroPcm(new Float32Array(16_000))).toBe(true)

    const withTinySignal = new Float32Array(16_000)
    withTinySignal[10_000] = 0.0001
    expect(isAllZeroPcm(withTinySignal)).toBe(false)

    expect(isAllZeroPcm(new Float32Array(500), 500)).toBe(true)
    expect(isAllZeroPcm(new Float32Array(499), 500)).toBe(false)
  })

  it('maps notice reasons to platform OS settings URLs', () => {
    expect(getMicNoticeSettingsUrl('no-signal', 'win32')).toBe('ms-settings:sound')
    expect(getMicNoticeSettingsUrl('device-missing', 'win32')).toBe('ms-settings:sound')
    expect(getMicNoticeSettingsUrl('permission-denied', 'win32')).toBe(
      'ms-settings:privacy-microphone'
    )

    expect(getMicNoticeSettingsUrl('no-signal', 'darwin')).toBe(
      'x-apple.systempreferences:com.apple.Sound-Settings.extension'
    )
    expect(getMicNoticeSettingsUrl('device-missing', 'darwin')).toBe(
      'x-apple.systempreferences:com.apple.Sound-Settings.extension'
    )
    expect(getMicNoticeSettingsUrl('permission-denied', 'darwin')).toBe(
      'x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone'
    )

    expect(getMicNoticeSettingsUrl('no-signal', 'linux')).toBeUndefined()
  })

  it('provides VoiceDesk-branded copy for notch titles and pill popups', () => {
    expect(getNotchMicFailureTitle('no-signal')).toBe("I couldn't hear you")
    expect(getNotchMicFailureTitle('permission-denied')).toBe('Allow microphone access')
    expect(getNotchMicFailureTitle('device-missing')).toBe('No microphone found')

    expect(getPillMicNoticeCopy('no-signal')).toEqual({
      title: "VoiceDesk can't hear your mic",
      detail: "Check it's unmuted and turned up.",
      action: 'Sound Settings'
    })
    expect(getPillMicNoticeCopy('permission-denied')).toEqual({
      title: 'Microphone access is blocked',
      detail: "Allow microphone access in your computer's privacy settings.",
      action: 'Allow'
    })
    expect(getPillMicNoticeCopy('device-missing')).toEqual({
      title: 'No microphone found',
      detail: 'Connect one, or enable it in Sound settings.',
      action: 'Sound Settings'
    })
  })
})
