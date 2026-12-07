import {
  DEFAULT_MIC_DEVICE_ID,
  DEFAULT_MIC_SELECTED_LABEL,
  type KestrelSettings
} from '../../../../shared/types'

export interface MicrophoneOption {
  deviceId: string
  label: string
  groupId?: string
}

export interface RenderedMicrophone {
  title: string
  badge?: string
  description?: string
}

export type MicrophoneSettingsSnapshot = Pick<
  KestrelSettings,
  'micDeviceId' | 'micSelected' | 'preferredMicDeviceId' | 'preferredMicSelected' | 'micExplicitlySet'
>

const AUTO_SELECT_DESCRIPTION =
  'May connect to Bluetooth earbuds, slowing transcription speed'

function isPhysicalAudioInput(device: MediaDeviceInfo): boolean {
  return (
    device.kind === 'audioinput' &&
    device.deviceId !== 'default' &&
    device.deviceId !== 'communications'
  )
}

function isDeviceConstraintError(error: unknown): boolean {
  if (typeof error !== 'object' || error === null || !('name' in error)) {
    return false
  }
  const name = (error as { name?: unknown }).name
  return name === 'OverconstrainedError' || name === 'NotFoundError'
}

function findMatchingDevice(
  devices: readonly MicrophoneOption[],
  targetDeviceId?: string,
  targetLabel?: string
): MicrophoneOption | undefined {
  const normalizedId = typeof targetDeviceId === 'string' ? targetDeviceId.trim() : ''
  const normalizedLabel = typeof targetLabel === 'string' ? targetLabel.trim() : ''

  if (normalizedId && normalizedId !== DEFAULT_MIC_DEVICE_ID) {
    const byId = devices.find((device) => device.deviceId === normalizedId)
    if (byId) return byId
  }

  if (
    normalizedLabel &&
    normalizedLabel.toLowerCase() !== 'auto select' &&
    normalizedLabel.toLowerCase() !== 'default'
  ) {
    const byLabel = devices.find((device) => device.label === normalizedLabel)
    if (byLabel) return byLabel
  }

  if (normalizedId && normalizedId !== DEFAULT_MIC_DEVICE_ID) {
    return devices.find((device) => device.label === normalizedId)
  }

  return undefined
}

export async function getAvailableMicrophones(options?: {
  probePermission?: boolean
}): Promise<MicrophoneOption[]> {
  if (
    typeof navigator === 'undefined' ||
    typeof navigator.mediaDevices?.enumerateDevices !== 'function'
  ) {
    return []
  }

  let devices: MediaDeviceInfo[]
  try {
    devices = await navigator.mediaDevices.enumerateDevices()
  } catch {
    return []
  }

  let physical = devices.filter(isPhysicalAudioInput)
  const needsLabelProbe =
    options?.probePermission !== false && physical.some((device) => !device.label?.trim())

  if (needsLabelProbe && typeof navigator.mediaDevices.getUserMedia === 'function') {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
      for (const track of stream.getTracks()) {
        track.stop()
      }
      devices = await navigator.mediaDevices.enumerateDevices()
      physical = devices.filter(isPhysicalAudioInput)
    } catch {
      // Permission denied or unavailable; fall through with fallback labels.
    }
  }

  const seen = new Set<string>()
  const result: MicrophoneOption[] = []
  for (const device of physical) {
    const deviceId = typeof device.deviceId === 'string' ? device.deviceId.trim() : ''
    if (!deviceId || seen.has(deviceId)) continue
    seen.add(deviceId)

    const rawLabel = typeof device.label === 'string' ? device.label.trim() : ''
    const label = rawLabel.length > 0 ? rawLabel : `Microphone ${result.length + 1}`
    result.push({
      deviceId,
      label,
      ...(device.groupId ? { groupId: device.groupId } : {})
    })
  }

  return result
}

export function microphoneToRender(
  microphone: Pick<MicrophoneOption, 'label'> & { deviceId?: string }
): RenderedMicrophone {
  const label = typeof microphone.label === 'string' ? microphone.label : ''
  const lower = label.trim().toLowerCase()

  if (
    microphone.deviceId === DEFAULT_MIC_DEVICE_ID ||
    lower === 'default' ||
    lower === 'auto select' ||
    /^default\s*-/i.test(label)
  ) {
    return {
      title: DEFAULT_MIC_SELECTED_LABEL,
      description: AUTO_SELECT_DESCRIPTION
    }
  }

  if (lower.includes('built-in') || lower.includes('macbook pro microphone')) {
    return {
      title: label,
      badge: 'Best Audio'
    }
  }

  if (lower.includes('airpods')) {
    return {
      title: label,
      badge: 'Slow + Low Quality'
    }
  }

  return {
    title: label
  }
}

export async function verifyStoredMicrophone(
  settings: Partial<MicrophoneSettingsSnapshot>,
  devices: readonly MicrophoneOption[],
  savePatch: (patch: Partial<KestrelSettings>) => void | Promise<unknown>
): Promise<void> {
  const preferredId =
    typeof settings.preferredMicDeviceId === 'string' ? settings.preferredMicDeviceId.trim() : ''
  const preferredLabel =
    typeof settings.preferredMicSelected === 'string' ? settings.preferredMicSelected.trim() : ''
  const activeId =
    typeof settings.micDeviceId === 'string' && settings.micDeviceId.trim().length > 0
      ? settings.micDeviceId.trim()
      : DEFAULT_MIC_DEVICE_ID
  const activeLabel =
    typeof settings.micSelected === 'string' && settings.micSelected.trim().length > 0
      ? settings.micSelected.trim()
      : DEFAULT_MIC_SELECTED_LABEL

  if (preferredId && preferredId !== DEFAULT_MIC_DEVICE_ID) {
    const matched = findMatchingDevice(devices, preferredId, preferredLabel)
    if (matched) {
      const resolvedTitle = microphoneToRender(matched).title
      if (activeId !== matched.deviceId || activeLabel !== resolvedTitle) {
        await savePatch({
          micDeviceId: matched.deviceId,
          micSelected: resolvedTitle
        })
      }
      return
    }

    if (activeId !== DEFAULT_MIC_DEVICE_ID) {
      await savePatch({
        micDeviceId: DEFAULT_MIC_DEVICE_ID,
        micSelected: DEFAULT_MIC_SELECTED_LABEL
      })
    }
    return
  }

  if (activeId === DEFAULT_MIC_DEVICE_ID) {
    return
  }

  const activeMatched = findMatchingDevice(devices, activeId, activeLabel)
  if (!activeMatched) {
    await savePatch({
      micDeviceId: DEFAULT_MIC_DEVICE_ID,
      micSelected: DEFAULT_MIC_SELECTED_LABEL
    })
    return
  }

  const resolvedTitle = microphoneToRender(activeMatched).title
  if (activeId !== activeMatched.deviceId || activeLabel !== resolvedTitle) {
    await savePatch({
      micDeviceId: activeMatched.deviceId,
      micSelected: resolvedTitle
    })
  }
}

export async function openMicrophoneStream(
  settings: Pick<KestrelSettings, 'micDeviceId' | 'micSelected'> | null | undefined,
  baseConstraints: MediaTrackConstraints = {}
): Promise<MediaStream> {
  if (
    typeof navigator === 'undefined' ||
    typeof navigator.mediaDevices?.getUserMedia !== 'function'
  ) {
    throw new Error('Microphone access is not available.')
  }

  const { deviceId: _ignoredDeviceId, ...cleanConstraints } = baseConstraints
  const requestedMicId =
    typeof settings?.micDeviceId === 'string' ? settings.micDeviceId.trim() : ''
  const requestedMicLabel =
    typeof settings?.micSelected === 'string' ? settings.micSelected.trim() : ''

  if (!requestedMicId || requestedMicId === DEFAULT_MIC_DEVICE_ID) {
    return navigator.mediaDevices.getUserMedia({
      video: false,
      audio: cleanConstraints
    })
  }

  let resolvedId = requestedMicId
  if (typeof navigator.mediaDevices.enumerateDevices === 'function') {
    try {
      const enumerated = await navigator.mediaDevices.enumerateDevices()
      const physical: MicrophoneOption[] = enumerated
        .filter((device) => isPhysicalAudioInput(device) && device.deviceId.trim().length > 0)
        .map((device) => ({
          deviceId: device.deviceId,
          label: device.label,
          ...(device.groupId ? { groupId: device.groupId } : {})
        }))
      const match = findMatchingDevice(physical, requestedMicId, requestedMicLabel)
      if (match) {
        resolvedId = match.deviceId
      }
    } catch {
      // Ignore enumeration errors and fall back to requestedMicId.
    }
  }

  try {
    return await navigator.mediaDevices.getUserMedia({
      video: false,
      audio: {
        ...cleanConstraints,
        deviceId: { exact: resolvedId }
      }
    })
  } catch (error) {
    if (isDeviceConstraintError(error)) {
      return navigator.mediaDevices.getUserMedia({
        video: false,
        audio: cleanConstraints
      })
    }
    throw error
  }
}
