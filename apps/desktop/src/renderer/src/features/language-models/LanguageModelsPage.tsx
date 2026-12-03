import { useEffect, useState, type JSX, type KeyboardEvent } from 'react'
import { LanguageModelsIcon } from '../../components/dashboard-icons'
import { useSystemTheme } from '../../context/ThemeContext'
import {
  GROQ_LANGUAGE_MODELS,
  LANGUAGE_MODEL_PROVIDERS,
  type LanguageModelOption,
  type LanguageModelProviderId,
  type LanguageModelStatus,
  type LanguageProviderStatusEntry
} from '../../../../shared/types'
import { ActiveCheckTag, CloseXIcon, GearIcon, PlusBoxIcon, ProviderLogo } from '../models/ProviderLogos'
import { isLanguageProviderConnected, LanguageProviderModal } from './LanguageProviderModal'

function buildDefaultProviders(): Record<string, LanguageProviderStatusEntry> {
  const providers: Record<string, LanguageProviderStatusEntry> = {}
  for (const meta of LANGUAGE_MODEL_PROVIDERS) {
    providers[meta.id] = {
      provider: meta.id,
      connected: false,
      model: meta.defaultModel,
      maskedKey: null,
      hasSavedKey: false
    }
  }
  return providers
}

export const DEFAULT_LANGUAGE_MODEL_STATUS: LanguageModelStatus = {
  provider: 'groq',
  connected: false,
  model: GROQ_LANGUAGE_MODELS[0]?.id ?? 'openai/gpt-oss-20b',
  availableModels: GROQ_LANGUAGE_MODELS.map((option) => ({ ...option })),
  maskedKey: null,
  hasReusableSpeechGroqKey: false,
  providers: buildDefaultProviders(),
  customApiEntries: [],
  learnedTextOnlyModels: {}
}

export interface LanguageModelsPageProps {
  initialStatus?: LanguageModelStatus
  isDarkMode?: boolean
  portal?: boolean
}

interface ProviderCardDescriptor {
  id: LanguageModelProviderId
  name: string
  sublabel: string
  logoProvider: string
}

function handleActivateKeyDown(
  event: KeyboardEvent<HTMLDivElement>,
  onActivate: () => void
): void {
  if (event.key === 'Enter' || event.key === ' ') {
    event.preventDefault()
    onActivate()
  }
}

interface LanguageProviderCardProps {
  item: ProviderCardDescriptor
  isConnected: boolean
  isActive: boolean
  isDarkMode: boolean
  showSeparator?: boolean
  onCardClick: () => void
  onOpenSettings: () => void
}

function LanguageProviderCard({
  item,
  isConnected,
  isActive,
  isDarkMode,
  showSeparator = true,
  onCardClick,
  onOpenSettings
}: LanguageProviderCardProps): JSX.Element {
  const cardClasses = [
    'mgr-list-card',
    isActive ? 'mgr-list-card-active' : '',
    !isConnected && !isActive ? 'mgr-list-card-not-installed' : ''
  ]
    .filter(Boolean)
    .join(' ')

  const logoAreaClass = `mgr-list-card-logo-area${
    item.id === 'openai' ? ' mgr-list-card-logo-openai' : ''
  }`

  return (
    <div className="mgr-list-card-wrapper">
      <div
        role="button"
        tabIndex={0}
        aria-pressed={isConnected ? isActive : undefined}
        aria-label={item.name}
        onClick={onCardClick}
        onKeyDown={(e) => handleActivateKeyDown(e, onCardClick)}
        className={cardClasses}
      >
        <div className="app-row-left">
          <div className={logoAreaClass}>
            <ProviderLogo
              provider={item.logoProvider}
              variant="card"
              inactive={!isActive && !isConnected}
              isDarkMode={isDarkMode}
              alt={item.name}
            />
          </div>

          <div className="mgr-list-card-content">
            <div className="mgr-list-card-name">{item.name}</div>
            <div className="mgr-list-card-desc" title={item.sublabel}>
              {item.sublabel}
            </div>
          </div>
        </div>

        <div className="mgr-list-card-action">
          {isActive && <ActiveCheckTag />}
          {isConnected ? (
            <button
              type="button"
              aria-label={`Configure ${item.name} language model settings`}
              title={`Configure ${item.name}`}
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
  const [modalProviderId, setModalProviderId] = useState<LanguageModelProviderId | null>(null)
  const [openRouterModels, setOpenRouterModels] = useState<readonly LanguageModelOption[] | null>(
    null
  )
  const [openRouterModelsLoading, setOpenRouterModelsLoading] = useState<boolean>(() =>
    Boolean(typeof window !== 'undefined' && window.kestrel?.fetchOpenRouterModels)
  )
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

  useEffect(() => {
    let cancelled = false
    const fetcher = window.kestrel?.fetchOpenRouterModels
    if (!fetcher) {
      setOpenRouterModelsLoading(false)
      return
    }

    setOpenRouterModelsLoading(true)
    void fetcher()
      .then((res) => {
        if (!cancelled && res?.ok && Array.isArray(res.models) && res.models.length > 0) {
          setOpenRouterModels(res.models)
        }
      })
      .catch(() => {
        // Fallback to OPENROUTER_FALLBACK_MODELS via getCatalogModelsForProvider
      })
      .finally(() => {
        if (!cancelled) {
          setOpenRouterModelsLoading(false)
        }
      })

    return () => {
      cancelled = true
    }
  }, [])

  const providerCards: ProviderCardDescriptor[] = [
    ...LANGUAGE_MODEL_PROVIDERS.map((meta) => ({
      id: meta.id as LanguageModelProviderId,
      name: meta.name,
      sublabel: meta.sublabel,
      logoProvider: meta.id === 'gemini' ? 'google' : meta.id
    })),
    ...(status.customApiEntries ?? []).map((entry) => ({
      id: entry.id as LanguageModelProviderId,
      name: entry.name || 'Custom API',
      sublabel: 'OpenAI-compatible',
      logoProvider: 'custom'
    }))
  ]

  const handleSwitchProvider = async (
    provider: LanguageModelProviderId,
    displayName: string
  ): Promise<void> => {
    setLoadError(null)
    try {
      const result = await window.kestrel?.switchLanguageModel?.(provider)
      if (!result) {
        setLoadError('Language model controls are unavailable.')
        return
      }
      if (!result.ok) {
        setLoadError(result.error ?? `Failed to switch to ${displayName}.`)
        return
      }
      setStatus(result.status)
      setStatusToast(result.message ?? `Switched to ${displayName}`)
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : `Failed to switch to ${displayName}.`)
    }
  }

  const handleAddCustomApi = (): void => {
    const existingIds = new Set((status.customApiEntries ?? []).map((entry) => entry.id))
    let suffix = Date.now()
    while (existingIds.has(`custom_${suffix}`)) {
      suffix += 1
    }
    setModalProviderId(`custom_${suffix}`)
  }

  return (
    <div
      className={`language-models-page @container w-full min-w-0 kestrel-models-scope${isDarkMode ? ' is-dark' : ''}`}
    >
      <h1 className="apps-title">Language models</h1>

      <div className="apps-card">
        <div className="apps-card-header">
          <div className="apps-header-left">
            <BrainIcon className="apps-section-icon" />
            <div className="apps-header-text">
              <h2 className="apps-header-title">AI Providers</h2>
              <p className="apps-header-desc">
                Connect Groq with your own API key to power AI polishing, Screen Q&amp;A, and Agent
                Mode.
              </p>
            </div>
          </div>
        </div>

        <div className="apps-tabs-wrapper">
          <div className="apps-segmented-group" role="tablist" aria-label="Language model sections">
            {(
              [
                { id: 'configuration', label: 'Configuration' },
                { id: 'memory', label: 'Memory' }
              ] as const
            ).map((tab) => {
              const selected = activeTab === tab.id
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  onClick={() => setActiveTab(tab.id)}
                  className={`apps-segmented-btn ${selected ? 'apps-segmented-btn--selected' : ''}`}
                >
                  {tab.label}
                </button>
              )
            })}
          </div>
        </div>

        {loadError && (
          <div role="alert" className="ai-error-container" style={{ marginTop: 0, marginBottom: 16 }}>
            <span className="test-result error">{loadError}</span>
          </div>
        )}

        {statusToast && (
          <div role="status" className="models-toast-banner">
            <span className="font-medium">{statusToast}</span>
            <button
              type="button"
              onClick={() => setStatusToast(null)}
              className="vx-btn vx-btn--text vx-btn--tiny"
              style={{ color: 'var(--vx-ok)' }}
            >
              Dismiss
            </button>
          </div>
        )}

        {activeTab === 'configuration' ? (
          <div className="models-tab-panel">
            {status.connected ? (
              <div className="models-status-banner">
                <div className="app-row-left">
                  <div className="mgr-list-card-logo-area">
                    <ProviderLogo
                      provider="groq"
                      variant="card"
                      isDarkMode={isDarkMode}
                      alt="Groq"
                    />
                  </div>
                  <div className="mgr-list-card-content">
                    <span className="mgr-list-card-name">Connected Groq - {status.model}</span>
                    <p className="mgr-list-card-desc font-mono" style={{ margin: 0 }}>
                      Screen vision: {visionModel}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setIsGroqModalOpen(true)}
                  className="vx-btn vx-btn--secondary vx-btn--small shrink-0"
                >
                  Configure
                </button>
              </div>
            ) : (
              <div className="models-status-banner models-status-banner--stacked">
                <div className="models-status-banner-title-row">
                  <LockOutlineIcon />
                  <span className="models-status-banner-title">Enhance Transcription</span>
                </div>
                <p className="models-status-banner-desc">
                  Automatically clean up filler words, fix punctuation, and format your
                  transcriptions using an AI model of your choice.
                </p>
                <button
                  type="button"
                  onClick={() => setIsGroqModalOpen(true)}
                  className="vx-btn vx-btn--primary vx-btn--small"
                  style={{ marginTop: 4 }}
                >
                  Setup Groq
                </button>
              </div>
            )}

            <section className="apps-section mgr-section" aria-labelledby="language-providers-heading">
              <h3 id="language-providers-heading" className="apps-section-title">
                Providers
              </h3>

              <div className="mgr-list-grid md:grid md:grid-cols-2 md:gap-x-12 @[600px]:grid-cols-2 @[600px]:gap-x-12">
                {LANGUAGE_PROVIDERS.map((provider, index) => {
                  const isGroq = provider.id === 'groq'
                  return (
                    <LanguageProviderCard
                      key={provider.id}
                      provider={provider}
                      isWired={isGroq}
                      isActive={isGroq && status.connected}
                      isDarkMode={isDarkMode}
                      showSeparator={index < LANGUAGE_PROVIDERS.length - 1}
                      onOpen={() => {
                        if (isGroq) {
                          setIsGroqModalOpen(true)
                        } else {
                          setComingSoonProvider(provider)
                        }
                      }}
                    />
                  )
                })}

                <div className="mgr-list-card-wrapper">
                  <div
                    role="button"
                    tabIndex={0}
                    aria-label="Add Custom API"
                    onClick={() => setComingSoonProvider(ADD_CUSTOM_API_TARGET)}
                    onKeyDown={(e) =>
                      handleActivateKeyDown(e, () => setComingSoonProvider(ADD_CUSTOM_API_TARGET))
                    }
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
          </div>
        ) : (
          <div className="models-tab-panel">
            <div className="models-status-banner models-status-banner--stacked">
              <div className="models-status-banner-title-row">
                <LockOutlineIcon />
                <span className="models-status-banner-title">Memory</span>
              </div>
              <p className="models-status-banner-desc">
                {status.connected
                  ? 'Memory is coming soon in this build.'
                  : 'Remember context across your recordings — names, preferences, and recurring topics — so your transcriptions stay relevant over time.'}
              </p>
              <button
                type="button"
                onClick={() => setActiveTab('configuration')}
                className="vx-btn vx-btn--secondary vx-btn--small locked-feature-card-cta"
              >
                {status.connected ? 'Back to Configuration' : 'Connect an AI provider'}
              </button>
            </div>
          </div>
        )}
      </div>

      <GroqLanguageModelModal
        isOpen={isGroqModalOpen}
        status={status}
        onClose={() => setIsGroqModalOpen(false)}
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

      <ModelModalShell
        isOpen={comingSoonProvider !== null}
        title={comingSoonProvider?.name ?? ''}
        subtitle={comingSoonProvider?.sublabel}
        logoProvider={comingSoonProvider?.logoProvider}
        logoAlt={comingSoonProvider?.name ?? ''}
        onClose={() => setComingSoonProvider(null)}
        isDarkMode={isDarkMode}
        portal={portal}
      >
        <div className="mgr-expand-config">
          <div className="mgr-expand-config-form">
            <p
              className="mgr-expand-config-hint"
              style={{
                marginTop: 0,
                color: 'var(--vx-text)',
                fontSize: 'var(--vx-fs-body)'
              }}
            >
              This provider isn&apos;t connected in this build yet.
            </p>
            <div className="mgr-expand-config-actions" style={{ justifyContent: 'flex-end' }}>
              <button
                type="button"
                onClick={() => setComingSoonProvider(null)}
                className="vx-btn vx-btn--secondary vx-btn--small"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      </ModelModalShell>
    </div>
  )
}

export default LanguageModelsPage
