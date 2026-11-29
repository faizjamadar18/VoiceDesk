import { useEffect, useState, type FormEvent, type JSX } from 'react'
import type {
  GroqSpeechModelId,
  SpeechActionResult,
  SpeechModelId,
  SpeechProviderStatus
} from '../../../../shared/types'
import {
  getModalInputStyle,
  getReadySpeechFallbackOptions,
  GroqBrandMark,
  GroqKeyHelpLink,
  ModelModalShell,
  ReuseGroqKeyControl,
  SpeechDisconnectConfirm,
  SPEECH_MODEL_LABELS
} from '../models/ModelShared'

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
    if (busy) return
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
      icon={<GroqBrandMark size="lg" isDarkMode={isDarkMode} />}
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
        <span className="font-medium">Multilingual</span>
      </div>

      <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
        <div className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <label
              htmlFor={`groq-speech-key-${modelId}`}
              className={`block text-xs font-medium ${
                isDarkMode ? 'text-gray-300' : 'text-gray-700'
              }`}
            >
              API Key
            </label>
            {configured && providerStatus.maskedKey && (
              <span
                className={`text-xs font-mono ${
                  isDarkMode ? 'text-gray-400' : 'text-gray-500'
                }`}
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
            className={`w-full h-10 px-3 rounded-lg text-sm outline-none transition-colors ${
              isDarkMode
                ? 'text-gray-100 placeholder:text-gray-500'
                : 'text-gray-900 placeholder:text-gray-400'
            }`}
            style={getModalInputStyle(isDarkMode)}
          />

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

          <div className="pt-0.5">
            <GroqKeyHelpLink isDarkMode={isDarkMode} />
          </div>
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

        <div className="flex items-center justify-between gap-3 pt-2">
          <div>
            {configured && !confirmingDisconnect && (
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
              {isSubmitting ? 'Saving...' : 'Save'}
            </button>
          </div>
        </div>
      </form>
    </ModelModalShell>
  )
}
