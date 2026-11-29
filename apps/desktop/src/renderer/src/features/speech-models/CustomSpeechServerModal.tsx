import { useEffect, useState, type FormEvent, type JSX } from 'react'
import { ServerIcon } from '../../components/dashboard-icons'
import type {
  SpeechActionResult,
  SpeechModelId,
  SpeechProviderStatus
} from '../../../../shared/types'
import {
  getModalInputStyle,
  getReadySpeechFallbackOptions,
  ModelModalShell,
  SpeechDisconnectConfirm,
  SPEECH_MODEL_LABELS
} from '../models/ModelShared'

export interface CustomSpeechServerModalProps {
  isOpen: boolean
  status: SpeechProviderStatus
  onClose: () => void
  onUpdated: (status: SpeechProviderStatus) => void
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

      onUpdated(result.status)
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
      onUpdated(result.status)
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
      icon={
        <span
          aria-hidden="true"
          className={`inline-flex items-center justify-center w-11 h-11 rounded-xl shrink-0 border ${
            isDarkMode
              ? 'bg-white/5 border-white/10 text-gray-200'
              : 'bg-gray-100 border-gray-200 text-gray-700'
          }`}
        >
          <ServerIcon size={20} />
        </span>
      }
      onClose={onClose}
      isDarkMode={isDarkMode}
      portal={portal}
      disableClose={busy}
    >
      <div
        className={`flex items-center justify-between rounded-xl px-3.5 py-2.5 mb-5 text-xs ${
          isDarkMode ? 'bg-white/5 text-gray-300' : 'bg-gray-100 text-gray-700'
        }`}
      >
        <span className={isDarkMode ? 'text-gray-400' : 'text-gray-500'}>Languages</span>
        <span className="font-medium">Auto</span>
      </div>

      <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
        <div className="space-y-1.5">
          <label
            htmlFor="custom-speech-server-url"
            className={`block text-xs font-medium ${
              isDarkMode ? 'text-gray-300' : 'text-gray-700'
            }`}
          >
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
            className={`w-full h-10 px-3 rounded-lg text-sm outline-none transition-colors ${
              isDarkMode
                ? 'text-gray-100 placeholder:text-gray-500'
                : 'text-gray-900 placeholder:text-gray-400'
            }`}
            style={getModalInputStyle(isDarkMode)}
          />
        </div>

        <div className="space-y-1.5">
          <label
            htmlFor="custom-speech-server-model"
            className={`block text-xs font-medium ${
              isDarkMode ? 'text-gray-300' : 'text-gray-700'
            }`}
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
            className={`w-full h-10 px-3 rounded-lg text-sm outline-none transition-colors ${
              isDarkMode
                ? 'text-gray-100 placeholder:text-gray-500'
                : 'text-gray-900 placeholder:text-gray-400'
            }`}
            style={getModalInputStyle(isDarkMode)}
          />
          <p
            id="custom-speech-server-model-hint"
            className={`text-xs leading-relaxed ${
              isDarkMode ? 'text-gray-400' : 'text-gray-500'
            }`}
          >
            Leave blank for single-model local servers, or enter the exact model ID from the
            server&apos;s /v1/models endpoint.
          </p>
        </div>

        <div className="space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <label
              htmlFor="custom-speech-server-apikey"
              className={`block text-xs font-medium ${
                isDarkMode ? 'text-gray-300' : 'text-gray-700'
              }`}
            >
              API Key (optional)
            </label>
            {customServer.hasApiKey && !clearSavedApiKey && !apiKey.trim() && (
              <button
                type="button"
                disabled={busy}
                onClick={() => setClearSavedApiKey(true)}
                className={`text-xs underline-offset-2 hover:underline cursor-pointer ${
                  isDarkMode ? 'text-gray-400 hover:text-gray-200' : 'text-gray-500 hover:text-gray-800'
                }`}
              >
                Remove saved key
              </button>
            )}
            {clearSavedApiKey && (
              <button
                type="button"
                disabled={busy}
                onClick={() => setClearSavedApiKey(false)}
                className={`text-xs underline-offset-2 hover:underline cursor-pointer ${
                  isDarkMode ? 'text-blue-400 hover:text-blue-300' : 'text-blue-600 hover:text-blue-700'
                }`}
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
            className={`w-full h-10 px-3 rounded-lg text-sm outline-none transition-colors ${
              isDarkMode
                ? 'text-gray-100 placeholder:text-gray-500'
                : 'text-gray-900 placeholder:text-gray-400'
            }`}
            style={getModalInputStyle(isDarkMode)}
          />

          {customServer.hasApiKey && !clearSavedApiKey && !apiKey.trim() && (
            <p className={`text-xs ${isDarkMode ? 'text-gray-400' : 'text-gray-500'}`}>
              Leave blank to keep your existing API key.
            </p>
          )}
          {clearSavedApiKey && (
            <p className={`text-xs ${isDarkMode ? 'text-amber-300' : 'text-amber-700'}`}>
              Saved API key will be cleared when you save.
            </p>
          )}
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

        <div className="flex items-center justify-between gap-3 pt-2">
          <div>
            {customServer.configured && !confirmingDisconnect && (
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
              {isSubmitting ? 'Connecting...' : 'Save'}
            </button>
          </div>
        </div>
      </form>
    </ModelModalShell>
  )
}
