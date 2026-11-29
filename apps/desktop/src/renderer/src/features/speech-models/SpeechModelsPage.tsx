import { useEffect, useState, type JSX, type KeyboardEvent, type ReactNode } from 'react'
import {
  CloudIcon,
  CpuIcon,
  DownloadIcon,
  ServerIcon,
  TrashIcon
} from '../../components/dashboard-icons'
import { SettingsGearIcon } from '../profile/icons'
import { useSystemTheme } from '../../context/ThemeContext'
import type {
  GroqSpeechModelId,
  SpeechModelId,
  SpeechProviderStatus
} from '../../../../shared/types'
import {
  ActiveCheckBadge,
  getModelCardStyle,
  GroqBrandMark
} from '../models/ModelShared'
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

interface CloudProviderCardProps {
  title: string
  subtitle: string
  description: string
  metaText?: string
  icon: ReactNode
  configured: boolean
  active: boolean
  isDarkMode: boolean
  onSelect: () => void
  onOpenSettings: () => void
}

function CloudProviderCard({
  title,
  subtitle,
  description,
  metaText,
  icon,
  configured,
  active,
  isDarkMode,
  onSelect,
  onOpenSettings
}: CloudProviderCardProps): JSX.Element {
  const handleCardActivate = (): void => {
    if (configured) {
      onSelect()
    } else {
      onOpenSettings()
    }
  }

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault()
      handleCardActivate()
    }
  }

  return (
    <div
      role="button"
      tabIndex={0}
      aria-pressed={configured ? active : undefined}
      aria-label={`${title} ${subtitle}`}
      onClick={handleCardActivate}
      onKeyDown={handleKeyDown}
      className={`rounded-2xl p-4 flex flex-col justify-between gap-4 transition-all cursor-pointer select-none ${
        isDarkMode ? 'hover:brightness-110' : 'hover:brightness-98'
      }`}
      style={getModelCardStyle(active, isDarkMode)}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-start gap-3 min-w-0">
          {icon}
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <span
                className={`text-xs font-medium ${
                  isDarkMode ? 'text-gray-400' : 'text-gray-500'
                }`}
              >
                {title}
              </span>
            </div>
            <h3
              className={`text-sm font-semibold mt-0.5 leading-snug ${
                isDarkMode ? 'text-white' : 'text-gray-900'
              }`}
            >
              {subtitle}
            </h3>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {active && <ActiveCheckBadge isDarkMode={isDarkMode} />}
          {configured ? (
            <button
              type="button"
              aria-label={`Configure ${title} ${subtitle}`}
              title={`Configure ${subtitle}`}
              onClick={(e) => {
                e.stopPropagation()
                onOpenSettings()
              }}
              className={`inline-flex items-center justify-center w-8 h-8 rounded-lg border transition-colors cursor-pointer ${
                isDarkMode
                  ? 'border-white/10 text-gray-300 hover:bg-white/10 hover:text-white'
                  : 'border-gray-200 text-gray-600 hover:bg-gray-100 hover:text-gray-900'
              }`}
            >
              <SettingsGearIcon size={15} />
            </button>
          ) : (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation()
                onOpenSettings()
              }}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors cursor-pointer ${
                isDarkMode
                  ? 'bg-white/5 border-white/15 text-gray-200 hover:bg-white/10 hover:text-white'
                  : 'bg-gray-100 border-gray-200 text-gray-800 hover:bg-gray-200'
              }`}
            >
              Setup
            </button>
          )}
        </div>
      </div>

      <div className="space-y-1.5">
        <p
          className={`text-xs leading-relaxed ${
            isDarkMode ? 'text-gray-400' : 'text-gray-600'
          }`}
        >
          {description}
        </p>
        {metaText && (
          <p
            className={`text-xs truncate font-mono ${
              isDarkMode ? 'text-gray-500' : 'text-gray-500'
            }`}
          >
            {metaText}
          </p>
        )}
      </div>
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
  const [confirmingDeleteParakeet, setConfirmingDeleteParakeet] = useState(false)
  const [isDeletingParakeet, setIsDeletingParakeet] = useState(false)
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

    const unsubProgress = window.kestrel?.onParakeetDownloadProgress?.((payload) => {
      if (cancelled) return
      setStatus((prev) => ({
        ...prev,
        parakeet: {
          ...prev.parakeet,
          downloaded: false,
          downloading: true,
          progress: payload.progress,
          downloadedMB: payload.downloadedMB,
          totalMB: payload.totalMB,
          error: null
        }
      }))
    })

    const unsubComplete = window.kestrel?.onParakeetDownloadComplete?.((payload) => {
      if (cancelled) return
      setStatus(payload.status)
    })

    const unsubError = window.kestrel?.onParakeetDownloadError?.((payload) => {
      if (cancelled) return
      setStatus({
        ...payload.status,
        parakeet: {
          ...payload.status.parakeet,
          downloading: false,
          error: payload.cancelled ? null : (payload.status.parakeet.error ?? payload.error)
        }
      })
    })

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

  const handleStartParakeetDownload = async (): Promise<void> => {
    setActionError(null)
    setConfirmingDeleteParakeet(false)
    try {
      const result = await window.kestrel?.startParakeetDownload?.()
      if (!result) return
      if (!result.ok) {
        setActionError(result.error ?? 'Failed to start Parakeet download.')
        return
      }
      setStatus(result.status)
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Failed to start Parakeet download.')
    }
  }

  const handleCancelParakeetDownload = async (): Promise<void> => {
    setActionError(null)
    try {
      const result = await window.kestrel?.cancelParakeetDownload?.()
      if (!result) return
      setStatus(result.status)
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Failed to cancel Parakeet download.')
    }
  }

  const handleDeleteParakeet = async (): Promise<void> => {
    setActionError(null)
    setIsDeletingParakeet(true)
    try {
      const result = await window.kestrel?.deleteParakeetModel?.()
      if (!result) return
      if (!result.ok) {
        setActionError(result.error ?? 'Failed to delete Parakeet V2.')
        return
      }
      setStatus(result.status)
      setConfirmingDeleteParakeet(false)
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Failed to delete Parakeet V2.')
    } finally {
      setIsDeletingParakeet(false)
    }
  }

  const { parakeet, groqTurbo, groqV3, customServer, activeModelId } = status
  const parakeetActive = parakeet.downloaded && activeModelId === 'parakeet-tdt-0.6b-v2'
  const parakeetSizeMB = parakeet.sizeMB || 451

  return (
    <div className="speech-models-page @container w-full min-w-0 pb-8 space-y-6">
      <header className="space-y-1.5">
        <h1
          className={`text-2xl font-bold tracking-tight ${
            isDarkMode ? 'text-white' : 'text-gray-900'
          }`}
        >
          Choose your transcription engine.
        </h1>
        <p className={`text-sm ${isDarkMode ? 'text-gray-400' : 'text-gray-600'}`}>
          Smaller models are faster. Larger models are more accurate. Pick what fits your workflow.
        </p>
      </header>

      {actionError && (
        <div
          role="alert"
          className={`flex items-center justify-between gap-3 rounded-xl px-4 py-3 text-xs border ${
            isDarkMode
              ? 'bg-red-500/10 border-red-500/30 text-red-300'
              : 'bg-red-50 border-red-200 text-red-700'
          }`}
        >
          <span>{actionError}</span>
          <button
            type="button"
            onClick={() => setActionError(null)}
            className="font-medium underline-offset-2 hover:underline cursor-pointer shrink-0"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Cloud Section */}
      <section className="space-y-3" aria-labelledby="speech-cloud-heading">
        <div className="flex items-center gap-2">
          <CloudIcon
            size={18}
            className={isDarkMode ? 'text-gray-300' : 'text-gray-700'}
          />
          <h2
            id="speech-cloud-heading"
            className={`text-sm font-semibold ${
              isDarkMode ? 'text-gray-100' : 'text-gray-900'
            }`}
          >
            Cloud
          </h2>
        </div>

        <div className="grid grid-cols-1 @[600px]:grid-cols-2 gap-3">
          <CloudProviderCard
            title="Groq"
            subtitle="Whisper Large v3 Turbo"
            description="Whisper Large v3 Turbo model with Groq's lightning-speed inference"
            icon={<GroqBrandMark size="md" isDarkMode={isDarkMode} />}
            configured={groqTurbo.configured}
            active={activeModelId === 'whisper-large-v3-turbo-groq'}
            isDarkMode={isDarkMode}
            onSelect={() => void handleSelectModel('whisper-large-v3-turbo-groq')}
            onOpenSettings={() => setActiveGroqModal('whisper-large-v3-turbo-groq')}
          />

          <CloudProviderCard
            title="Groq"
            subtitle="Whisper Large v3"
            description="Full Whisper Large v3 model on Groq — higher accuracy"
            icon={<GroqBrandMark size="md" isDarkMode={isDarkMode} />}
            configured={groqV3.configured}
            active={activeModelId === 'whisper-large-v3-groq'}
            isDarkMode={isDarkMode}
            onSelect={() => void handleSelectModel('whisper-large-v3-groq')}
            onOpenSettings={() => setActiveGroqModal('whisper-large-v3-groq')}
          />

          <CloudProviderCard
            title="Local / Self-hosted"
            subtitle="Custom Server"
            description="Connect to any OpenAI-compatible transcription server running locally or in the Cloud"
            metaText={
              customServer.configured
                ? customServer.model
                  ? `${customServer.baseUrl} · ${customServer.model}`
                  : customServer.baseUrl
                : undefined
            }
            icon={
              <span
                aria-hidden="true"
                className={`inline-flex items-center justify-center w-9 h-9 rounded-xl shrink-0 border ${
                  isDarkMode
                    ? 'bg-white/5 border-white/10 text-gray-300'
                    : 'bg-gray-100 border-gray-200 text-gray-700'
                }`}
              >
                <ServerIcon size={18} />
              </span>
            }
            configured={customServer.configured}
            active={activeModelId === 'custom-server'}
            isDarkMode={isDarkMode}
            onSelect={() => void handleSelectModel('custom-server')}
            onOpenSettings={() => setIsCustomModalOpen(true)}
          />
        </div>
      </section>

      {/* Local Section */}
      <section className="space-y-3" aria-labelledby="speech-local-heading">
        <div className="flex items-center gap-2">
          <CpuIcon
            size={18}
            className={isDarkMode ? 'text-gray-300' : 'text-gray-700'}
          />
          <h2
            id="speech-local-heading"
            className={`text-sm font-semibold ${
              isDarkMode ? 'text-gray-100' : 'text-gray-900'
            }`}
          >
            Local
          </h2>
        </div>

        <p
          className={`text-xs font-medium uppercase tracking-wider ${
            isDarkMode ? 'text-gray-400' : 'text-gray-500'
          }`}
        >
          English Only
        </p>

        <div
          role={parakeet.downloaded ? 'button' : undefined}
          tabIndex={parakeet.downloaded ? 0 : undefined}
          aria-pressed={parakeet.downloaded ? parakeetActive : undefined}
          aria-label="Parakeet V2"
          onClick={() => {
            if (parakeet.downloaded) {
              void handleSelectModel('parakeet-tdt-0.6b-v2')
            }
          }}
          onKeyDown={(e) => {
            if (parakeet.downloaded && (e.key === 'Enter' || e.key === ' ')) {
              e.preventDefault()
              void handleSelectModel('parakeet-tdt-0.6b-v2')
            }
          }}
          className={`rounded-2xl p-4 space-y-3 transition-all ${
            parakeet.downloaded ? 'cursor-pointer select-none' : ''
          }`}
          style={getModelCardStyle(parakeetActive, isDarkMode)}
        >
          <div className="flex items-start justify-between gap-4">
            <div className="min-w-0 space-y-1">
              <div className="flex items-center gap-2 flex-wrap">
                <h3
                  className={`text-sm font-semibold ${
                    isDarkMode ? 'text-white' : 'text-gray-900'
                  }`}
                >
                  Parakeet V2
                </h3>
                <span
                  className={`px-2 py-0.5 rounded-full text-xs font-medium ${
                    isDarkMode ? 'bg-white/10 text-gray-300' : 'bg-gray-100 text-gray-700'
                  }`}
                >
                  {`${parakeetSizeMB} MB`}
                </span>
              </div>
              <p className={`text-xs leading-relaxed ${isDarkMode ? 'text-gray-400' : 'text-gray-600'}`}>
                NVIDIA Parakeet v2 — English-only, fastest streaming
              </p>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              {parakeetActive && <ActiveCheckBadge isDarkMode={isDarkMode} />}

              {parakeet.downloading ? (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation()
                    void handleCancelParakeetDownload()
                  }}
                  className={`px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors cursor-pointer ${
                    isDarkMode
                      ? 'border-white/15 text-gray-300 hover:bg-white/10'
                      : 'border-gray-300 text-gray-700 hover:bg-gray-100'
                  }`}
                >
                  Cancel
                </button>
              ) : parakeet.downloaded ? (
                <button
                  type="button"
                  aria-label="Delete Parakeet V2"
                  onClick={(e) => {
                    e.stopPropagation()
                    setConfirmingDeleteParakeet(true)
                  }}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors cursor-pointer ${
                    isDarkMode
                      ? 'border-red-500/30 text-red-400 hover:bg-red-500/10'
                      : 'border-red-200 text-red-600 hover:bg-red-50'
                  }`}
                >
                  <TrashIcon size={13} />
                  <span>Delete</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => void handleStartParakeetDownload()}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                    isDarkMode
                      ? 'bg-white text-zinc-900 hover:bg-gray-200'
                      : 'bg-zinc-900 text-white hover:bg-zinc-800'
                  }`}
                >
                  <DownloadIcon size={13} />
                  <span>{parakeet.error ? 'Retry' : 'Download'}</span>
                </button>
              )}
            </div>
          </div>

          {parakeet.downloading && (
            <div className="space-y-1.5" onClick={(e) => e.stopPropagation()}>
              <div className="flex items-center justify-between text-xs">
                <span className={isDarkMode ? 'text-gray-300' : 'text-gray-700'}>
                  Downloading Parakeet V2...
                </span>
                <span className={`font-mono ${isDarkMode ? 'text-gray-400' : 'text-gray-500'}`}>
                  {`${parakeet.progress}% · ${parakeet.downloadedMB} / ${parakeet.totalMB} MB`}
                </span>
              </div>
              <div
                role="progressbar"
                aria-label="Parakeet V2 download progress"
                aria-valuenow={parakeet.progress}
                aria-valuemin={0}
                aria-valuemax={100}
                className={`w-full h-2 rounded-full overflow-hidden ${
                  isDarkMode ? 'bg-white/10' : 'bg-gray-200'
                }`}
              >
                <div
                  className={`h-full rounded-full transition-all duration-150 ${
                    isDarkMode ? 'bg-white' : 'bg-zinc-900'
                  }`}
                  style={{ width: `${Math.min(100, Math.max(0, parakeet.progress))}%` }}
                />
              </div>
            </div>
          )}

          {!parakeet.downloading && parakeet.error && (
            <div
              role="alert"
              className={`rounded-lg px-3 py-2 text-xs border ${
                isDarkMode
                  ? 'bg-red-500/10 border-red-500/30 text-red-300'
                  : 'bg-red-50 border-red-200 text-red-700'
              }`}
            >
              {parakeet.error}
            </div>
          )}

          {parakeet.downloaded && confirmingDeleteParakeet && (
            <div
              onClick={(e) => e.stopPropagation()}
              className={`flex items-center justify-between gap-3 rounded-xl px-3.5 py-2.5 border ${
                isDarkMode
                  ? 'bg-red-500/10 border-red-500/25 text-gray-100'
                  : 'bg-red-50 border-red-200 text-gray-900'
              }`}
            >
              <span className="text-xs">
                {`Delete Parakeet V2 (${parakeetSizeMB} MB) from disk?`}
              </span>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  disabled={isDeletingParakeet}
                  onClick={() => setConfirmingDeleteParakeet(false)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors cursor-pointer ${
                    isDarkMode
                      ? 'border-white/15 text-gray-300 hover:bg-white/5'
                      : 'border-gray-300 text-gray-700 hover:bg-gray-100'
                  }`}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={isDeletingParakeet}
                  onClick={() => void handleDeleteParakeet()}
                  className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-red-600 text-white hover:bg-red-700 transition-colors cursor-pointer disabled:opacity-50"
                >
                  {isDeletingParakeet ? 'Deleting...' : 'Confirm Delete'}
                </button>
              </div>
            </div>
          )}
        </div>
      </section>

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
    </div>
  )
}

export default SpeechModelsPage
