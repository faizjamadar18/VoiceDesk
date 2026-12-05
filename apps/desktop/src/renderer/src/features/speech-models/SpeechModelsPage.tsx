import { useEffect, useState, type JSX, type KeyboardEvent, type ReactNode } from 'react'
import { SpeechModelsIcon } from '../../components/dashboard-icons'
import { useToast } from '../../components/Toast'
import { useSystemTheme } from '../../context/ThemeContext'
import {
  CLOUD_BYOK_SPEECH_MODEL_IDS,
  CLOUD_SPEECH_PROVIDER_CATALOG,
  isCloudByokSpeechModelId,
  isLocalSpeechModelId,
  type CloudByokSpeechModelId,
  type CloudSpeechProviderStatusEntry,
  type LocalSpeechDownloadErrorPayload,
  type LocalSpeechDownloadProgressPayload,
  type LocalSpeechModelId,
  type LocalSpeechModelStatus,
  type SpeechActionResult,
  type SpeechModelId,
  type SpeechProviderStatus
} from '../../../../shared/types'
import {
  getCloudSpeechProviderEntry,
  ModelModalShell,
  SPEECH_MODEL_LABELS,
  type SpeechUpdateToast
} from '../models/ModelShared'
import {
  ActiveCheckTag,
  DownloadIcon,
  GearIcon,
  ProviderLogo,
  StopSquareIcon,
  TrashIcon
} from '../models/ProviderLogos'
import { CloudSpeechConfigModal } from './CloudSpeechConfigModal'
import { CustomSpeechServerModal } from './CustomSpeechServerModal'

function createDefaultCloudSpeechStatus(): Record<
  CloudByokSpeechModelId,
  CloudSpeechProviderStatusEntry
> {
  const cloud = {} as Record<CloudByokSpeechModelId, CloudSpeechProviderStatusEntry>
  for (const modelId of CLOUD_BYOK_SPEECH_MODEL_IDS) {
    const defaultModel = CLOUD_SPEECH_PROVIDER_CATALOG[modelId].defaultModel
    cloud[modelId] = {
      configured: false,
      maskedKey: null,
      hasReusableKey: false,
      ...(defaultModel ? { model: defaultModel } : {})
    }
  }
  return cloud
}

export const DEFAULT_SPEECH_STATUS: SpeechProviderStatus = {
  activeModelId: null,
  parakeet: {
    downloaded: false,
    downloading: false,
    progress: 0,
    downloadedMB: '0.0',
    totalMB: '451.2',
    sizeMB: 451,
    error: null
  },
  nemotron: {
    downloaded: false,
    downloading: false,
    progress: 0,
    downloadedMB: '0.0',
    totalMB: '667.5',
    sizeMB: 667,
    error: null
  },
  whisper: {
    'tiny.en': {
      downloaded: false,
      downloading: false,
      progress: 0,
      downloadedMB: '0.0',
      totalMB: '74.1',
      sizeMB: 74,
      error: null
    },
    'base.en': {
      downloaded: false,
      downloading: false,
      progress: 0,
      downloadedMB: '0.0',
      totalMB: '141.1',
      sizeMB: 141,
      error: null
    },
    'small.en': {
      downloaded: false,
      downloading: false,
      progress: 0,
      downloadedMB: '0.0',
      totalMB: '465.0',
      sizeMB: 465,
      error: null
    },
    'medium.en': {
      downloaded: false,
      downloading: false,
      progress: 0,
      downloadedMB: '0.0',
      totalMB: '1462.7',
      sizeMB: 1463,
      error: null
    }
  },
  cloud: createDefaultCloudSpeechStatus(),
  groqTurbo: {
    configured: false,
    maskedKey: null
  },
  groqV3: {
    configured: false,
    maskedKey: null
  },
  deepgramNova2: {
    configured: false,
    maskedKey: null
  },
  deepgramNova3: {
    configured: false,
    maskedKey: null
  },
  customServer: {
    configured: false,
    baseUrl: '',
    model: '',
    hasApiKey: false,
    maskedKey: null
  },
  hasReusableGroqKey: false,
  hasReusableDeepgramKey: false
}

export interface SpeechModelsPageProps {
  initialStatus?: SpeechProviderStatus
  isDarkMode?: boolean
  portal?: boolean
}

interface CloudSpeechModelSpec {
  id: string
  provider: string
  subtitle: string
  description: string
  languages: string
  logoProvider: string
  wired?: boolean
}

function cloudByokSpec(modelId: CloudByokSpeechModelId): CloudSpeechModelSpec {
  const meta = CLOUD_SPEECH_PROVIDER_CATALOG[modelId]
  return {
    id: meta.id,
    provider: meta.provider,
    subtitle: meta.subtitle,
    description: meta.description,
    languages: meta.languages,
    logoProvider: meta.logoProvider,
    wired: true
  }
}

interface LocalSpeechModelSpec {
  id: string
  name: string
  sizeLabel: string
  description: string
  languages: string
  logoProvider: string
  wired?: boolean
}

interface ComingSoonModalState {
  title: string
  subtitle: string
  description: string
  logoProvider?: string
  icon?: ReactNode
  details: Array<{ label: string; value: string }>
}

const CLOUD_SPEECH_MODELS: CloudSpeechModelSpec[] = [
  {
    id: 'voxtral-mini-mistral',
    provider: 'Mistral',
    subtitle: 'Voxtral Mini',
    description:
      "Mistral's Voxtral Mini model for fast, accurate multilingual transcription with optional diarization.",
    languages: '13 languages',
    logoProvider: 'mistral'
  },
  cloudByokSpec('whisper-large-v3-turbo-groq'),
  cloudByokSpec('whisper-large-v3-groq'),
  cloudByokSpec('nova-2-deepgram'),
  cloudByokSpec('nova-3-deepgram'),
  cloudByokSpec('saaras-v3-sarvam'),
  cloudByokSpec('openai-transcribe'),
  cloudByokSpec('gemini-transcribe'),
  cloudByokSpec('openrouter-transcribe'),
  {
    id: 'custom-server',
    provider: 'Local / Self-hosted',
    subtitle: 'Custom Server',
    description:
      'Connect to any OpenAI-compatible transcription server running locally or in the Cloud.',
    languages: 'Auto',
    logoProvider: 'custom-server',
    wired: true
  }
]

const ENGLISH_LOCAL_MODELS: LocalSpeechModelSpec[] = [
  {
    id: 'parakeet-tdt-0.6b-v2',
    name: 'Parakeet V2',
    sizeLabel: '451 MB',
    description: 'NVIDIA Parakeet v2 — English-only, fastest streaming.',
    languages: 'English-only',
    logoProvider: 'nvidia',
    wired: true
  },
  {
    id: 'nemotron-streaming-en',
    name: 'Nemotron EN',
    sizeLabel: '667 MB',
    description: 'NVIDIA Nemotron Speech 0.6B — English, real-time with punctuation.',
    languages: 'English-only',
    logoProvider: 'nvidia',
    wired: true
  },
  {
    id: 'medium.en',
    name: 'Medium',
    sizeLabel: '1463 MB',
    description: 'High accuracy English transcription.',
    languages: 'English-only',
    logoProvider: 'openai',
    wired: true
  },
  {
    id: 'small.en',
    name: 'Small',
    sizeLabel: '465 MB',
    description: 'Professional English transcription.',
    languages: 'English-only',
    logoProvider: 'openai',
    wired: true
  },
  {
    id: 'base.en',
    name: 'Base',
    sizeLabel: '141 MB',
    description: 'General English use.',
    languages: 'English-only',
    logoProvider: 'openai',
    wired: true
  },
  {
    id: 'tiny.en',
    name: 'Tiny',
    sizeLabel: '74 MB',
    description: 'Quick English transcription.',
    languages: 'English-only',
    logoProvider: 'openai',
    wired: true
  }
]

function getLocalSpeechModelStatus(
  status: SpeechProviderStatus,
  modelId: LocalSpeechModelId
): LocalSpeechModelStatus {
  if (modelId === 'parakeet-tdt-0.6b-v2') return status.parakeet
  if (modelId === 'nemotron-streaming-en') return status.nemotron
  return status.whisper[modelId]
}

function updateLocalSpeechModelStatus(
  status: SpeechProviderStatus,
  modelId: LocalSpeechModelId,
  updater: (current: LocalSpeechModelStatus) => LocalSpeechModelStatus
): SpeechProviderStatus {
  if (modelId === 'parakeet-tdt-0.6b-v2') {
    return { ...status, parakeet: updater(status.parakeet) }
  }
  if (modelId === 'nemotron-streaming-en') {
    return { ...status, nemotron: updater(status.nemotron) }
  }
  return {
    ...status,
    whisper: {
      ...status.whisper,
      [modelId]: updater(status.whisper[modelId])
    }
  }
}

function invokeLocalSpeechAction(
  modelId: LocalSpeechModelId,
  localAction: ((id: LocalSpeechModelId) => Promise<SpeechActionResult>) | undefined,
  parakeetFallback: (() => Promise<SpeechActionResult>) | undefined
): Promise<SpeechActionResult> | undefined {
  if (localAction) return localAction(modelId)
  if (modelId === 'parakeet-tdt-0.6b-v2') return parakeetFallback?.()
  return undefined
}

function activateOnEnterOrSpace(event: KeyboardEvent<HTMLElement>, action: () => void): void {
  if (event.key === 'Enter' || event.key === ' ') {
    event.preventDefault()
    action()
  }
}

interface CloudSpeechCardProps {
  spec: CloudSpeechModelSpec
  metaText?: string
  configured: boolean
  active: boolean
  isDarkMode: boolean
  showSeparator?: boolean
  onSelect: () => void
  onOpenSettings: () => void
}

function CloudSpeechCard({
  spec,
  metaText,
  configured,
  active,
  isDarkMode,
  showSeparator = true,
  onSelect,
  onOpenSettings
}: CloudSpeechCardProps): JSX.Element {
  const handleCardActivate = (): void => {
    if (configured) {
      onSelect()
    } else {
      onOpenSettings()
    }
  }

  const cardClasses = [
    'mgr-list-card',
    active ? 'mgr-list-card-active' : '',
    configured ? '' : 'mgr-list-card-not-installed'
  ]
    .filter(Boolean)
    .join(' ')

  const logoAreaClasses = [
    'mgr-list-card-logo-area',
    spec.logoProvider === 'openai' ? 'mgr-list-card-logo-openai' : ''
  ]
    .filter(Boolean)
    .join(' ')

  const descText = metaText ? `${spec.subtitle} · ${metaText}` : spec.subtitle

  return (
    <div className="mgr-list-card-wrapper">
      <div
        role="button"
        tabIndex={0}
        aria-pressed={configured ? active : undefined}
        aria-label={`${spec.provider} ${spec.subtitle}`}
        onClick={handleCardActivate}
        onKeyDown={(e) => activateOnEnterOrSpace(e, handleCardActivate)}
        className={cardClasses}
      >
        <div className="app-row-left">
          <div className={logoAreaClasses}>
            <ProviderLogo
              provider={spec.logoProvider}
              variant="card"
              inactive={!active && !configured}
              isDarkMode={isDarkMode}
              alt={spec.subtitle}
            />
          </div>

          <div className="mgr-list-card-content">
            <div className="mgr-list-card-name">{spec.provider}</div>
            <div className="mgr-list-card-desc" title={descText}>
              {descText}
            </div>
          </div>
        </div>

        <div className="mgr-list-card-action">
          {active && configured && <ActiveCheckTag />}
          {configured ? (
            <button
              type="button"
              aria-label={`Configure ${spec.provider} ${spec.subtitle}`}
              title={`Configure ${spec.subtitle}`}
              onClick={(e) => {
                e.stopPropagation()
                onOpenSettings()
              }}
              className="mgr-list-card-config-btn"
            >
              <GearIcon size={14} />
            </button>
          ) : (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation()
                onOpenSettings()
              }}
              className="mgr-list-card-badge-setup"
            >
              Setup
            </button>
          )}
        </div>

        {showSeparator && <span className="app-row-separator" aria-hidden="true" />}
      </div>
    </div>
  )
}

interface LocalSpeechCardProps {
  spec: LocalSpeechModelSpec
  sizeLabel: string
  downloaded: boolean
  downloading: boolean
  active: boolean
  progress: number
  downloadedMB: string
  totalMB: string
  error: string | null
  confirmingDelete: boolean
  isDeleting: boolean
  isDarkMode: boolean
  showSeparator?: boolean
  onSelect: () => void
  onDownload: () => void
  onCancelDownload: () => void
  onRequestDelete: () => void
  onCancelDelete: () => void
  onConfirmDelete: () => void
}

function LocalSpeechCard({
  spec,
  sizeLabel,
  downloaded,
  downloading,
  active,
  progress,
  downloadedMB,
  totalMB,
  error,
  confirmingDelete,
  isDeleting,
  isDarkMode,
  showSeparator = true,
  onSelect,
  onDownload,
  onCancelDownload,
  onRequestDelete,
  onCancelDelete,
  onConfirmDelete
}: LocalSpeechCardProps): JSX.Element {
  const handleCardActivate = (): void => {
    if (downloaded) {
      onSelect()
    } else if (!downloading) {
      onDownload()
    }
  }

  const cardClasses = [
    'mgr-list-card',
    active ? 'mgr-list-card-active' : '',
    !downloaded && !downloading ? 'mgr-list-card-not-installed' : ''
  ]
    .filter(Boolean)
    .join(' ')

  const logoAreaClasses = [
    'mgr-list-card-logo-area',
    spec.logoProvider === 'openai' ? 'mgr-list-card-logo-openai' : ''
  ]
    .filter(Boolean)
    .join(' ')

  const clampedProgress = Math.min(100, Math.max(0, progress))

  return (
    <div className="mgr-list-card-wrapper">
      <div
        role="button"
        tabIndex={0}
        aria-pressed={downloaded ? active : undefined}
        aria-label={spec.name}
        onClick={handleCardActivate}
        onKeyDown={(e) => activateOnEnterOrSpace(e, handleCardActivate)}
        className={cardClasses}
      >
        <div className="app-row-left">
          <div className={logoAreaClasses}>
            <ProviderLogo
              provider={spec.logoProvider}
              variant="card"
              inactive={!active && !downloaded}
              isDarkMode={isDarkMode}
              alt={spec.name}
            />
          </div>

          <div className="mgr-list-card-content">
            <div className="mgr-list-card-name">{spec.name}</div>
            <div className="mgr-list-card-desc">
              {downloading ? `${progress}% · ${downloadedMB} / ${totalMB} MB` : sizeLabel}
            </div>
          </div>
        </div>

        <div className="mgr-list-card-action">
          {downloading ? (
            <div className="mgr-dl" onClick={(e) => e.stopPropagation()}>
              <div
                className="mgr-dl-track"
                role="progressbar"
                aria-label={`${spec.name} download progress`}
                aria-valuenow={progress}
                aria-valuemin={0}
                aria-valuemax={100}
              >
                <div className="mgr-dl-fill" style={{ width: `${clampedProgress}%` }} />
              </div>
              <span className="mgr-dl-pct">{`${progress}%`}</span>
              <button
                type="button"
                className="mgr-dl-cancel"
                title="Cancel download"
                onClick={(e) => {
                  e.stopPropagation()
                  onCancelDownload()
                }}
              >
                <StopSquareIcon size={10} />
                <span className="sr-only">Cancel</span>
              </button>
            </div>
          ) : downloaded ? (
            <>
              {active && <ActiveCheckTag />}
              <button
                type="button"
                aria-label={`Delete ${spec.name}`}
                title="Delete model"
                onClick={(e) => {
                  e.stopPropagation()
                  onRequestDelete()
                }}
                className="mgr-list-card-delete-btn"
              >
                <TrashIcon size={14} />
              </button>
            </>
          ) : (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation()
                onDownload()
              }}
              className="vx-btn vx-btn--secondary vx-btn--small mgr-list-card-download-btn"
            >
              <DownloadIcon size={14} />
              <span>{error ? 'Retry' : 'Download'}</span>
            </button>
          )}
        </div>

        {showSeparator && <span className="app-row-separator" aria-hidden="true" />}
      </div>

      {!downloading && error && (
        <div
          role="alert"
          className="ai-error-container"
          style={{ marginTop: 6 }}
        >
          <span className="test-result error">{error}</span>
        </div>
      )}

      {downloaded && confirmingDelete && (
        <div
          onClick={(e) => e.stopPropagation()}
          className="disconnect-modal-panel"
          style={{ marginTop: 6 }}
        >
          <p className="disconnect-modal-message">
            {`Delete ${spec.name} (${sizeLabel}) from disk?`}
          </p>
          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              disabled={isDeleting}
              onClick={onCancelDelete}
              className="vx-btn vx-btn--secondary vx-btn--small"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={isDeleting}
              onClick={onConfirmDelete}
              className="vx-btn vx-btn--danger vx-btn--small"
            >
              {isDeleting ? 'Deleting...' : 'Confirm Delete'}
            </button>
          </div>
        </div>
      )}
    </div>
  )
}

export function SpeechModelsPage({
  initialStatus,
  isDarkMode: propIsDarkMode,
  portal = true
}: SpeechModelsPageProps): JSX.Element {
  const { isDarkMode: contextIsDarkMode } = useSystemTheme()
  const isDarkMode = propIsDarkMode ?? contextIsDarkMode
  const { showToast } = useToast()

  const [status, setStatus] = useState<SpeechProviderStatus>(
    initialStatus ?? DEFAULT_SPEECH_STATUS
  )
  const [activeCloudModal, setActiveCloudModal] = useState<CloudByokSpeechModelId | null>(null)
  const [isCustomModalOpen, setIsCustomModalOpen] = useState(false)
  const [comingSoonModal, setComingSoonModal] = useState<ComingSoonModalState | null>(null)
  const [confirmingDeleteModelId, setConfirmingDeleteModelId] =
    useState<LocalSpeechModelId | null>(null)
  const [deletingModelId, setDeletingModelId] = useState<LocalSpeechModelId | null>(null)

  useEffect(() => {
    let cancelled = false

    const load = async (): Promise<void> => {
      try {
        const fetched = await window.kestrel?.getSpeechStatus?.()
        if (!cancelled && fetched) {
          setStatus(fetched)
        }
      } catch (err) {
        if (!cancelled) {
          showToast(
            err instanceof Error ? err.message : 'Failed to load speech models.',
            'error',
            4000
          )
        }
      }
    }

    if (!initialStatus) {
      void load()
    }

    const unsubStatus = window.kestrel?.onSpeechStatusChanged?.((next) => {
      if (!cancelled) {
        setStatus(next)
      }
    })

    const applyProgress = (payload: LocalSpeechDownloadProgressPayload): void => {
      if (cancelled) return
      setStatus((prev) =>
        updateLocalSpeechModelStatus(prev, payload.modelId, (current) => ({
          ...current,
          downloaded: false,
          downloading: true,
          progress: payload.progress,
          downloadedMB: payload.downloadedMB,
          totalMB: payload.totalMB,
          error: null
        }))
      )
    }

    const applyComplete = (payload: { status: SpeechProviderStatus }): void => {
      if (cancelled) return
      setStatus(payload.status)
    }

    const applyError = (payload: LocalSpeechDownloadErrorPayload): void => {
      if (cancelled) return
      setStatus(
        updateLocalSpeechModelStatus(payload.status, payload.modelId, (current) => ({
          ...current,
          downloading: false,
          error: payload.cancelled ? null : (current.error ?? payload.error)
        }))
      )
    }

    const hasLocalEvents = Boolean(window.kestrel?.onLocalSpeechDownloadProgress)
    const unsubProgress = hasLocalEvents
      ? window.kestrel?.onLocalSpeechDownloadProgress?.(applyProgress)
      : window.kestrel?.onParakeetDownloadProgress?.(applyProgress)
    const unsubComplete = hasLocalEvents
      ? window.kestrel?.onLocalSpeechDownloadComplete?.(applyComplete)
      : window.kestrel?.onParakeetDownloadComplete?.(applyComplete)
    const unsubError = hasLocalEvents
      ? window.kestrel?.onLocalSpeechDownloadError?.(applyError)
      : window.kestrel?.onParakeetDownloadError?.(applyError)

    return () => {
      cancelled = true
      unsubStatus?.()
      unsubProgress?.()
      unsubComplete?.()
      unsubError?.()
    }
  }, [initialStatus, showToast])

  const handleSelectModel = async (modelId: SpeechModelId): Promise<void> => {
    try {
      const result = await window.kestrel?.selectSpeechModel?.(modelId)
      if (!result) return
      if (!result.ok) {
        showToast(result.error ?? 'Failed to select speech model.', 'error', 4000)
        return
      }
      setStatus(result.status)
      const displayName = SPEECH_MODEL_LABELS[modelId] ?? modelId
      showToast(result.message ?? `Switched to ${displayName}`, 'success', 2000)
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to select speech model.', 'error', 4000)
    }
  }

  const handleStartLocalDownload = async (
    modelId: LocalSpeechModelId,
    displayName: string
  ): Promise<void> => {
    setConfirmingDeleteModelId(null)
    try {
      const result = await invokeLocalSpeechAction(
        modelId,
        window.kestrel?.startLocalSpeechDownload,
        window.kestrel?.startParakeetDownload
      )
      if (!result) return
      if (!result.ok) {
        showToast(result.error ?? `Failed to start ${displayName} download.`, 'error', 4000)
        return
      }
      setStatus(result.status)
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : `Failed to start ${displayName} download.`,
        'error',
        4000
      )
    }
  }

  const handleCancelLocalDownload = async (
    modelId: LocalSpeechModelId,
    displayName: string
  ): Promise<void> => {
    try {
      const result = await invokeLocalSpeechAction(
        modelId,
        window.kestrel?.cancelLocalSpeechDownload,
        window.kestrel?.cancelParakeetDownload
      )
      if (!result) return
      if (!result.ok) {
        showToast(result.error ?? `Failed to cancel ${displayName} download.`, 'error', 4000)
        return
      }
      setStatus(result.status)
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : `Failed to cancel ${displayName} download.`,
        'error',
        4000
      )
    }
  }

  const handleDeleteLocalModel = async (
    modelId: LocalSpeechModelId,
    displayName: string
  ): Promise<void> => {
    setDeletingModelId(modelId)
    try {
      const result = await invokeLocalSpeechAction(
        modelId,
        window.kestrel?.deleteLocalSpeechModel,
        window.kestrel?.deleteParakeetModel
      )
      if (!result) return
      if (!result.ok) {
        showToast(result.error ?? `Failed to delete ${displayName}.`, 'error', 4000)
        return
      }
      setStatus(result.status)
      setConfirmingDeleteModelId(null)
      showToast(`Deleted ${displayName}`, 'success', 2000)
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : `Failed to delete ${displayName}.`,
        'error',
        4000
      )
    } finally {
      setDeletingModelId(null)
    }
  }

  const handleModalUpdated = (nextStatus: SpeechProviderStatus, toast?: SpeechUpdateToast): void => {
    setStatus(nextStatus)
    if (toast) {
      showToast(toast.message, 'success', toast.duration ?? 3000)
    }
  }

  const openCloudComingSoon = (spec: CloudSpeechModelSpec): void => {
    setComingSoonModal({
      title: `${spec.provider} — ${spec.subtitle}`,
      subtitle: spec.description,
      description: `${spec.provider} (${spec.subtitle}) cloud transcription is planned and will be available in a future update.`,
      logoProvider: spec.logoProvider,
      details: [
        { label: 'Languages', value: spec.languages },
        { label: 'Status', value: 'Coming soon' }
      ]
    })
  }

  const { customServer, activeModelId } = status

  const customServerMeta = customServer.configured
    ? customServer.model
      ? `${customServer.baseUrl} · ${customServer.model}`
      : customServer.baseUrl
    : undefined

  const renderLocalList = (models: LocalSpeechModelSpec[]): JSX.Element => {
    const visibleModels = models.filter(
      (spec): spec is LocalSpeechModelSpec & { id: LocalSpeechModelId } =>
        Boolean(spec.wired) && isLocalSpeechModelId(spec.id)
    )
    const lastRowStart = visibleModels.length - (visibleModels.length % 2 === 0 ? 2 : 1)

    return (
      <div className="mgr-list-grid md:grid md:grid-cols-2 md:gap-x-12 @[600px]:grid-cols-2 @[600px]:gap-x-12">
        {visibleModels.map((spec, index) => {
          const showSeparator = index < lastRowStart
          const modelId = spec.id
          const localStatus = getLocalSpeechModelStatus(status, modelId)
          const fallbackSizeMB = getLocalSpeechModelStatus(DEFAULT_SPEECH_STATUS, modelId).sizeMB
          const sizeMB = localStatus.sizeMB || fallbackSizeMB
          const active = localStatus.downloaded && activeModelId === modelId

          return (
            <LocalSpeechCard
              key={spec.id}
              spec={spec}
              sizeLabel={`${sizeMB} MB`}
              downloaded={localStatus.downloaded}
              downloading={localStatus.downloading}
              active={active}
              progress={localStatus.progress}
              downloadedMB={localStatus.downloadedMB}
              totalMB={localStatus.totalMB}
              error={localStatus.error}
              confirmingDelete={confirmingDeleteModelId === modelId}
              isDeleting={deletingModelId === modelId}
              isDarkMode={isDarkMode}
              showSeparator={showSeparator}
              onSelect={() => void handleSelectModel(modelId)}
              onDownload={() => void handleStartLocalDownload(modelId, spec.name)}
              onCancelDownload={() => void handleCancelLocalDownload(modelId, spec.name)}
              onRequestDelete={() => setConfirmingDeleteModelId(modelId)}
              onCancelDelete={() => setConfirmingDeleteModelId(null)}
              onConfirmDelete={() => void handleDeleteLocalModel(modelId, spec.name)}
            />
          )
        })}
      </div>
    )
  }

  const cloudLastRowStart =
    CLOUD_SPEECH_MODELS.length - (CLOUD_SPEECH_MODELS.length % 2 === 0 ? 2 : 1)

  return (
    <div
      className={`speech-models-page @container w-full min-w-0 kestrel-models-scope${isDarkMode ? ' is-dark' : ''}`}
    >
      <h1 className="apps-title">Speech models</h1>

      <div className="apps-card">
        <div className="apps-card-header">
          <div className="apps-header-left">
            <SpeechModelsIcon className="apps-section-icon" />
            <div className="apps-header-text">
              <h2 className="apps-header-title">Choose your transcription engine.</h2>
              <p className="apps-header-desc">
                Smaller models are faster. Larger models are more accurate. Pick what fits your
                workflow.
              </p>
            </div>
          </div>
        </div>

        <div className="apps-sections-container">
          {/* Cloud Section */}
          <section className="apps-section mgr-section" aria-labelledby="speech-cloud-heading">
            <h3 id="speech-cloud-heading" className="apps-section-title">
              Cloud
            </h3>

            <div className="mgr-list-grid md:grid md:grid-cols-2 md:gap-x-12 @[600px]:grid-cols-2 @[600px]:gap-x-12">
              {CLOUD_SPEECH_MODELS.map((spec, index) => {
                const showSeparator = index < cloudLastRowStart
                if (isCloudByokSpeechModelId(spec.id)) {
                  const modelId = spec.id
                  const entry = getCloudSpeechProviderEntry(status, modelId)
                  const configured = entry.configured
                  const active = configured && activeModelId === modelId
                  const metaText =
                    modelId === 'openrouter-transcribe' && configured && entry.model
                      ? entry.model
                      : undefined

                  return (
                    <CloudSpeechCard
                      key={spec.id}
                      spec={spec}
                      metaText={metaText}
                      configured={configured}
                      active={active}
                      isDarkMode={isDarkMode}
                      showSeparator={showSeparator}
                      onSelect={() => void handleSelectModel(modelId)}
                      onOpenSettings={() => setActiveCloudModal(modelId)}
                    />
                  )
                }

                if (spec.id === 'custom-server' && spec.wired) {
                  return (
                    <CloudSpeechCard
                      key={spec.id}
                      spec={spec}
                      metaText={customServerMeta}
                      configured={customServer.configured}
                      active={activeModelId === 'custom-server'}
                      isDarkMode={isDarkMode}
                      showSeparator={showSeparator}
                      onSelect={() => void handleSelectModel('custom-server')}
                      onOpenSettings={() => setIsCustomModalOpen(true)}
                    />
                  )
                }

                const openComingSoon = (): void => openCloudComingSoon(spec)

                return (
                  <CloudSpeechCard
                    key={spec.id}
                    spec={spec}
                    configured={false}
                    active={false}
                    isDarkMode={isDarkMode}
                    showSeparator={showSeparator}
                    onSelect={openComingSoon}
                    onOpenSettings={openComingSoon}
                  />
                )
              })}
            </div>
          </section>

          {/* Local Section */}
          <section className="apps-section mgr-section" aria-labelledby="speech-local-heading">
            <h3 id="speech-local-heading" className="apps-section-title">
              Local
            </h3>

            <h4 className="mgr-subsection-title">English Only</h4>
            {renderLocalList(ENGLISH_LOCAL_MODELS)}
          </section>
        </div>
      </div>

      <CloudSpeechConfigModal
        modelId={activeCloudModal}
        status={status}
        onClose={() => setActiveCloudModal(null)}
        onUpdated={handleModalUpdated}
        isDarkMode={isDarkMode}
        portal={portal}
      />

      <CustomSpeechServerModal
        isOpen={isCustomModalOpen}
        status={status}
        onClose={() => setIsCustomModalOpen(false)}
        onUpdated={handleModalUpdated}
        isDarkMode={isDarkMode}
        portal={portal}
      />

      <ModelModalShell
        isOpen={Boolean(comingSoonModal)}
        title={comingSoonModal?.title ?? ''}
        subtitle={comingSoonModal?.subtitle}
        logoProvider={comingSoonModal?.logoProvider}
        icon={comingSoonModal?.icon}
        onClose={() => setComingSoonModal(null)}
        isDarkMode={isDarkMode}
        portal={portal}
      >
        {comingSoonModal && (
          <>
            <div className="mgr-expand-details">
              {comingSoonModal.details.map((item) => (
                <div key={item.label} className="mgr-expand-detail-item">
                  <span className="mgr-expand-detail-label">{item.label}</span>
                  <span className="mgr-expand-detail-value">{item.value}</span>
                </div>
              ))}
            </div>
            <div className="mgr-expand-config">
              <p className="mgr-expand-config-hint" style={{ marginTop: 0 }}>
                {comingSoonModal.description}
              </p>
              <div className="mgr-expand-config-actions">
                <button
                  type="button"
                  onClick={() => setComingSoonModal(null)}
                  className="vx-btn vx-btn--primary vx-btn--small"
                >
                  Close
                </button>
              </div>
            </div>
          </>
        )}
      </ModelModalShell>
    </div>
  )
}

export default SpeechModelsPage
