import { useEffect, useState, type FormEvent, type JSX } from 'react'
import type {
  GroqSpeechModelId,
  SpeechActionResult,
  SpeechModelId,
  SpeechProviderStatus
} from '../../../../shared/types'
import {
  getReadySpeechFallbackOptions,
  GroqKeyHelpLink,
  ModelModalShell,
  ReuseGroqKeyControl,
  SpeechDisconnectConfirm,
  SPEECH_MODEL_LABELS
} from '../models/ModelShared'
import { CloseXIcon } from '../models/ProviderLogos'

interface GroqSpeechModelMeta {
  title: string
  subtitle: string
  description: string
}

const GROQ_SPEECH_META: Record<GroqSpeechModelId, GroqSpeechModelMeta> = {
  'whisper-large-v3-turbo-groq': {
    title: 'Groq',
    subtitle: 'Whisper Large v3 Turbo',
    description: "Whisper Large v3 Turbo model with Groq's lightning-speed inference"
  },
  'whisper-large-v3-groq': {
    title: 'Groq',
    subtitle: 'Whisper Large v3',
    description: 'Full Whisper Large v3 model on Groq — higher accuracy'
  }
}

export interface GroqSpeechModalProps {
  modelId: GroqSpeechModelId | null
  status: SpeechProviderStatus
  onClose: () => void
  onUpdated: (status: SpeechProviderStatus) => void
  isDarkMode: boolean
  portal?: boolean
}

export function GroqSpeechModal({
  modelId,
  status,
  onClose,
  onUpdated,
  isDarkMode,
  portal = true
}: GroqSpeechModalProps): JSX.Element | null {
  const [apiKey, setApiKey] = useState('')
  const [reuseSavedKey, setReuseSavedKey] = useState(false)
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [isDisconnecting, setIsDisconnecting] = useState(false)
  const [confirmingDisconnect, setConfirmingDisconnect] = useState(false)
  const [selectedFallback, setSelectedFallback] = useState<SpeechModelId | ''>('')
  const [error, setError] = useState<string | null>(null)

  const providerStatus =
    modelId === 'whisper-large-v3-turbo-groq' ? status.groqTurbo : status.groqV3
  const configured = Boolean(modelId && providerStatus.configured)
  const isActive = Boolean(modelId && status.activeModelId === modelId)
  const fallbackOptions = modelId ? getReadySpeechFallbackOptions(status, modelId) : []

  useEffect(() => {
    setApiKey('')
    setReuseSavedKey(false)
    setIsSubmitting(false)
    setIsDisconnecting(false)
    setConfirmingDisconnect(false)
    setError(null)
    if (modelId) {
      const options = getReadySpeechFallbackOptions(status, modelId)
      setSelectedFallback(options[0]?.id ?? '')
    } else {
      setSelectedFallback('')
    }
    // Reset local form inputs only when the modal opens or switches target model.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [modelId])

  if (!modelId) return null

  const meta = GROQ_SPEECH_META[modelId]
  const canReuse = !configured && status.hasReusableGroqKey
  const busy = isSubmitting || isDisconnecting

  const handleSubmit = async (event: FormEvent): Promise<void> => {
    event.preventDefault()
    if (busy || confirmingDisconnect) return
    setError(null)

    const trimmedKey = apiKey.trim()

    // Already configured and user did not enter a new key or select reuse: activate or close cleanly.
    if (configured && !trimmedKey && !reuseSavedKey) {
      if (!isActive) {
        setIsSubmitting(true)
        try {
          const result = await window.kestrel?.selectSpeechModel?.(modelId)
          if (result && !result.ok) {
            setError(result.error ?? 'Could not activate Groq speech model.')
            return
          }
          if (result?.status) {
            onUpdated(result.status)
          }
        } catch (err) {
          setError(err instanceof Error ? err.message : 'Could not activate Groq speech model.')
          return
        } finally {
          setIsSubmitting(false)
        }
      }
      onClose()
      return
    }

    if (!reuseSavedKey && !trimmedKey) {
      setError('Groq API key is required.')
      return
    }

    setIsSubmitting(true)
    try {
      const result: SpeechActionResult | undefined = await window.kestrel?.saveGroqSpeechKey?.({
        modelId,
        apiKey: reuseSavedKey ? undefined : trimmedKey,
        reuseSavedGroqKey: reuseSavedKey ? true : undefined,
        activate: true
      })

      if (!result) {
        setError('Speech provider controls are unavailable.')
        return
      }
      if (!result.ok) {
        setError(result.error ?? 'Failed to save Groq API key.')
        return
      }

      onUpdated(result.status)
      onClose()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save Groq API key.')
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
        setError(result.error ?? 'Failed to disconnect Groq speech provider.')
        return
      }
      onUpdated(result.status)
      onClose()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to disconnect Groq speech provider.')
    } finally {
      setIsDisconnecting(false)
    }
  }

  return (
    <ModelModalShell
      isOpen={Boolean(modelId)}
      title={`${meta.title} — ${meta.subtitle}`}
      subtitle={meta.description}
      logoProvider="groq"
      logoAlt="Groq"
      onClose={onClose}
      isDarkMode={isDarkMode}
      portal={portal}
      disableClose={busy}
    >
      <div className="mgr-expand-details">
        <div className="mgr-expand-detail-item">
          <span className="mgr-expand-detail-label">Languages</span>
          <span className="mgr-expand-detail-value">English-only</span>
        </div>
      </div>

      <form onSubmit={(e) => void handleSubmit(e)} className="mgr-expand-config">
        <div className="mgr-expand-config-form">
          <div className="flex items-center justify-between gap-2">
            <label htmlFor={`groq-speech-key-${modelId}`} className="mgr-expand-config-label">
              API Key
            </label>
            {configured && providerStatus.maskedKey && (
              <span
                className="font-mono"
                style={{
                  fontSize: 'var(--vx-fs-caption)',
                  color: 'var(--vx-muted)',
                  marginBottom: 6
                }}
              >
                Saved: {providerStatus.maskedKey}
              </span>
            )}
          </div>

          <input
            id={`groq-speech-key-${modelId}`}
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
                ? 'Using saved Groq key'
                : configured
                  ? '••••••••••••••••'
                  : 'Enter your Groq API key'
            }
            className="mgr-expand-config-input masked-key-input"
          />

          {configured && !apiKey.trim() && (
            <p className="mgr-expand-config-hint">Leave blank to keep your existing API key.</p>
          )}

          <ReuseGroqKeyControl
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
            <GroqKeyHelpLink />
          </p>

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
