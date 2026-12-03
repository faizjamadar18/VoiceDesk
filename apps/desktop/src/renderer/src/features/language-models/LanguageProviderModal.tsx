import { useEffect, useState, type FormEvent, type JSX } from 'react'
import {
  getCatalogModelsForProvider,
  getDefaultLanguageModel,
  isBuiltInLanguageProviderId,
  isCustomLanguageProviderId,
  LANGUAGE_MODEL_PROVIDER_META,
  LANGUAGE_MODEL_PROVIDERS,
  modelAcceptsImages,
  type ConnectLanguageModelInput,
  type LanguageModelActionResult,
  type LanguageModelOption,
  type LanguageModelProviderId,
  type LanguageModelStatus,
  type LanguageProviderStatusEntry
} from '../../../../shared/types'
import {
  ModelModalShell,
  openExternalUrl,
  ProviderLogo,
  ReuseGroqKeyControl
} from '../models/ModelShared'
import { CloseXIcon } from '../models/ProviderLogos'

const CUSTOM_MODEL_ID_OPTION = '__custom_model_id__'
const MAX_DISPLAY_ERROR_CHARS = 200

function EyeOffIcon({ size = 11 }: { size?: number }): JSX.Element {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M9.88 9.88a3 3 0 1 0 4.24 4.24" />
      <path d="M10.73 5.08A10.43 10.43 0 0 1 12 5c7 0 10 7 10 7a13.16 13.16 0 0 1-1.67 2.68" />
      <path d="M6.61 6.61A13.526 13.526 0 0 0 2 12s3 7 10 7a9.74 9.74 0 0 0 5.39-1.61" />
      <line x1="2" y1="2" x2="22" y2="22" />
    </svg>
  )
}

function isValidHttpUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw)
    return parsed.protocol === 'http:' || parsed.protocol === 'https:'
  } catch {
    return false
  }
}

export function isLanguageProviderConnected(
  status: LanguageModelStatus,
  providerId: LanguageModelProviderId
): boolean {
  const entry = status.providers?.[providerId]
  if (entry) return entry.connected
  return status.connected && status.provider === providerId
}

function getProviderEntry(
  status: LanguageModelStatus,
  providerId: LanguageModelProviderId
): LanguageProviderStatusEntry | undefined {
  const entry = status.providers?.[providerId]
  if (entry) return entry
  if (status.provider === providerId) {
    return {
      provider: providerId,
      connected: status.connected,
      model: status.model,
      maskedKey: status.maskedKey,
      hasSavedKey: Boolean(status.maskedKey),
      baseUrl: status.baseUrl,
      customName: status.customName,
      customApiFormat: status.customApiFormat,
      acceptsImages: status.acceptsImages
    }
  }
  return undefined
}

interface FallbackProviderOption {
  id: LanguageModelProviderId
  name: string
  logoProvider: string
}

function getFallbackProviderOptions(
  status: LanguageModelStatus,
  excludedProviderId: LanguageModelProviderId
): FallbackProviderOption[] {
  const builtIns: FallbackProviderOption[] = LANGUAGE_MODEL_PROVIDERS.filter(
    (meta) => meta.id !== excludedProviderId && isLanguageProviderConnected(status, meta.id)
  ).map((meta) => ({
    id: meta.id,
    name: meta.name,
    logoProvider: meta.id === 'gemini' ? 'google' : meta.id
  }))

  const customs: FallbackProviderOption[] = (status.customApiEntries ?? [])
    .filter(
      (entry) => entry.id !== excludedProviderId && isLanguageProviderConnected(status, entry.id)
    )
    .map((entry) => ({
      id: entry.id,
      name: entry.name || 'Custom API',
      logoProvider: 'custom'
    }))

  return [...builtIns, ...customs]
}

export interface LanguageProviderModalProps {
  isOpen?: boolean
  providerId: LanguageModelProviderId | null
  status: LanguageModelStatus
  openRouterModels: readonly LanguageModelOption[] | null
  isLoadingOpenRouter?: boolean
  openRouterModelsLoading?: boolean
  onClose: () => void
  onConnected: (status: LanguageModelStatus, message: string) => void
  onDisconnected: (status: LanguageModelStatus, message: string | null) => void
  isDarkMode: boolean
  portal?: boolean
}

export function LanguageProviderModal({
  isOpen: propIsOpen,
  providerId,
  status,
  openRouterModels,
  isLoadingOpenRouter: propIsLoadingOpenRouter,
  openRouterModelsLoading,
  onClose,
  onConnected,
  onDisconnected,
  isDarkMode,
  portal = true
}: LanguageProviderModalProps): JSX.Element | null {
  const isOpen = propIsOpen ?? providerId !== null
  const isLoadingOpenRouter = propIsLoadingOpenRouter ?? openRouterModelsLoading ?? false
  const [apiKey, setApiKey] = useState('')
  const [clearSavedApiKey, setClearSavedApiKey] = useState(false)
  const [reuseSavedKey, setReuseSavedKey] = useState(false)
  const [model, setModel] = useState('')
  const [customModelMode, setCustomModelMode] = useState<boolean | null>(null)
  const [baseUrl, setBaseUrl] = useState('')
  const [customName, setCustomName] = useState('')
  const [acceptsImages, setAcceptsImages] = useState(false)
  const [isConnecting, setIsConnecting] = useState(false)
  const [isDisconnecting, setIsDisconnecting] = useState(false)
  const [confirmingDisconnect, setConfirmingDisconnect] = useState(false)
  const [selectedFallback, setSelectedFallback] = useState<LanguageModelProviderId | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!isOpen || !providerId) return

    const entry = getProviderEntry(status, providerId)
    const isDynamic = isCustomLanguageProviderId(providerId)
    const savedEntryName = isDynamic
      ? status.customApiEntries?.find((item) => item.id === providerId)?.name
      : undefined
    const defaultModel = getDefaultLanguageModel(providerId)
    const initialModel = entry?.model?.trim() || defaultModel

    setApiKey('')
    setClearSavedApiKey(false)
    setReuseSavedKey(false)
    setModel(initialModel)
    setCustomModelMode(null)
    setBaseUrl(entry?.baseUrl ?? '')
    setCustomName(entry?.customName ?? savedEntryName ?? '')
    setAcceptsImages(typeof entry?.acceptsImages === 'boolean' ? entry.acceptsImages : false)
    setIsConnecting(false)
    setIsDisconnecting(false)
    setConfirmingDisconnect(false)
    const fallbacks = getFallbackProviderOptions(status, providerId)
    setSelectedFallback(fallbacks[0]?.id ?? null)
    setError(null)
    // Reset local form inputs only when the modal opens or switches provider.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, providerId])

  if (!isOpen || !providerId) return null

  const isDynamicCustom = isCustomLanguageProviderId(providerId)
  const isCustom = providerId === 'custom' || isDynamicCustom
  const builtInMeta = isBuiltInLanguageProviderId(providerId)
    ? LANGUAGE_MODEL_PROVIDER_META[providerId]
    : null

  if (!isDynamicCustom && !builtInMeta) return null

  const entry = getProviderEntry(status, providerId)
  const isProviderConnected = isLanguageProviderConnected(status, providerId)
  const isActiveProvider = Boolean(status.connected && status.provider === providerId)
  const hasSavedKey = Boolean(entry?.hasSavedKey || entry?.maskedKey)
  const savedEntryName = isDynamicCustom
    ? status.customApiEntries?.find((item) => item.id === providerId)?.name
    : undefined

  const displayName = isDynamicCustom
    ? customName.trim() || savedEntryName || 'Custom API'
    : builtInMeta!.name
  const modalTitle = isDynamicCustom
    ? `${customName.trim() || savedEntryName || 'New Custom API'} (OpenAI-compatible)`
    : builtInMeta!.sublabel
      ? `${builtInMeta!.name} (${builtInMeta!.sublabel})`
      : builtInMeta!.name
  const modalSubtitle = isDynamicCustom
    ? 'Configure your custom API connection'
    : `Configure your ${builtInMeta!.name} API connection`
  const logoProvider = isDynamicCustom
    ? 'custom'
    : providerId === 'gemini'
      ? 'google'
      : providerId

  const catalog = getCatalogModelsForProvider(providerId, openRouterModels)
  const defaultModel = getDefaultLanguageModel(providerId)
  const isCustomModelActive = (() => {
    if (isCustom) return false
    if (typeof customModelMode === 'boolean') return customModelMode
    if (!model || (providerId === 'openrouter' && isLoadingOpenRouter)) return false
    return catalog.length > 0 && !catalog.some((opt) => opt.id === model)
  })()

  const effectiveModel = isCustom
    ? model.trim() || defaultModel
    : isCustomModelActive
      ? model.trim()
      : model.trim() || defaultModel
  const catalogMatch = catalog.find((opt) => opt.id === effectiveModel)
  const showTextOnlyPill =
    (isCustom || effectiveModel.length > 0) &&
    !modelAcceptsImages(providerId, effectiveModel, {
      learned: status.learnedTextOnlyModels ?? null,
      acceptsImages: isCustom ? acceptsImages : undefined,
      catalogImages: catalogMatch?.images
    })

  const fallbackOptions = getFallbackProviderOptions(status, providerId)
  const busy = isConnecting || isDisconnecting
  const displayError =
    error && error.length > MAX_DISPLAY_ERROR_CHARS
      ? `${error.substring(0, MAX_DISPLAY_ERROR_CHARS)}...`
      : error

  const handleOpenDisconnectConfirm = (): void => {
    setSelectedFallback(fallbackOptions[0]?.id ?? null)
    setConfirmingDisconnect(true)
    setError(null)
  }

  const handleSubmit = async (event: FormEvent): Promise<void> => {
    event.preventDefault()
    if (busy || confirmingDisconnect) return
    setError(null)

    const trimmedKey = apiKey.trim()
    if (!isCustom && !isProviderConnected && !trimmedKey && !reuseSavedKey) {
      setError('Please enter an API key')
      return
    }
    if (!isCustom && isCustomModelActive && !model.trim()) {
      setError('Enter a model ID')
      return
    }
    if (isDynamicCustom && !customName.trim()) {
      setError('Name is required for custom API')
      return
    }
    if (isCustom && !baseUrl.trim()) {
      setError('Base URL is required for custom API')
      return
    }
    if (isCustom && !isValidHttpUrl(baseUrl.trim())) {
      setError('Enter a valid http:// or https:// Base URL.')
      return
    }

    const targetModel = model.trim() || defaultModel
    if (!targetModel) {
      setError('Enter a model ID')
      return
    }

    const payload: ConnectLanguageModelInput = {
      provider: providerId,
      apiKey: trimmedKey || undefined,
      model: targetModel,
      ...(isCustom ? { baseUrl: baseUrl.trim(), acceptsImages } : {}),
      ...(isDynamicCustom ? { customName: customName.trim() } : {}),
      ...(isCustom && clearSavedApiKey && !trimmedKey ? { removeApiKey: true } : {}),
      ...(providerId === 'groq' && reuseSavedKey ? { reuseSavedGroqKey: true } : {})
    }

    setIsConnecting(true)
    try {
      const result: LanguageModelActionResult | undefined =
        await window.kestrel?.connectLanguageModel?.(payload)

      if (!result) {
        setError('Language model controls are unavailable.')
        return
      }
      if (!result.ok) {
        setError(result.error ?? `Failed to connect ${displayName}.`)
        return
      }

      const connectedModel = result.status.model || targetModel
      const toastMsg =
        result.message || `Successfully connected to "${displayName} - ${connectedModel}"`
      onConnected(result.status, toastMsg)
      onClose()
    } catch (err) {
      setError(err instanceof Error ? err.message : `Failed to connect ${displayName}.`)
    } finally {
      setIsConnecting(false)
    }
  }

  const handleConfirmDisconnect = async (): Promise<void> => {
    if (busy) return
    setError(null)
    setIsDisconnecting(true)
    try {
      const result = await window.kestrel?.disconnectLanguageModel?.({
        provider: providerId,
        fallbackProvider: isActiveProvider ? selectedFallback : undefined
      })
      if (!result) {
        setError('Language model controls are unavailable.')
        return
      }
      if (!result.ok) {
        setError(result.error ?? `Failed to disconnect ${displayName}.`)
        return
      }

      const fallbackName = selectedFallback
        ? fallbackOptions.find((item) => item.id === selectedFallback)?.name
        : undefined
      const toastMsg =
        result.message ??
        (isActiveProvider && fallbackName ? `Switched to ${fallbackName}` : null)
      onDisconnected(result.status, toastMsg)
      onClose()
    } catch (err) {
      setError(err instanceof Error ? err.message : `Failed to disconnect ${displayName}.`)
    } finally {
      setIsDisconnecting(false)
    }
  }

  return (
    <ModelModalShell
      isOpen={isOpen}
      title={modalTitle}
      subtitle={modalSubtitle}
      logoProvider={logoProvider}
      logoAlt={displayName}
      onClose={onClose}
      isDarkMode={isDarkMode}
      portal={portal}
      disableClose={busy}
    >
      <form onSubmit={(e) => void handleSubmit(e)} className="mgr-expand-config">
        <div className="mgr-expand-config-form">
          {isDynamicCustom && (
            <>
              <label htmlFor={`custom-name-${providerId}`} className="mgr-expand-config-label">
                Name
              </label>
              <input
                id={`custom-name-${providerId}`}
                type="text"
                autoComplete="off"
                spellCheck={false}
                disabled={busy}
                value={customName}
                onChange={(e) => {
                  setCustomName(e.target.value)
                  if (error) setError(null)
                }}
                placeholder="e.g., My Ollama, Local LLM"
                className="mgr-expand-config-input"
              />
            </>
          )}

          <div
            className="flex items-center justify-between gap-2"
            style={isDynamicCustom ? { marginTop: 12 } : undefined}
          >
            <label htmlFor={`ai-key-${providerId}`} className="mgr-expand-config-label">
              {isCustom ? 'API Key (optional)' : 'API Key'}
            </label>
            {!isCustom && isProviderConnected && entry?.maskedKey && (
              <span
                className="font-mono"
                style={{
                  fontSize: 'var(--vx-fs-caption)',
                  color: 'var(--vx-muted)',
                  marginBottom: 6
                }}
              >
                Saved: {entry.maskedKey}
              </span>
            )}
            {isCustom && hasSavedKey && !clearSavedApiKey && !apiKey.trim() && (
              <button
                type="button"
                disabled={busy}
                onClick={() => setClearSavedApiKey(true)}
                className="mgr-expand-config-link"
                style={{
                  fontSize: 'var(--vx-fs-meta)',
                  color: 'var(--vx-muted)',
                  marginBottom: 6
                }}
              >
                Remove saved key
              </button>
            )}
            {isCustom && clearSavedApiKey && (
              <button
                type="button"
                disabled={busy}
                onClick={() => setClearSavedApiKey(false)}
                className="mgr-expand-config-link"
                style={{
                  fontSize: 'var(--vx-fs-meta)',
                  marginBottom: 6
                }}
              >
                Keep existing key
              </button>
            )}
          </div>

          <input
            id={`ai-key-${providerId}`}
            type="password"
            autoComplete="off"
            spellCheck={false}
            disabled={busy}
            value={apiKey}
            onChange={(e) => {
              setApiKey(e.target.value)
              if (e.target.value.length > 0 && reuseSavedKey) {
                setReuseSavedKey(false)
              }
              if (e.target.value.length > 0 && clearSavedApiKey) {
                setClearSavedApiKey(false)
              }
              if (error) setError(null)
            }}
            placeholder={
              reuseSavedKey
                ? 'Using saved Groq key'
                : hasSavedKey && !clearSavedApiKey
                  ? (entry?.maskedKey ?? '••••••••••••••••')
                  : 'Enter your API key'
            }
            className="mgr-expand-config-input masked-key-input"
          />

          {hasSavedKey && !clearSavedApiKey && !apiKey.trim() && (
            <p className="mgr-expand-config-hint">Leave blank to keep your existing API key.</p>
          )}
          {isCustom && clearSavedApiKey && (
            <p className="mgr-expand-config-hint" style={{ color: 'var(--vx-warn)' }}>
              Saved API key will be cleared when you save.
            </p>
          )}

          {builtInMeta?.apiKeyUrl && (
            <p className="mgr-expand-config-hint">
              See how to retrieve API key{' '}
              <a
                href={builtInMeta.apiKeyUrl}
                onClick={(e) => {
                  e.preventDefault()
                  openExternalUrl(builtInMeta.apiKeyUrl!)
                }}
                className="mgr-expand-config-link"
              >
                here
              </a>
            </p>
          )}

          {providerId === 'groq' && (
            <ReuseGroqKeyControl
              canReuse={!isProviderConnected && status.hasReusableSpeechGroqKey}
              isReusing={reuseSavedKey}
              disabled={busy}
              isDarkMode={isDarkMode}
              onUseSaved={() => {
                setReuseSavedKey(true)
                setApiKey('')
                setError(null)
              }}
              onClearReuse={() => setReuseSavedKey(false)}
            />
          )}

          {isCustom && (
            <>
              <label
                htmlFor={`custom-baseurl-${providerId}`}
                className="mgr-expand-config-label"
                style={{ marginTop: 12 }}
              >
                Base URL
              </label>
              <input
                id={`custom-baseurl-${providerId}`}
                type="text"
                autoComplete="off"
                spellCheck={false}
                disabled={busy}
                value={baseUrl}
                onChange={(e) => {
                  setBaseUrl(e.target.value)
                  if (error) setError(null)
                }}
                placeholder="e.g., http://localhost:11434/v1 (Ollama)"
                className="mgr-expand-config-input"
              />
            </>
          )}

          <label
            htmlFor={`ai-model-${providerId}`}
            className="mgr-expand-config-label mgr-expand-config-label--inline"
            style={{ marginTop: 12 }}
          >
            <span>Default model</span>
            {showTextOnlyPill && (
              <span
                className="vx-vision-tag"
                title="Screenshots, region captures and image attachments are left out when this model is used. Everything else works as normal."
              >
                <EyeOffIcon size={11} />
                Text only
              </span>
            )}
          </label>

          {isCustom ? (
            <input
              id={`ai-model-${providerId}`}
              type="text"
              autoComplete="off"
              spellCheck={false}
              disabled={busy}
              value={model}
              onChange={(e) => {
                setModel(e.target.value)
                if (error) setError(null)
              }}
              placeholder="e.g., llama3.2, mistral:7b-instruct"
              className="mgr-expand-config-input"
            />
          ) : (
            <>
              <select
                id={`ai-model-${providerId}`}
                disabled={busy}
                value={isCustomModelActive ? CUSTOM_MODEL_ID_OPTION : model || defaultModel}
                onChange={(e) => {
                  const val = e.target.value
                  if (val === CUSTOM_MODEL_ID_OPTION) {
                    const isOutside = Boolean(model && !catalog.some((o) => o.id === model))
                    setCustomModelMode(true)
                    setModel(isOutside ? model : '')
                  } else {
                    setCustomModelMode(false)
                    setModel(val)
                  }
                  if (error) setError(null)
                }}
                className="mgr-expand-config-input mgr-expand-config-select"
              >
                {providerId === 'openrouter' && isLoadingOpenRouter && (
                  <option disabled>Loading models...</option>
                )}
                {catalog.map((option) => (
                  <option key={option.id} value={option.id}>
                    {option.label}
                  </option>
                ))}
                <option value={CUSTOM_MODEL_ID_OPTION}>Custom model ID…</option>
              </select>

              {isCustomModelActive && (
                <>
                  <input
                    id={`ai-custom-model-${providerId}`}
                    type="text"
                    autoComplete="off"
                    spellCheck={false}
                    disabled={busy}
                    aria-label="Custom model ID…"
                    value={model}
                    onChange={(e) => {
                      setCustomModelMode(true)
                      setModel(e.target.value)
                      if (error) setError(null)
                    }}
                    placeholder="Enter the exact model ID"
                    className="mgr-expand-config-input"
                    style={{ marginTop: 8 }}
                  />
                  <p className="mgr-expand-config-hint">
                    Use the exact ID from the provider&apos;s docs. It is tested when you click
                    Connect.
                  </p>
                </>
              )}
            </>
          )}

          {isCustom && (
            <div className="vx-vision-choice">
              <div className="vx-vision-choice-text">
                <span className="mgr-expand-config-label" style={{ margin: 0 }}>
                  Accepts images
                </span>
                <p className="mgr-expand-config-hint" style={{ margin: 0 }}>
                  Turn on if this model can read images. Screenshots and image attachments are then
                  sent to it.
                </p>
              </div>
              <button
                id={`ai-accepts-images-${providerId}`}
                type="button"
                role="switch"
                aria-checked={acceptsImages ? 'true' : 'false'}
                aria-label="Accepts images"
                disabled={busy}
                onClick={() => setAcceptsImages((prev) => !prev)}
                className={`agent-switch${acceptsImages ? ' agent-switch--on' : ''}${
                  busy ? ' agent-switch--disabled' : ''
                }`}
                style={{
                  backgroundColor: acceptsImages
                    ? 'var(--vx-switch-on)'
                    : 'var(--vx-switch-off)'
                }}
              >
                <span
                  className="agent-switch-knob"
                  aria-hidden="true"
                  style={{
                    transform: acceptsImages ? 'translateX(16px)' : 'translateX(0)'
                  }}
                />
              </button>
            </div>
          )}

          {displayError && (
            <div role="alert" className="ai-error-container">
              <span className="test-result error">{displayError}</span>
              <button
                type="button"
                onClick={() => setError(null)}
                title="Dismiss error"
                aria-label="Dismiss error"
                className="ai-error-dismiss-btn"
              >
                <CloseXIcon size={14} />
              </button>
            </div>
          )}

          {confirmingDisconnect && isProviderConnected && (
            <div className="disconnect-modal-panel">
              <p className="disconnect-modal-title">
                {isDynamicCustom ? `Remove ${displayName}` : `Disconnect ${displayName}`}
              </p>
              <p className="disconnect-modal-message">
                {isDynamicCustom
                  ? `This custom API ${displayName} will be removed. Are you sure?`
                  : `Your ${displayName} API key will be cleared. Are you sure you want to proceed?`}
              </p>

              {isActiveProvider && (
                <div>
                  {fallbackOptions.length > 0 ? (
                    <>
                      <p className="disconnect-modal-section-label">Switch to:</p>
                      <div className="disconnect-modal-cards">
                        {fallbackOptions.map((fb) => (
                          <button
                            key={fb.id}
                            type="button"
                            disabled={busy}
                            onClick={() => setSelectedFallback(fb.id)}
                            className={`disconnect-modal-card${
                              selectedFallback === fb.id ? ' selected' : ''
                            }`}
                          >
                            <ProviderLogo
                              provider={fb.logoProvider}
                              variant="raw"
                              size={16}
                              isDarkMode={isDarkMode}
                              alt={fb.name}
                            />
                            <span>{fb.name}</span>
                          </button>
                        ))}
                      </div>
                    </>
                  ) : (
                    <p className="disconnect-modal-no-fallback">
                      No other providers are configured. You can set one up after disconnecting.
                    </p>
                  )}
                </div>
              )}

              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => setConfirmingDisconnect(false)}
                  className="vx-btn vx-btn--secondary vx-btn--small"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleConfirmDisconnect()}
                  className="vx-btn vx-btn--danger vx-btn--small"
                >
                  {isDisconnecting
                    ? isDynamicCustom
                      ? 'Removing...'
                      : 'Disconnecting...'
                    : isDynamicCustom
                      ? 'Remove'
                      : 'Disconnect'}
                </button>
              </div>
            </div>
          )}

          {!confirmingDisconnect && (
            <div className="mgr-expand-config-actions">
              <button
                type="button"
                disabled={busy}
                onClick={onClose}
                className="vx-btn vx-btn--secondary vx-btn--small"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={busy}
                className="vx-btn vx-btn--primary vx-btn--small"
              >
                {isConnecting ? 'Connecting...' : 'Connect'}
              </button>
              {isProviderConnected && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={handleOpenDisconnectConfirm}
                  className="vx-btn vx-btn--secondary vx-btn--small"
                  style={{ marginLeft: 'auto' }}
                >
                  Disconnect
                </button>
              )}
            </div>
          )}
        </div>
      </form>
    </ModelModalShell>
  )
}
