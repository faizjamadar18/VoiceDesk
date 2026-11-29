import { useEffect, useState, type FormEvent, type JSX } from 'react'
import {
  GROQ_LANGUAGE_MODELS,
  type LanguageModelActionResult,
  type LanguageModelStatus
} from '../../../../shared/types'
import {
  getModalInputStyle,
  GroqBrandMark,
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
      icon={<GroqBrandMark size="lg" isDarkMode={isDarkMode} />}
      onClose={onClose}
      isDarkMode={isDarkMode}
      portal={portal}
      disableClose={busy}
    >
      <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
        <div className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <label
              htmlFor="groq-language-api-key"
              className={`block text-xs font-medium ${
                isDarkMode ? 'text-gray-300' : 'text-gray-700'
              }`}
            >
              API Key
            </label>
            {status.connected && status.maskedKey && (
              <span
                className={`text-xs font-mono ${
                  isDarkMode ? 'text-gray-400' : 'text-gray-500'
                }`}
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
            className={`w-full h-10 px-3 rounded-lg text-sm outline-none transition-colors ${
              isDarkMode
                ? 'text-gray-100 placeholder:text-gray-500'
                : 'text-gray-900 placeholder:text-gray-400'
            }`}
            style={getModalInputStyle(isDarkMode)}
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

          <div className="pt-0.5">
            <GroqKeyHelpLink isDarkMode={isDarkMode} />
          </div>
        </div>

        <div className="space-y-1.5">
          <label
            htmlFor="groq-language-model-select"
            className={`block text-xs font-medium ${
              isDarkMode ? 'text-gray-300' : 'text-gray-700'
            }`}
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
            className={`w-full h-10 px-3 rounded-lg text-sm outline-none transition-colors ${
              isDarkMode ? 'text-gray-100' : 'text-gray-900'
            }`}
            style={getModalInputStyle(isDarkMode)}
          >
            {modelOptions.map((option) => (
              <option
                key={option.id}
                value={option.id}
                className={isDarkMode ? 'bg-zinc-900 text-gray-100' : 'bg-white text-gray-900'}
              >
                {option.label}
              </option>
            ))}
            <option
              value={CUSTOM_MODEL_OPTION}
              className={isDarkMode ? 'bg-zinc-900 text-gray-100' : 'bg-white text-gray-900'}
            >
              Custom model...
            </option>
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
              className={`w-full h-10 px-3 mt-2 rounded-lg text-sm outline-none transition-colors ${
                isDarkMode
                  ? 'text-gray-100 placeholder:text-gray-500'
                  : 'text-gray-900 placeholder:text-gray-400'
              }`}
              style={getModalInputStyle(isDarkMode)}
            />
          )}

          <p className={`text-xs pt-1 ${isDarkMode ? 'text-gray-400' : 'text-gray-600'}`}>
            Screen Q&amp;A automatically uses <span className="font-mono">{visionModel}</span> on
            this same Groq key.
          </p>
        </div>

        {error && (
          <div
            role="alert"
            className={`rounded-lg px-3 py-2 text-xs border ${
              isDarkMode
                ? 'bg-red-500/10 border-red-500/30 text-red-300'
                : 'bg-red-50 border-red-200 text-red-700'
            }`}
          >
            {error}
          </div>
        )}

        {confirmingDisconnect && status.connected && (
          <div
            className={`rounded-xl p-3.5 border space-y-3 ${
              isDarkMode
                ? 'bg-red-500/10 border-red-500/25 text-gray-100'
                : 'bg-red-50 border-red-200 text-gray-900'
            }`}
          >
            <div className="text-xs leading-relaxed">
              Disconnect <span className="font-semibold">Groq</span>? AI polishing, Screen Q&amp;A,
              and Agent Mode will pause until you reconnect a key.
            </div>
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={() => setConfirmingDisconnect(false)}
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
                disabled={busy}
                onClick={() => void handleConfirmDisconnect()}
                className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-red-600 text-white hover:bg-red-700 transition-colors cursor-pointer disabled:opacity-50"
              >
                {isDisconnecting ? 'Disconnecting...' : 'Confirm Disconnect'}
              </button>
            </div>
          </div>
        )}

        <div className="flex items-center justify-between gap-3 pt-2">
          <div>
            {status.connected && !confirmingDisconnect && (
              <button
                type="button"
                disabled={busy}
                onClick={() => setConfirmingDisconnect(true)}
                className={`px-3 py-2 rounded-lg text-xs font-medium border transition-colors cursor-pointer disabled:opacity-50 ${
                  isDarkMode
                    ? 'border-red-500/30 text-red-400 hover:bg-red-500/10'
                    : 'border-red-200 text-red-600 hover:bg-red-50'
                }`}
              >
                Disconnect
              </button>
            )}
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={onClose}
              className={`px-4 py-2 rounded-lg text-xs font-medium border transition-colors cursor-pointer disabled:opacity-50 ${
                isDarkMode
                  ? 'border-white/15 text-gray-300 hover:bg-white/5'
                  : 'border-gray-300 text-gray-700 hover:bg-gray-100'
              }`}
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={busy}
              className={`px-4 py-2 rounded-lg text-xs font-semibold transition-colors cursor-pointer disabled:opacity-50 ${
                isDarkMode
                  ? 'bg-white text-zinc-900 hover:bg-gray-200'
                  : 'bg-zinc-900 text-white hover:bg-zinc-800'
              }`}
            >
              {isConnecting ? 'Connecting...' : 'Connect'}
            </button>
          </div>
        </div>
      </form>
    </ModelModalShell>
  )
}
