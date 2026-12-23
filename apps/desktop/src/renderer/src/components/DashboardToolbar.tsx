import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { JSX } from 'react'
import { AISparkleIcon, MicIcon } from './dashboard-icons'
import { SendFeedbackModal } from './SendFeedbackModal'
import { ToolbarActions } from './ToolbarActions'
import { useSystemTheme } from '../context/ThemeContext'
import { ProviderLogo, resolveProviderLogoMeta } from '../features/models/ProviderLogos'
import { getCloudSpeechProviderEntry, SPEECH_MODEL_LABELS } from '../features/models/ModelShared'
import {
  isCloudByokSpeechModelId,
  LANGUAGE_MODEL_PROVIDER_META,
  type LanguageModelStatus,
  type SpeechModelId,
  type SpeechProviderStatus
} from '../../../shared/types'

export type DashboardView = 'overview' | 'history'

export interface DashboardToolbarProps {
  view: DashboardView
  onViewChange: (view: DashboardView) => void
  onOpenSpeechModels: () => void
  onOpenLanguageModels: () => void
  onOpenSettings: () => void
  onOpenHelpCenter: () => void
  userName?: string
}

interface ToolbarTab {
  id: DashboardView
  label: string
}

const TOOLBAR_TABS: ToolbarTab[] = [
  { id: 'overview', label: 'Overview' },
  { id: 'history', label: 'History' }
]

/** Small chat-bubble glyph for the Feedback & support pill. */
function FeedbackIcon(): JSX.Element {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
    </svg>
  )
}

/** True only when the active speech model is actually downloaded or configured. */
function isSpeechModelReady(
  status: SpeechProviderStatus | null,
  modelId: SpeechModelId | null
): boolean {
  if (!status || !modelId) return false
  if (modelId === 'parakeet-tdt-0.6b-v2') return status.parakeet.downloaded
  if (modelId === 'nemotron-streaming-en') return status.nemotron.downloaded
  if (
    modelId === 'medium.en' ||
    modelId === 'small.en' ||
    modelId === 'base.en' ||
    modelId === 'tiny.en'
  ) {
    return status.whisper[modelId]?.downloaded ?? false
  }
  if (modelId === 'custom-server') return status.customServer.configured
  if (isCloudByokSpeechModelId(modelId)) {
    return getCloudSpeechProviderEntry(status, modelId).configured
  }
  return false
}

/** Short display label for speech models: "Parakeet V2" -> "Parakeet". */
export function speechModelChipLabel(modelId: SpeechModelId | null): string {
  if (!modelId) return 'Speech'
  if (modelId.startsWith('parakeet')) return 'Parakeet'
  if (modelId.startsWith('nemotron')) return 'Nemotron'
  if (modelId.startsWith('whisper')) return 'Whisper'
  if (modelId.startsWith('nova')) return 'Nova'
  if (modelId.startsWith('saaras')) return 'Saaras'
  if (modelId === 'openai-transcribe') return 'OpenAI'
  if (modelId.startsWith('gemini')) return 'Gemini'
  if (modelId.startsWith('openrouter')) return 'OpenRouter'
  if (modelId === 'custom-server') return 'Custom'
  const label = SPEECH_MODEL_LABELS[modelId] ?? 'Speech'
  return label.replace(/\s*\([^)]*\)/g, '').replace(/\s+v\d+$/i, '').trim() || 'Speech'
}

export function DashboardToolbar({
  view,
  onViewChange,
  onOpenSpeechModels,
  onOpenLanguageModels,
  onOpenSettings,
  onOpenHelpCenter,
  userName
}: DashboardToolbarProps): JSX.Element {
  const { isDarkMode } = useSystemTheme()
  const [speechStatus, setSpeechStatus] = useState<SpeechProviderStatus | null>(null)
  const [languageStatus, setLanguageStatus] = useState<LanguageModelStatus | null>(null)

  const navRef = useRef<HTMLDivElement>(null)
  const tabRefs = useRef<Record<string, HTMLButtonElement | null>>({})
  const [indicator, setIndicator] = useState({ left: 0, width: 0, ready: false })
  const [isFeedbackOpen, setFeedbackOpen] = useState(false)

  useEffect(() => {
    const kestrel = typeof window !== 'undefined' ? window.kestrel : undefined
    let alive = true

    if (typeof kestrel?.getSpeechStatus === 'function') {
      void Promise.resolve(kestrel.getSpeechStatus())
        .then((status) => {
          if (alive) setSpeechStatus(status)
        })
        .catch(() => undefined)
    }
    if (typeof kestrel?.getLanguageModelStatus === 'function') {
      void Promise.resolve(kestrel.getLanguageModelStatus())
        .then((status) => {
          if (alive) setLanguageStatus(status)
        })
        .catch(() => undefined)
    }

    const offSpeech = kestrel?.onSpeechStatusChanged?.((status) => setSpeechStatus(status))
    const offLanguage = kestrel?.onLanguageModelChanged?.((status) => setLanguageStatus(status))

    return () => {
      alive = false
      offSpeech?.()
      offLanguage?.()
    }
  }, [])

  useLayoutEffect(() => {
    const measure = (): void => {
      const nav = navRef.current
      const active = tabRefs.current[view]
      if (!nav || !active) return
      const navRect = nav.getBoundingClientRect()
      const tabRect = active.getBoundingClientRect()
      setIndicator({
        left: tabRect.left - navRect.left,
        width: tabRect.width,
        ready: true
      })
    }

    measure()
    const observer = new ResizeObserver(measure)
    if (navRef.current) observer.observe(navRef.current)
    return () => observer.disconnect()
  }, [view])

  const speechModelId = speechStatus?.activeModelId ?? null
  const speechLabel = speechModelChipLabel(speechModelId)
  const showSpeechBadge = isSpeechModelReady(speechStatus, speechModelId)
  const showLanguageBadge = Boolean(languageStatus?.connected)

  const languageProvider = languageStatus?.provider ?? null
  const languageMeta = languageProvider ? LANGUAGE_MODEL_PROVIDER_META[languageProvider] : null
  const languageLabel =
    languageMeta?.name ??
    (languageProvider
      ? languageProvider.charAt(0).toUpperCase() + languageProvider.slice(1)
      : 'Language')
  const languageTooltip = languageStatus
    ? `${languageLabel} · ${languageStatus.model}${languageStatus.connected ? '' : ' · not connected'}`
    : 'Choose a language model'

  const speechTooltip = speechModelId
    ? `${SPEECH_MODEL_LABELS[speechModelId] ?? speechLabel} · speech model`
    : 'Choose a speech model'

  return (
    <div className="dashboard-toolbar">
      <div className="dashboard-toolbar-left">
        <button
          type="button"
          className="vowen-feedback-pill"
          onClick={() => setFeedbackOpen(true)}
        >
          <span className="vowen-feedback-icon">
            <FeedbackIcon />
          </span>
          <span>Feedback &amp; support</span>
        </button>
      </div>

      <div className="dashboard-toolbar-center">
        <div className="home-pill-nav" ref={navRef} role="tablist" aria-label="Dashboard view">
          <span
            className="pill-nav-indicator"
            aria-hidden="true"
            style={{
              transform: `translateX(${indicator.left}px)`,
              width: `${indicator.width}px`,
              opacity: indicator.ready ? 1 : 0
            }}
          />
          {TOOLBAR_TABS.map((tab) => {
            const isActive = view === tab.id
            return (
              <button
                key={tab.id}
                ref={(node) => {
                  tabRefs.current[tab.id] = node
                }}
                type="button"
                role="tab"
                aria-selected={isActive}
                className={`home-pill${isActive ? ' is-active' : ''}`}
                onClick={() => onViewChange(tab.id)}
              >
                {tab.label}
              </button>
            )
          })}
        </div>
      </div>

      <div className="dashboard-toolbar-right">
        {showSpeechBadge && (
          <button
            type="button"
            className="toolbar-model-indicator"
            onClick={onOpenSpeechModels}
            title={speechTooltip}
            aria-label={speechTooltip}
          >
            {speechModelId && resolveProviderLogoMeta(speechModelId) ? (
              <ProviderLogo
                provider={speechModelId}
                variant="raw"
                size={14}
                isDarkMode={isDarkMode}
                className="toolbar-model-logo"
                alt=""
              />
            ) : (
              <MicIcon width={14} height={14} className="toolbar-model-glyph" />
            )}
            <span className="toolbar-model-label">{speechLabel}</span>
          </button>
        )}

        {showLanguageBadge && (
          <button
            type="button"
            className="toolbar-model-indicator"
            onClick={onOpenLanguageModels}
            title={languageTooltip}
            aria-label={languageTooltip}
          >
            {languageProvider && resolveProviderLogoMeta(languageProvider) ? (
              <ProviderLogo
                provider={languageProvider}
                variant="raw"
                size={14}
                isDarkMode={isDarkMode}
                className="toolbar-model-logo"
                alt=""
              />
            ) : (
              <AISparkleIcon
                width={14}
                height={14}
                className="toolbar-model-glyph"
                aria-hidden="true"
              />
            )}
            <span className="toolbar-model-label">{languageLabel}</span>
          </button>
        )}

        <ToolbarActions
          onOpenSettings={onOpenSettings}
          onOpenHelpCenter={onOpenHelpCenter}
          userName={userName}
        />
      </div>

      <SendFeedbackModal isOpen={isFeedbackOpen} onClose={() => setFeedbackOpen(false)} />
    </div>
  )
}
