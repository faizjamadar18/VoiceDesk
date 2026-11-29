import { useEffect, useState, type JSX, type KeyboardEvent } from 'react'
import { SettingsGearIcon } from '../profile/icons'
import { useSystemTheme } from '../../context/ThemeContext'
import {
  GROQ_LANGUAGE_MODELS,
  type LanguageModelStatus
} from '../../../../shared/types'
import {
  ActiveCheckBadge,
  getModelCardStyle,
  GroqBrandMark
} from '../models/ModelShared'
import { GroqLanguageModelModal } from './GroqLanguageModelModal'

export const DEFAULT_LANGUAGE_MODEL_STATUS: LanguageModelStatus = {
  provider: 'groq',
  connected: false,
  model: GROQ_LANGUAGE_MODELS[0]?.id ?? 'openai/gpt-oss-20b',
  availableModels: GROQ_LANGUAGE_MODELS.map((option) => ({ ...option })),
  maskedKey: null,
  visionModel: 'qwen/qwen3.8-27b',
  hasReusableSpeechGroqKey: false
}

export interface LanguageModelsPageProps {
  initialStatus?: LanguageModelStatus
  isDarkMode?: boolean
  portal?: boolean
}

export function LanguageModelsPage({
  initialStatus,
  isDarkMode: propIsDarkMode,
  portal = true
}: LanguageModelsPageProps): JSX.Element {
  const { isDarkMode: contextIsDarkMode } = useSystemTheme()
  const isDarkMode = propIsDarkMode ?? contextIsDarkMode

  const [status, setStatus] = useState<LanguageModelStatus>(
    initialStatus ?? DEFAULT_LANGUAGE_MODEL_STATUS
  )
  const [isModalOpen, setIsModalOpen] = useState(false)
  const [statusToast, setStatusToast] = useState<string | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false

    const load = async (): Promise<void> => {
      try {
        const fetched = await window.kestrel?.getLanguageModelStatus?.()
        if (!cancelled && fetched) {
          setStatus(fetched)
        }
      } catch (err) {
        if (!cancelled) {
          setLoadError(err instanceof Error ? err.message : 'Failed to load language model status.')
        }
      }
    }

    if (!initialStatus) {
      void load()
    }

    const unsubscribe = window.kestrel?.onLanguageModelChanged?.((next) => {
      if (!cancelled) {
        setStatus(next)
      }
    })

    return () => {
      cancelled = true
      unsubscribe?.()
    }
  }, [initialStatus])

  const handleCardKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault()
      setIsModalOpen(true)
    }
  }

  const visionModel = status.visionModel || 'qwen/qwen3.8-27b'

  return (
    <div className="language-models-page @container w-full min-w-0 pb-8 space-y-6">
      <header className="space-y-1.5">
        <h1
          className={`text-2xl font-bold tracking-tight ${
            isDarkMode ? 'text-white' : 'text-gray-900'
          }`}
        >
          Language models
        </h1>
        <p className={`text-sm ${isDarkMode ? 'text-gray-400' : 'text-gray-600'}`}>
          Connect Groq with your own API key to power AI polishing, Screen Q&amp;A, and Agent Mode.
        </p>
      </header>

      {loadError && (
        <div
          role="alert"
          className={`rounded-xl px-4 py-3 text-xs border ${
            isDarkMode
              ? 'bg-red-500/10 border-red-500/30 text-red-300'
              : 'bg-red-50 border-red-200 text-red-700'
          }`}
        >
          {loadError}
        </div>
      )}

      {statusToast && (
        <div
          role="status"
          className={`flex items-center justify-between gap-3 rounded-xl px-4 py-3 text-xs border ${
            isDarkMode
              ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'
              : 'bg-emerald-50 border-emerald-200 text-emerald-800'
          }`}
        >
          <span className="font-medium">{statusToast}</span>
          <button
            type="button"
            onClick={() => setStatusToast(null)}
            className="underline-offset-2 hover:underline cursor-pointer shrink-0"
          >
            Dismiss
          </button>
        </div>
      )}

      <div
        role="button"
        tabIndex={0}
        aria-label="Configure Groq language model"
        onClick={() => setIsModalOpen(true)}
        onKeyDown={handleCardKeyDown}
        className={`rounded-2xl p-5 flex items-start justify-between gap-4 transition-all cursor-pointer select-none ${
          isDarkMode ? 'hover:brightness-110' : 'hover:brightness-98'
        }`}
        style={getModelCardStyle(status.connected, isDarkMode)}
      >
        <div className="flex items-start gap-3.5 min-w-0">
          <GroqBrandMark size="lg" isDarkMode={isDarkMode} />
          <div className="min-w-0 space-y-1.5">
            <h2
              className={`text-base font-semibold leading-snug ${
                isDarkMode ? 'text-white' : 'text-gray-900'
              }`}
            >
              Groq
            </h2>
            <p className={`text-xs leading-relaxed ${isDarkMode ? 'text-gray-400' : 'text-gray-600'}`}>
              Fast inference for Agent Mode, polishing, and Screen Q&amp;A
            </p>

            {status.connected && (
              <div className="flex items-center gap-2 flex-wrap pt-1">
                <span
                  className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-mono border ${
                    isDarkMode
                      ? 'bg-white/10 border-white/15 text-gray-100'
                      : 'bg-gray-100 border-gray-200 text-gray-800'
                  }`}
                >
                  {status.model}
                </span>
                <span
                  className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-mono border ${
                    isDarkMode
                      ? 'bg-white/5 border-white/10 text-gray-300'
                      : 'bg-gray-50 border-gray-200 text-gray-600'
                  }`}
                >
                  Screen vision: {visionModel}
                </span>
              </div>
            )}
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {status.connected ? (
            <>
              <ActiveCheckBadge isDarkMode={isDarkMode} />
              <button
                type="button"
                aria-label="Configure Groq language model settings"
                title="Configure Groq"
                onClick={(e) => {
                  e.stopPropagation()
                  setIsModalOpen(true)
                }}
                className={`inline-flex items-center justify-center w-8 h-8 rounded-lg border transition-colors cursor-pointer ${
                  isDarkMode
                    ? 'border-white/10 text-gray-300 hover:bg-white/10 hover:text-white'
                    : 'border-gray-200 text-gray-600 hover:bg-gray-100 hover:text-gray-900'
                }`}
              >
                <SettingsGearIcon size={15} />
              </button>
            </>
          ) : (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation()
                setIsModalOpen(true)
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

      <GroqLanguageModelModal
        isOpen={isModalOpen}
        status={status}
        onClose={() => setIsModalOpen(false)}
        onConnected={(nextStatus, connectedModel) => {
          setStatus(nextStatus)
          setStatusToast(`Connected Groq - ${connectedModel}`)
        }}
        onDisconnected={(nextStatus) => {
          setStatus(nextStatus)
          setStatusToast(null)
        }}
        isDarkMode={isDarkMode}
        portal={portal}
      />
    </div>
  )
}

export default LanguageModelsPage
