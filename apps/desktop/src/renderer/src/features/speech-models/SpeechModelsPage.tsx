import { useEffect, useState, type JSX, type KeyboardEvent, type ReactNode } from 'react'
import { SpeechModelsIcon } from '../../components/dashboard-icons'
import { useSystemTheme } from '../../context/ThemeContext'
import {
  isLocalSpeechModelId,
  type GroqSpeechModelId,
  type LocalSpeechDownloadErrorPayload,
  type LocalSpeechDownloadProgressPayload,
  type LocalSpeechModelId,
  type SpeechModelId,
  type SpeechProviderStatus
} from '../../../../shared/types'
import { ModelModalShell } from '../models/ModelShared'
import {
  ActiveCheckTag,
  CloseXIcon,
  CudaMonitorIcon,
  DownloadIcon,
  GearIcon,
  LockProTag,
  PlusBoxIcon,
  ProviderLogo,
  StopSquareIcon,
  TrashIcon
} from '../models/ProviderLogos'
import { CustomSpeechServerModal } from './CustomSpeechServerModal'
import { GroqSpeechModal } from './GroqSpeechModal'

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
  groqTurbo: {
    configured: false,
    maskedKey: null
  },
  groqV3: {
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
  hasReusableGroqKey: false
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
  wiredKind?: 'groq-turbo' | 'groq-v3' | 'custom-server'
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
  {
    id: 'whisper-large-v3-turbo-groq',
    provider: 'Groq',
    subtitle: 'Whisper Large v3 Turbo',
    description: "Whisper Large v3 Turbo model with Groq's lightning-speed inference.",
    languages: 'Multilingual',
    logoProvider: 'groq',
    wiredKind: 'groq-turbo'
  },
  {
    id: 'whisper-large-v3-groq',
    provider: 'Groq',
    subtitle: 'Whisper Large v3',
    description: 'Full Whisper Large v3 model on Groq — higher accuracy.',
    languages: 'Multilingual',
    logoProvider: 'groq',
    wiredKind: 'groq-v3'
  },
  {
    id: 'nova-2-deepgram',
    provider: 'Deepgram',
    subtitle: 'Nova 2',
    description: "Deepgram's Nova 2 model for fast, accurate, and cost-effective transcription.",
    languages: 'Multilingual',
    logoProvider: 'deepgram'
  },
  {
    id: 'nova-3-deepgram',
    provider: 'Deepgram',
    subtitle: 'Nova 3',
    description: "Deepgram's most advanced Nova 3 model with enhanced accuracy and performance.",
    languages: 'Multilingual',
    logoProvider: 'deepgram'
  },
  {
    id: 'scribe-v2-elevenlabs',
    provider: 'ElevenLabs',
    subtitle: 'Scribe v2',
    description:
      "ElevenLabs' Scribe v2 model with speaker diarization and audio event tagging.",
    languages: 'Multilingual',
    logoProvider: 'elevenlabs'
  },
  {
    id: 'saaras-v3-sarvam',
    provider: 'Sarvam AI',
    subtitle: 'Saaras v4',
    description:
      "Sarvam AI's Saaras v4 model for Indian language STT — 22 Indian languages + English with streaming support.",
    languages: '23 languages (Indian + English)',
    logoProvider: 'sarvam'
  },
  {
    id: 'aurora-xai',
    provider: 'xAI',
    subtitle: 'Aurora',
    description:
      "xAI's Aurora real-time speech model — streaming transcription via WebSocket with 25 language support.",
    languages: '25 languages',
    logoProvider: 'xai'
  },
  {
    id: 'openai-transcribe',
    provider: 'OpenAI',
    subtitle: 'OpenAI',
    description:
      'OpenAI realtime and batch transcription (gpt-live-transcribe / gpt-transcribe).',
    languages: 'Multilingual',
    logoProvider: 'openai'
  },
  {
    id: 'gemini-transcribe',
    provider: 'Google',
    subtitle: 'Gemini',
    description:
      'Gemini realtime and batch transcription (gemini-3.5-transcribe / gemini-3.5-flash).',
    languages: 'Multilingual',
    logoProvider: 'google'
  },
  {
    id: 'openrouter-transcribe',
    provider: 'OpenRouter',
    subtitle: 'OpenRouter',
    description: 'Any OpenRouter speech-to-text model through one API key.',
    languages: 'Multilingual',
    logoProvider: 'openrouter'
  },
  {
    id: 'custom-server',
    provider: 'Local / Self-hosted',
    subtitle: 'Custom Server',
    description:
      'Connect to any OpenAI-compatible transcription server running locally or in the Cloud.',
    languages: 'Auto',
    logoProvider: 'custom-server',
    wiredKind: 'custom-server'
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
    sizeLabel: '1.4 GB',
    description: 'High accuracy English transcription.',
    languages: 'English-only',
    logoProvider: 'openai'
  },
  {
    id: 'small.en',
    name: 'Small',
    sizeLabel: '465 MB',
    description: 'Professional English transcription.',
    languages: 'English-only',
    logoProvider: 'openai'
  },
  {
    id: 'base.en',
    name: 'Base',
    sizeLabel: '141 MB',
    description: 'General English use.',
    languages: 'English-only',
    logoProvider: 'openai'
  },
  {
    id: 'tiny.en',
    name: 'Tiny',
    sizeLabel: '74 MB',
    description: 'Quick English transcription.',
    languages: 'English-only',
    logoProvider: 'openai'
  }
]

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

  const [status, setStatus] = useState<SpeechProviderStatus>(
    initialStatus ?? DEFAULT_SPEECH_STATUS
  )
  const [activeGroqModal, setActiveGroqModal] = useState<GroqSpeechModelId | null>(null)
  const [isCustomModalOpen, setIsCustomModalOpen] = useState(false)
  const [comingSoonModal, setComingSoonModal] = useState<ComingSoonModalState | null>(null)
  const [confirmingDeleteModelId, setConfirmingDeleteModelId] =
    useState<LocalSpeechModelId | null>(null)
  const [deletingModelId, setDeletingModelId] = useState<LocalSpeechModelId | null>(null)
  const [actionError, setActionError] = useState<string | null>(null)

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
          setActionError(err instanceof Error ? err.message : 'Failed to load speech models.')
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
      const key = payload.modelId === 'parakeet-tdt-0.6b-v2' ? 'parakeet' : 'nemotron'
      setStatus((prev) => ({
        ...prev,
        [key]: {
          ...prev[key],
          downloaded: false,
          downloading: true,
          progress: payload.progress,
          downloadedMB: payload.downloadedMB,
          totalMB: payload.totalMB,
          error: null
        }
      }))
    }

    const applyComplete = (payload: { status: SpeechProviderStatus }): void => {
      if (cancelled) return
      setStatus(payload.status)
    }

    const applyError = (payload: LocalSpeechDownloadErrorPayload): void => {
      if (cancelled) return
      const key = payload.modelId === 'parakeet-tdt-0.6b-v2' ? 'parakeet' : 'nemotron'
      setStatus({
        ...payload.status,
        [key]: {
          ...payload.status[key],
          downloading: false,
          error: payload.cancelled ? null : (payload.status[key].error ?? payload.error)
        }
      })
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
  }, [initialStatus])

  const handleSelectModel = async (modelId: SpeechModelId): Promise<void> => {
    setActionError(null)
    try {
      const result = await window.kestrel?.selectSpeechModel?.(modelId)
      if (!result) return
      if (!result.ok) {
        setActionError(result.error ?? 'Failed to select speech model.')
        return
      }
      setStatus(result.status)
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Failed to select speech model.')
    }
  }

  const handleStartLocalDownload = async (
    modelId: LocalSpeechModelId,
    displayName: string
  ): Promise<void> => {
    setActionError(null)
    setConfirmingDeleteModelId(null)
    try {
      const result = window.kestrel?.startLocalSpeechDownload
        ? await window.kestrel.startLocalSpeechDownload(modelId)
        : modelId === 'parakeet-tdt-0.6b-v2'
          ? await window.kestrel?.startParakeetDownload?.()
          : undefined
      if (!result) return
      if (!result.ok) {
        setActionError(result.error ?? `Failed to start ${displayName} download.`)
        return
      }
      setStatus(result.status)
    } catch (err) {
      setActionError(err instanceof Error ? err.message : `Failed to start ${displayName} download.`)
    }
  }

  const handleCancelLocalDownload = async (
    modelId: LocalSpeechModelId,
    displayName: string
  ): Promise<void> => {
    setActionError(null)
    try {
      const result = window.kestrel?.cancelLocalSpeechDownload
        ? await window.kestrel.cancelLocalSpeechDownload(modelId)
        : modelId === 'parakeet-tdt-0.6b-v2'
          ? await window.kestrel?.cancelParakeetDownload?.()
          : undefined
      if (!result) return
      setStatus(result.status)
    } catch (err) {
      setActionError(
        err instanceof Error ? err.message : `Failed to cancel ${displayName} download.`
      )
    }
  }

  const handleDeleteLocalModel = async (
    modelId: LocalSpeechModelId,
    displayName: string
  ): Promise<void> => {
    setActionError(null)
    setDeletingModelId(modelId)
    try {
      const result = window.kestrel?.deleteLocalSpeechModel
        ? await window.kestrel.deleteLocalSpeechModel(modelId)
        : modelId === 'parakeet-tdt-0.6b-v2'
          ? await window.kestrel?.deleteParakeetModel?.()
          : undefined
      if (!result) return
      if (!result.ok) {
        setActionError(result.error ?? `Failed to delete ${displayName}.`)
        return
      }
      setStatus(result.status)
      setConfirmingDeleteModelId(null)
    } catch (err) {
      setActionError(err instanceof Error ? err.message : `Failed to delete ${displayName}.`)
    } finally {
      setDeletingModelId(null)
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

  const openLocalComingSoon = (spec: LocalSpeechModelSpec): void => {
    setComingSoonModal({
      title: spec.name,
      subtitle: spec.description,
      description: `${spec.name} local transcription downloads will be available in a future update. Parakeet V2 and Nemotron EN are ready to download today.`,
      logoProvider: spec.logoProvider,
      details: [
        { label: 'Size', value: spec.sizeLabel },
        { label: 'Language', value: spec.languages },
        { label: 'Status', value: 'Coming soon' }
      ]
    })
  }

  const openAddCustomApiComingSoon = (): void => {
    setComingSoonModal({
      title: 'Add Custom API',
      subtitle: 'Add multiple custom OpenAI-compatible transcription endpoints.',
      description:
        'Multiple custom API entries are coming soon. You can configure Custom Server directly from the Cloud list.',
      logoProvider: 'custom-server',
      details: [{ label: 'Status', value: 'Coming soon' }]
    })
  }

  const openCudaComingSoon = (): void => {
    setComingSoonModal({
      title: 'NVIDIA CUDA',
      subtitle: 'RTX 2000+ · ~631 MB · No CUDA install needed',
      description:
        'Downloadable NVIDIA CUDA GPU acceleration runtime support will be available in a future update.',
      icon: (
        <span className="mgr-expand-logo mgr-gpu-logo-area inline-flex items-center justify-center">
          <CudaMonitorIcon size={20} />
        </span>
      ),
      details: [
        { label: 'Requirements', value: 'RTX 2000+' },
        { label: 'Size', value: '~631 MB' },
        { label: 'Status', value: 'Coming soon' }
      ]
    })
  }

  const { parakeet, nemotron, groqTurbo, groqV3, customServer, activeModelId } = status

  const customServerMeta = customServer.configured
    ? customServer.model
      ? `${customServer.baseUrl} · ${customServer.model}`
      : customServer.baseUrl
    : undefined

  const renderLocalList = (models: LocalSpeechModelSpec[]): JSX.Element => (
    <div className="mgr-list-grid md:grid md:grid-cols-2 md:gap-x-12 @[600px]:grid-cols-2 @[600px]:gap-x-12">
      {models.map((spec, index) => {
        const showSeparator = index < models.length - 2
        if (spec.wired && isLocalSpeechModelId(spec.id)) {
          const modelId = spec.id
          const localStatus = modelId === 'parakeet-tdt-0.6b-v2' ? parakeet : nemotron
          const fallbackSizeMB = modelId === 'parakeet-tdt-0.6b-v2' ? 451 : 667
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
        }

        return (
          <LocalSpeechCard
            key={spec.id}
            spec={spec}
            sizeLabel={spec.sizeLabel}
            downloaded={false}
            downloading={false}
            active={false}
            progress={0}
            downloadedMB="0.0"
            totalMB="0.0"
            error={null}
            confirmingDelete={false}
            isDeleting={false}
            isDarkMode={isDarkMode}
            showSeparator={showSeparator}
            onSelect={() => openLocalComingSoon(spec)}
            onDownload={() => openLocalComingSoon(spec)}
            onCancelDownload={() => {}}
            onRequestDelete={() => {}}
            onCancelDelete={() => {}}
            onConfirmDelete={() => {}}
          />
        )
      })}
    </div>
  )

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

        {actionError && (
          <div
            role="alert"
            className="ai-error-container"
            style={{ marginTop: 0, marginBottom: 16 }}
          >
            <span className="test-result error">{actionError}</span>
            <button
              type="button"
              aria-label="Dismiss"
              onClick={() => setActionError(null)}
              className="ai-error-dismiss-btn"
            >
              <CloseXIcon size={14} />
            </button>
          </div>
        )}

        <div className="apps-sections-container">
          {/* Cloud Section */}
          <section className="apps-section mgr-section" aria-labelledby="speech-cloud-heading">
            <h3 id="speech-cloud-heading" className="apps-section-title">
              Cloud
            </h3>

            <div className="mgr-list-grid md:grid md:grid-cols-2 md:gap-x-12 @[600px]:grid-cols-2 @[600px]:gap-x-12">
              {CLOUD_SPEECH_MODELS.map((spec, index) => {
                const isGroqTurbo = spec.wiredKind === 'groq-turbo'
                const isGroqV3 = spec.wiredKind === 'groq-v3'
                const isCustomServer = spec.wiredKind === 'custom-server'

                const configured = isGroqTurbo
                  ? groqTurbo.configured
                  : isGroqV3
                    ? groqV3.configured
                    : isCustomServer
                      ? customServer.configured
                      : false

                const active = isGroqTurbo
                  ? activeModelId === 'whisper-large-v3-turbo-groq'
                  : isGroqV3
                    ? activeModelId === 'whisper-large-v3-groq'
                    : isCustomServer
                      ? activeModelId === 'custom-server'
                      : false

                const onSelect = isGroqTurbo
                  ? () => void handleSelectModel('whisper-large-v3-turbo-groq')
                  : isGroqV3
                    ? () => void handleSelectModel('whisper-large-v3-groq')
                    : isCustomServer
                      ? () => void handleSelectModel('custom-server')
                      : () => openCloudComingSoon(spec)

                const onOpenSettings = isGroqTurbo
                  ? () => setActiveGroqModal('whisper-large-v3-turbo-groq')
                  : isGroqV3
                    ? () => setActiveGroqModal('whisper-large-v3-groq')
                    : isCustomServer
                      ? () => setIsCustomModalOpen(true)
                      : () => openCloudComingSoon(spec)

                return (
                  <CloudSpeechCard
                    key={spec.id}
                    spec={spec}
                    metaText={isCustomServer ? customServerMeta : undefined}
                    configured={configured}
                    active={active}
                    isDarkMode={isDarkMode}
                    showSeparator={index < CLOUD_SPEECH_MODELS.length - 1}
                    onSelect={onSelect}
                    onOpenSettings={onOpenSettings}
                  />
                )
              })}

              <div className="mgr-list-card-wrapper">
                <div
                  role="button"
                  tabIndex={0}
                  aria-label="Add Custom API"
                  onClick={openAddCustomApiComingSoon}
                  onKeyDown={(e) => activateOnEnterOrSpace(e, openAddCustomApiComingSoon)}
                  className="mgr-list-card cu-create-card"
                >
                  <div className="app-row-left">
                    <div className="cu-create-tile" aria-hidden="true">
                      <PlusBoxIcon size={16} />
                    </div>
                    <div className="mgr-list-card-content">
                      <div className="mgr-list-card-name">Add Custom API</div>
                      <div className="mgr-list-card-desc">OpenAI-compatible</div>
                    </div>
                  </div>
                  <div className="mgr-list-card-action">
                    <LockProTag />
                  </div>
                </div>
              </div>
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

          {/* GPU Acceleration Section */}
          <section className="apps-section mgr-section" aria-labelledby="speech-gpu-heading">
            <h3 id="speech-gpu-heading" className="apps-section-title">
              GPU Acceleration
            </h3>

            <div className="mgr-list-grid md:grid md:grid-cols-2 md:gap-x-12 @[600px]:grid-cols-2 @[600px]:gap-x-12">
              <div className="mgr-list-card-wrapper">
                <div
                  role="button"
                  tabIndex={0}
                  aria-label="NVIDIA CUDA"
                  onClick={openCudaComingSoon}
                  onKeyDown={(e) => activateOnEnterOrSpace(e, openCudaComingSoon)}
                  className="mgr-list-card mgr-list-card-not-installed"
                >
                  <div className="app-row-left">
                    <div className="mgr-list-card-logo-area mgr-gpu-logo-area">
                      <CudaMonitorIcon size={18} />
                    </div>
                    <div className="mgr-list-card-content">
                      <div className="mgr-list-card-name">NVIDIA CUDA</div>
                      <div className="mgr-list-card-desc">
                        RTX 2000+ · ~631 MB · No CUDA install needed
                      </div>
                    </div>
                  </div>
                  <div className="mgr-list-card-action">
                    <button
                      type="button"
                      className="mgr-gpu-download-btn"
                      title="Download GPU acceleration"
                      aria-label="Download GPU acceleration"
                      onClick={(e) => {
                        e.stopPropagation()
                        openCudaComingSoon()
                      }}
                    >
                      <DownloadIcon size={14} />
                    </button>
                  </div>
                </div>
              </div>
            </div>
          </section>
        </div>
      </div>

      <GroqSpeechModal
        modelId={activeGroqModal}
        status={status}
        onClose={() => setActiveGroqModal(null)}
        onUpdated={setStatus}
        isDarkMode={isDarkMode}
        portal={portal}
      />

      <CustomSpeechServerModal
        isOpen={isCustomModalOpen}
        status={status}
        onClose={() => setIsCustomModalOpen(false)}
        onUpdated={setStatus}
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
