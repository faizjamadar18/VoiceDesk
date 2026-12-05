import { useEffect, useState, type FormEvent, type JSX } from 'react'
import type {
  SpeechActionResult,
  SpeechModelId,
  SpeechProviderStatus
} from '../../../../shared/types'
import {
  buildSpeechDisconnectToast,
  getReadySpeechFallbackOptions,
  ModelModalShell,
  SpeechDisconnectConfirm,
  SPEECH_MODEL_LABELS,
  type SpeechUpdateToast
} from '../models/ModelShared'

export interface CustomSpeechServerModalProps {
  isOpen: boolean
  status: SpeechProviderStatus
  onClose: () => void
  onUpdated: (status: SpeechProviderStatus, toast?: SpeechUpdateToast) => void
  isDarkMode: boolean
  portal?: boolean
}

function isValidHttpUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw)
    return parsed.protocol === 'http:' || parsed.protocol === 'https:'
  } catch {
    return false
  }
}

export function CustomSpeechServerModal({
  isOpen,
  status,
  onClose,
  onUpdated,
  isDarkMode,
  portal = true
}: CustomSpeechServerModalProps): JSX.Element | null {
  const { customServer } = status
  const [baseUrl, setBaseUrl] = useState('')
  const [modelName, setModelName] = useState('')
  const [apiKey, setApiKey] = useState('')
  const [clearSavedApiKey, setClearSavedApiKey] = useState(false)
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [isDisconnecting, setIsDisconnecting] = useState(false)
  const [confirmingDisconnect, setConfirmingDisconnect] = useState(false)
  const [selectedFallback, setSelectedFallback] = useState<SpeechModelId | ''>('')
  const [error, setError] = useState<string | null>(null)

  const isActive = status.activeModelId === 'custom-server'
  const fallbackOptions = getReadySpeechFallbackOptions(status, 'custom-server')

  useEffect(() => {
    if (!isOpen) return
    setBaseUrl(customServer.baseUrl ?? '')
    setModelName(customServer.model ?? '')
    setApiKey('')
    setClearSavedApiKey(false)
    setIsSubmitting(false)
    setIsDisconnecting(false)
    setConfirmingDisconnect(false)
    setError(null)
    const options = getReadySpeechFallbackOptions(status, 'custom-server')
    setSelectedFallback(options[0]?.id ?? '')
    // Initialize form fields only when the modal opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen])

  if (!isOpen) return null

  const busy = isSubmitting || isDisconnecting

  const handleSubmit = async (event: FormEvent): Promise<void> => {
    event.preventDefault()
    if (busy) return
    setError(null)

    const trimmedUrl = baseUrl.trim()
    if (!trimmedUrl) {
      setError('Server URL is required.')
      return
    }
    if (!isValidHttpUrl(trimmedUrl)) {
      setError('That does not look like a valid URL. Include http:// or https://.')
      return
    }

    const trimmedKey = apiKey.trim()
    const resolvedApiKey = trimmedKey
      ? trimmedKey
      : clearSavedApiKey
        ? ''
        : undefined

    setIsSubmitting(true)
    try {
      const result: SpeechActionResult | undefined =
        await window.kestrel?.testAndSaveCustomSpeechServer?.({
          baseUrl: trimmedUrl,
          model: modelName.trim(),
          apiKey: resolvedApiKey,
          activate: true
        })

      if (!result) {
        setError('Speech provider controls are unavailable.')
        return
      }
      if (!result.ok) {
        setError(result.error ?? 'Failed to connect to custom transcription server.')
        return
      }

      onUpdated(result.status, {
        message: `Successfully connected to "${SPEECH_MODEL_LABELS['custom-server']}"`,
        duration: 3000
      })
      onClose()
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Failed to connect to custom transcription server.'
      )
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
        modelId: 'custom-server',
        fallbackModelId: isActive ? (selectedFallback || null) : undefined
      })
      if (!result) {
        setError('Speech provider controls are unavailable.')
        return
      }
      if (!result.ok) {
        setError(result.error ?? 'Failed to disconnect Custom Server.')
        return
      }
      onUpdated(
        result.status,
        buildSpeechDisconnectToast('custom-server', isActive, selectedFallback)
      )
      onClose()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to disconnect Custom Server.')
    } finally {
      setIsDisconnecting(false)
    }
  }

  return (
    <ModelModalShell
      isOpen={isOpen}
      title="Custom Server"
      subtitle="Connect to any OpenAI-compatible transcription server running locally (e.g., FastFlowLM, LocalAI, Ollama) or in the Cloud"
      logoProvider="custom-server"
      logoAlt="Custom Server"
      onClose={onClose}
      isDarkMode={isDarkMode}
      portal={portal}
      disableClose={busy}
    >
      <div className="mgr-expand-details">
        <div className="mgr-expand-detail-item">
          <span className="mgr-expand-detail-label">Languages</span>
          <span className="mgr-expand-detail-value">Auto</span>
        </div>
      </div>

      <form onSubmit={(e) => void handleSubmit(e)} className="mgr-expand-config">
        <div className="mgr-expand-config-form">
          <label htmlFor="custom-speech-server-url" className="mgr-expand-config-label">
            Server URL
          </label>
          <input
            id="custom-speech-server-url"
            type="text"
            autoComplete="off"
            spellCheck={false}
            disabled={busy}
            value={baseUrl}
            onChange={(e) => {
              setBaseUrl(e.target.value)
              if (error) setError(null)
            }}
            placeholder="e.g., http://127.0.0.1:52625"
            className="mgr-expand-config-input"
          />

          <label
            htmlFor="custom-speech-server-model"
            className="mgr-expand-config-label"
            style={{ marginTop: 12 }}
          >
            Model Name (optional)
          </label>
          <input
            id="custom-speech-server-model"
            type="text"
            autoComplete="off"
            spellCheck={false}
            disabled={busy}
            value={modelName}
            aria-describedby="custom-speech-server-model-hint"
            onChange={(e) => {
              setModelName(e.target.value)
              if (error) setError(null)
            }}
            placeholder="e.g., whisper-large-v3"
            className="mgr-expand-config-input"
          />
          <p id="custom-speech-server-model-hint" className="mgr-expand-config-hint">
            Leave blank for single-model local servers, or enter the exact model ID from the
            server&apos;s /v1/models endpoint.
          </p>

          <div
            className="flex items-center justify-between gap-2"
            style={{ marginTop: 12 }}
          >
            <label htmlFor="custom-speech-server-apikey" className="mgr-expand-config-label">
              API Key (optional)
            </label>
            {customServer.hasApiKey && !clearSavedApiKey && !apiKey.trim() && (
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
            {clearSavedApiKey && (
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
            id="custom-speech-server-apikey"
            type="password"
            autoComplete="off"
            spellCheck={false}
            disabled={busy}
            value={apiKey}
            onChange={(e) => {
              setApiKey(e.target.value)
              if (e.target.value.length > 0 && clearSavedApiKey) {
                setClearSavedApiKey(false)
              }
              if (error) setError(null)
            }}
            placeholder={
              customServer.hasApiKey && !clearSavedApiKey
                ? (customServer.maskedKey ?? '••••••••••••••••')
                : 'Enter your API key'
            }
            className="mgr-expand-config-input masked-key-input"
          />

          {customServer.hasApiKey && !clearSavedApiKey && !apiKey.trim() && (
            <p className="mgr-expand-config-hint">Leave blank to keep your existing API key.</p>
          )}
          {clearSavedApiKey && (
            <p className="mgr-expand-config-hint" style={{ color: 'var(--vx-warn)' }}>
              Saved API key will be cleared when you save.
            </p>
          )}

          {error && (
            <div role="alert" className="ai-error-container">
              <span className="test-result error">{error}</span>
            </div>
          )}

          {confirmingDisconnect && customServer.configured && (
            <SpeechDisconnectConfirm
              providerLabel={SPEECH_MODEL_LABELS['custom-server']}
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
            {customServer.configured && !confirmingDisconnect && (
              <button
                type="button"
                disabled={busy}
                onClick={() => setConfirmingDisconnect(true)}
                className="vx-btn vx-btn--secondary vx-btn--small"
                style={{ marginLeft: 'auto' }}
              >
                Disconnect
              </button>
            )}
          </div>
        </div>
      </form>
    </ModelModalShell>
  )
}
