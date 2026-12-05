import { useEffect, useState, type FormEvent, type JSX } from 'react'
import { useSystemTheme } from '../../context/ThemeContext'
import {
  CLOUD_SPEECH_PROVIDER_CATALOG,
  type CloudByokSpeechModelId,
  type OpenRouterSttModelOption,
  type SpeechActionResult,
  type SpeechModelId,
  type SpeechProviderStatus
} from '../../../../shared/types'
import {
  buildSpeechDisconnectToast,
  CloudKeyHelpLink,
  getCloudSpeechProviderEntry,
  getReadySpeechFallbackOptions,
  ModelModalShell,
  ReuseSavedKeyControl,
  SpeechDisconnectConfirm,
  SPEECH_MODEL_LABELS,
  type SpeechUpdateToast
} from '../models/ModelShared'
import { CloseXIcon } from '../models/ProviderLogos'

export interface CloudSpeechConfigModalProps {
  modelId: CloudByokSpeechModelId | null
  status: SpeechProviderStatus
  onClose: () => void
  onUpdated: (status: SpeechProviderStatus, toast?: SpeechUpdateToast) => void
  isDarkMode?: boolean
  portal?: boolean
}

function getProviderDisplayName(modelId: CloudByokSpeechModelId): string {
  if (modelId === 'gemini-transcribe') return 'Google Gemini'
  return CLOUD_SPEECH_PROVIDER_CATALOG[modelId].provider
}

function buildModelOptions(
  defaultModel: string | undefined,
  selectedModel: string,
  fetchedOptions: readonly OpenRouterSttModelOption[]
): OpenRouterSttModelOption[] {
  const options = [...fetchedOptions]
  const resolvedDefault = defaultModel ?? 'microsoft/mai-transcribe-2'
  if (!options.some((opt) => opt.value === resolvedDefault)) {
    options.unshift({
      value: resolvedDefault,
      label:
        resolvedDefault === 'microsoft/mai-transcribe-2'
          ? 'MicrosoftAI: MAI-Transcribe 2'
          : resolvedDefault
    })
  }
  if (selectedModel && !options.some((opt) => opt.value === selectedModel)) {
    options.push({ value: selectedModel, label: selectedModel })
  }
  return options
}

async function saveCloudSpeechKeyWithFallback(
  modelId: CloudByokSpeechModelId,
  trimmedKey: string,
  reuseSavedKey: boolean,
  selectedModel: string,
  allowModelSelection?: boolean
): Promise<SpeechActionResult | undefined> {
  if (window.kestrel?.saveCloudSpeechKey) {
    return window.kestrel.saveCloudSpeechKey({
      modelId,
      apiKey: reuseSavedKey ? undefined : trimmedKey || undefined,
      reuseSavedKey: reuseSavedKey ? true : undefined,
      ...(allowModelSelection && selectedModel ? { model: selectedModel } : {}),
      activate: true
    })
  }

  if (
    (modelId === 'whisper-large-v3-turbo-groq' || modelId === 'whisper-large-v3-groq') &&
    window.kestrel?.saveGroqSpeechKey
  ) {
    return window.kestrel.saveGroqSpeechKey({
      modelId,
      apiKey: reuseSavedKey ? undefined : trimmedKey,
      reuseSavedGroqKey: reuseSavedKey ? true : undefined,
      activate: true
    })
  }

  if (
    (modelId === 'nova-2-deepgram' || modelId === 'nova-3-deepgram') &&
    window.kestrel?.saveDeepgramSpeechKey
  ) {
    return window.kestrel.saveDeepgramSpeechKey({
      modelId,
      apiKey: reuseSavedKey ? undefined : trimmedKey,
      reuseSavedDeepgramKey: reuseSavedKey ? true : undefined,
      activate: true
    })
  }

  return undefined
}

/** Unified configuration modal for all BYOK cloud speech-to-text providers. */
export function CloudSpeechConfigModal({
  modelId,
  status,
  onClose,
  onUpdated,
  isDarkMode: propIsDarkMode,
  portal = true
}: CloudSpeechConfigModalProps): JSX.Element | null {
  const { isDarkMode: contextIsDarkMode } = useSystemTheme()
  const isDarkMode = propIsDarkMode ?? contextIsDarkMode

  const [apiKey, setApiKey] = useState('')
  const [reuseSavedKey, setReuseSavedKey] = useState(false)
  const [selectedModel, setSelectedModel] = useState('')
  const [openRouterModels, setOpenRouterModels] = useState<OpenRouterSttModelOption[]>([])
  const [isLoadingModels, setIsLoadingModels] = useState(false)
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [isDisconnecting, setIsDisconnecting] = useState(false)
  const [confirmingDisconnect, setConfirmingDisconnect] = useState(false)
  const [selectedFallback, setSelectedFallback] = useState<SpeechModelId | ''>('')
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    setApiKey('')
    setReuseSavedKey(false)
    setIsSubmitting(false)
    setIsDisconnecting(false)
    setConfirmingDisconnect(false)
    setError(null)
    if (modelId) {
      const currentMeta = CLOUD_SPEECH_PROVIDER_CATALOG[modelId]
      const currentEntry = getCloudSpeechProviderEntry(status, modelId)
      const options = getReadySpeechFallbackOptions(status, modelId)
      setSelectedFallback(options[0]?.id ?? '')
      setSelectedModel(currentEntry.model?.trim() || currentMeta.defaultModel || '')
    } else {
      setSelectedFallback('')
      setSelectedModel('')
    }
    // Reset local form inputs only when the modal opens or switches target model.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [modelId])

  useEffect(() => {
    if (!modelId || !CLOUD_SPEECH_PROVIDER_CATALOG[modelId].allowModelSelection) {
      setOpenRouterModels([])
      setIsLoadingModels(false)
      return
    }

    const fetcher = window.kestrel?.fetchOpenRouterSpeechModels
    if (!fetcher) {
      setOpenRouterModels([])
      setIsLoadingModels(false)
      return
    }

    let cancelled = false
    setIsLoadingModels(true)
    void fetcher()
      .then((models) => {
        if (!cancelled && Array.isArray(models) && models.length > 0) {
          setOpenRouterModels(models)
        }
      })
      .catch(() => {
        // Keep bundled default/saved model option selectable when remote fetch fails.
      })
      .finally(() => {
        if (!cancelled) {
          setIsLoadingModels(false)
        }
      })

    return () => {
      cancelled = true
    }
  }, [modelId])

  if (!modelId) return null

  const meta = CLOUD_SPEECH_PROVIDER_CATALOG[modelId]
  const providerDisplayName = getProviderDisplayName(modelId)
  const entry = getCloudSpeechProviderEntry(status, modelId)
  const configured = entry.configured
  const isActive = status.activeModelId === modelId
  const fallbackOptions = getReadySpeechFallbackOptions(status, modelId)
  const canReuse = !configured && entry.hasReusableKey
  const busy = isSubmitting || isDisconnecting
  const savedModel = entry.model?.trim() || meta.defaultModel || ''
  const resolvedSelectedModel = selectedModel.trim() || meta.defaultModel || ''
  const modelChanged = Boolean(
    meta.allowModelSelection && resolvedSelectedModel && resolvedSelectedModel !== savedModel
  )
  const modelOptions = meta.allowModelSelection
    ? buildModelOptions(meta.defaultModel, resolvedSelectedModel, openRouterModels)
    : []

  const handleSubmit = async (event: FormEvent): Promise<void> => {
    event.preventDefault()
    if (busy || confirmingDisconnect) return
    setError(null)

    const trimmedKey = apiKey.trim()

    // Already configured and neither key nor selected model changed: activate or close cleanly.
    if (configured && !trimmedKey && !reuseSavedKey && !modelChanged) {
      if (!isActive) {
        setIsSubmitting(true)
        try {
          const result = await window.kestrel?.selectSpeechModel?.(modelId)
          if (result && !result.ok) {
            setError(result.error ?? `Could not activate ${providerDisplayName} speech model.`)
            return
          }
          if (result?.status) {
            onUpdated(result.status, {
              message: `Switched to ${SPEECH_MODEL_LABELS[modelId]}`,
              duration: 2000
            })
          }
        } catch (err) {
          setError(
            err instanceof Error
              ? err.message
              : `Could not activate ${providerDisplayName} speech model.`
          )
          return
        } finally {
          setIsSubmitting(false)
        }
      }
      onClose()
      return
    }

    if (!reuseSavedKey && !trimmedKey && !(configured && modelChanged)) {
      setError(`${providerDisplayName} API key is required.`)
      return
    }

    setIsSubmitting(true)
    try {
      const result = await saveCloudSpeechKeyWithFallback(
        modelId,
        trimmedKey,
        reuseSavedKey,
        resolvedSelectedModel,
        meta.allowModelSelection
      )

      if (!result) {
        setError('Speech provider controls are unavailable.')
        return
      }
      if (!result.ok) {
        setError(result.error ?? `Failed to save ${providerDisplayName} API key.`)
        return
      }

      onUpdated(result.status, {
        message: `Successfully connected to "${SPEECH_MODEL_LABELS[modelId]}"`,
        duration: 3000
      })
      onClose()
    } catch (err) {
      setError(err instanceof Error ? err.message : `Failed to save ${providerDisplayName} API key.`)
    } finally {
      setIsSubmitting(false)
    }
  }

  const handleConfirmDisconnect = async (): Promise<void> => {
    if (busy) return
    setError(null)
    setIsDisconnecting(true)
    try {
      const result = await window.kestrel?.disconnectSpeechProvider?.({
        modelId,
        fallbackModelId: isActive ? (selectedFallback || null) : undefined
      })
      if (!result) {
        setError('Speech provider controls are unavailable.')
        return
      }
      if (!result.ok) {
        setError(result.error ?? `Failed to disconnect ${providerDisplayName} speech provider.`)
        return
      }
      onUpdated(result.status, buildSpeechDisconnectToast(modelId, isActive, selectedFallback))
      onClose()
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : `Failed to disconnect ${providerDisplayName} speech provider.`
      )
    } finally {
      setIsDisconnecting(false)
    }
  }

  const inputId = `${meta.inputIdPrefix}${modelId}`

  return (
    <ModelModalShell
      isOpen={Boolean(modelId)}
      title={meta.modalTitle}
      subtitle={meta.description}
      logoProvider={meta.logoProvider}
      logoAlt={meta.provider}
      onClose={onClose}
      isDarkMode={isDarkMode}
      portal={portal}
      disableClose={busy}
    >
      <div className="mgr-expand-details">
        {meta.details.map((detail) => (
          <div key={detail.label} className="mgr-expand-detail-item">
            <span className="mgr-expand-detail-label">{detail.label}</span>
            <span className="mgr-expand-detail-value">{detail.value}</span>
          </div>
        ))}
      </div>

      <form onSubmit={(e) => void handleSubmit(e)} className="mgr-expand-config">
        <div className="mgr-expand-config-form">
          <div className="flex items-center justify-between gap-2">
            <label htmlFor={inputId} className="mgr-expand-config-label">
              API Key
            </label>
            {configured && entry.maskedKey && (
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
          </div>

          <input
            id={inputId}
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
              if (error) setError(null)
            }}
            placeholder={
              reuseSavedKey
                ? `Using saved ${providerDisplayName} key`
                : configured
                  ? '••••••••••••••••'
                  : meta.keyPlaceholder
            }
            className="mgr-expand-config-input masked-key-input"
          />

          {configured && !apiKey.trim() && (
            <p className="mgr-expand-config-hint">Leave blank to keep your existing API key.</p>
          )}

          <ReuseSavedKeyControl
            providerLabel={providerDisplayName}
            canReuse={canReuse}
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

          <p className="mgr-expand-config-hint">
            <CloudKeyHelpLink url={meta.apiKeyUrl} label={meta.helpLinkLabel} />
          </p>

          {meta.allowModelSelection && (
            <>
              <label
                htmlFor={`speech-model-${modelId}`}
                className="mgr-expand-config-label"
                style={{ marginTop: 12 }}
              >
                Model
              </label>
              <select
                id={`speech-model-${modelId}`}
                disabled={busy}
                value={resolvedSelectedModel}
                onChange={(e) => {
                  setSelectedModel(e.target.value)
                  if (error) setError(null)
                }}
                className="mgr-expand-config-input mgr-expand-config-select"
              >
                {modelOptions.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
              {isLoadingModels && (
                <p className="mgr-expand-config-hint">Loading speech-to-text models...</p>
              )}
            </>
          )}

          {error && (
            <div role="alert" className="ai-error-container">
              <span className="test-result error">{error}</span>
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

          {confirmingDisconnect && configured && (
            <SpeechDisconnectConfirm
              providerLabel={SPEECH_MODEL_LABELS[modelId]}
              title={meta.disconnectTitle}
              message={meta.disconnectMessage}
              isActive={isActive}
              fallbackOptions={fallbackOptions}
              selectedFallback={selectedFallback}
              onChangeFallback={setSelectedFallback}
              onCancel={() => setConfirmingDisconnect(false)}
              onConfirm={() => void handleConfirmDisconnect()}
              busy={isDisconnecting}
              isDarkMode={isDarkMode}
            />
          )}

          {!(confirmingDisconnect && configured) && (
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
                {isSubmitting ? 'Connecting...' : 'Save'}
              </button>
              {configured && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => {
                    setSelectedFallback(fallbackOptions[0]?.id ?? '')
                    setConfirmingDisconnect(true)
                    setError(null)
                  }}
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
