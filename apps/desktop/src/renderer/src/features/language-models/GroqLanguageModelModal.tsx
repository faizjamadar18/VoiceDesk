import { useEffect, useState, type FormEvent, type JSX } from 'react'
import {
  GROQ_LANGUAGE_MODELS,
  type LanguageModelActionResult,
  type LanguageModelStatus
} from '../../../../shared/types'
import {
  GroqKeyHelpLink,
  ModelModalShell,
  ReuseGroqKeyControl
} from '../models/ModelShared'

const CUSTOM_MODEL_OPTION = '__custom__'
const DEFAULT_LANGUAGE_MODEL = GROQ_LANGUAGE_MODELS[0]?.id ?? 'openai/gpt-oss-20b'

export interface GroqLanguageModelModalProps {
  isOpen: boolean
  status: LanguageModelStatus
  onClose: () => void
  onConnected: (status: LanguageModelStatus, connectedModel: string) => void
  onDisconnected: (status: LanguageModelStatus) => void
  isDarkMode: boolean
  portal?: boolean
}

export function GroqLanguageModelModal({
  isOpen,
  status,
  onClose,
  onConnected,
  onDisconnected,
  isDarkMode,
  portal = true
}: GroqLanguageModelModalProps): JSX.Element | null {
  const modelOptions =
    status.availableModels.length > 0 ? status.availableModels : GROQ_LANGUAGE_MODELS

  const [apiKey, setApiKey] = useState('')
  const [reuseSavedKey, setReuseSavedKey] = useState(false)
  const [selectedOption, setSelectedOption] = useState(DEFAULT_LANGUAGE_MODEL)
  const [customModel, setCustomModel] = useState('')
  const [isConnecting, setIsConnecting] = useState(false)
  const [isDisconnecting, setIsDisconnecting] = useState(false)
  const [confirmingDisconnect, setConfirmingDisconnect] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!isOpen) return
    const currentModel = status.model.trim() || DEFAULT_LANGUAGE_MODEL
    const matchesKnown = modelOptions.some((option) => option.id === currentModel)

    setApiKey('')
    setReuseSavedKey(false)
    setSelectedOption(matchesKnown ? currentModel : CUSTOM_MODEL_OPTION)
    setCustomModel(matchesKnown ? '' : currentModel)
    setIsConnecting(false)
    setIsDisconnecting(false)
    setConfirmingDisconnect(false)
    setError(null)
    // Reset local form inputs only when the modal opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen])

  if (!isOpen) return null

  const busy = isConnecting || isDisconnecting
  const isCustomSelected = selectedOption === CUSTOM_MODEL_OPTION
  const visionModel = status.visionModel || 'qwen/qwen3.8-27b'

  const handleSubmit = async (event: FormEvent): Promise<void> => {
    event.preventDefault()
    if (busy) return
    setError(null)

    const targetModel = isCustomSelected ? customModel.trim() : selectedOption.trim()
    if (!targetModel) {
      setError('Please enter a custom model ID.')
      return
    }

    const trimmedKey = apiKey.trim()
    if (!status.connected && !trimmedKey && !reuseSavedKey) {
      setError('Please enter your API key')
      return
    }

    setIsConnecting(true)
    try {
      const result: LanguageModelActionResult | undefined =
        await window.kestrel?.connectGroqLanguageModel?.({
          apiKey: trimmedKey || undefined,
          model: targetModel,
          reuseSavedGroqKey: reuseSavedKey ? true : undefined
        })

      if (!result) {
        setError('Language model controls are unavailable.')
        return
      }
      if (!result.ok) {
        setError(result.error ?? 'Failed to connect Groq language model.')
        return
      }

      onConnected(result.status, result.status.model || targetModel)
      onClose()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to connect Groq language model.')
    } finally {
      setIsConnecting(false)
    }
  }

  const handleConfirmDisconnect = async (): Promise<void> => {
    if (busy) return
    setError(null)
    setIsDisconnecting(true)
    try {
      const result = await window.kestrel?.disconnectGroqLanguageModel?.()
      if (!result) {
        setError('Language model controls are unavailable.')
        return
      }
      if (!result.ok) {
        setError(result.error ?? 'Failed to disconnect Groq language model.')
        return
      }
      onDisconnected(result.status)
      onClose()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to disconnect Groq language model.')
    } finally {
      setIsDisconnecting(false)
    }
  }

  return (
    <ModelModalShell
      isOpen={isOpen}
      title="Groq"
      subtitle="Configure Groq for AI commands, Agent Mode, and polishing."
      logoProvider="groq"
      logoAlt="Groq"
      onClose={onClose}
      isDarkMode={isDarkMode}
      portal={portal}
      disableClose={busy}
    >
      <form onSubmit={(e) => void handleSubmit(e)} className="mgr-expand-config">
        <div className="mgr-expand-config-form">
          <div className="flex items-center justify-between gap-2">
            <label htmlFor="groq-language-api-key" className="mgr-expand-config-label">
              API Key
            </label>
            {status.connected && status.maskedKey && (
              <span
                className="font-mono"
                style={{
                  fontSize: 'var(--vx-fs-caption)',
                  color: 'var(--vx-muted)',
                  marginBottom: 6
                }}
              >
                Saved: {status.maskedKey}
              </span>
            )}
          </div>

          <input
            id="groq-language-api-key"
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
                : status.connected
                  ? '••••••••••••••••'
                  : 'Enter your Groq API key'
            }
            className="mgr-expand-config-input masked-key-input"
          />

          <ReuseGroqKeyControl
            canReuse={status.hasReusableSpeechGroqKey}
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

          <label
            htmlFor="groq-language-model-select"
            className="mgr-expand-config-label"
            style={{ marginTop: 12 }}
          >
            Model
          </label>
          <select
            id="groq-language-model-select"
            disabled={busy}
            value={selectedOption}
            onChange={(e) => {
              setSelectedOption(e.target.value)
              if (error) setError(null)
            }}
            className="mgr-expand-config-input mgr-expand-config-select"
          >
            {modelOptions.map((option) => (
              <option key={option.id} value={option.id}>
                {option.label}
              </option>
            ))}
            <option value={CUSTOM_MODEL_OPTION}>Custom model...</option>
          </select>

          {isCustomSelected && (
            <input
              id="groq-language-custom-model"
              type="text"
              autoComplete="off"
              spellCheck={false}
              disabled={busy}
              value={customModel}
              onChange={(e) => {
                setCustomModel(e.target.value)
                if (error) setError(null)
              }}
              placeholder="e.g., llama-3.3-70b-versatile"
              aria-label="Custom model ID"
              className="mgr-expand-config-input"
              style={{ marginTop: 8 }}
            />
          )}

          <p className="mgr-expand-config-hint">
            Screen Q&amp;A automatically uses <span className="font-mono">{visionModel}</span> on
            this same Groq key.
          </p>

          {error && (
            <div role="alert" className="ai-error-container">
              <span className="test-result error">{error}</span>
            </div>
          )}

          {confirmingDisconnect && status.connected && (
            <div className="disconnect-modal-panel">
              <p className="disconnect-modal-message">
                Disconnect <span className="font-semibold">Groq</span>? AI polishing, Screen
                Q&amp;A, and Agent Mode will pause until you reconnect a key.
              </p>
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
                  {isDisconnecting ? 'Disconnecting...' : 'Confirm Disconnect'}
                </button>
              </div>
            </div>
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
              {isConnecting ? 'Connecting...' : 'Connect'}
            </button>
            {status.connected && !confirmingDisconnect && (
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
