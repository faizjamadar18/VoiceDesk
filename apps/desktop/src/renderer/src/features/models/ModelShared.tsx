import { useEffect, type JSX, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { CheckIcon, ExternalLinkIcon, XIcon } from '../../components/dashboard-icons'
import type { SpeechModelId, SpeechProviderStatus } from '../../../../shared/types'

export const GROQ_CONSOLE_KEYS_URL = 'https://console.groq.com/keys'

export const SPEECH_MODEL_LABELS: Record<SpeechModelId, string> = {
  'parakeet-tdt-0.6b-v2': 'Parakeet V2',
  'whisper-large-v3-turbo-groq': 'Groq Whisper Large v3 Turbo',
  'whisper-large-v3-groq': 'Groq Whisper Large v3',
  'custom-server': 'Custom Server'
}

/** Open an external link safely in the user's browser without triggering auth login state. */
export function openExternalUrl(url: string): void {
  try {
    window.open(url, '_blank', 'noopener,noreferrer')
  } catch {
    // Best-effort browser open; the URL stays visible in UI tooltips/attributes.
  }
}

/** Return configured/downloaded speech models other than `excludedModelId`. */
export function getReadySpeechFallbackOptions(
  status: SpeechProviderStatus,
  excludedModelId: SpeechModelId
): Array<{ id: SpeechModelId; label: string }> {
  const candidates: Array<{ id: SpeechModelId; ready: boolean }> = [
    { id: 'whisper-large-v3-turbo-groq', ready: status.groqTurbo.configured },
    { id: 'whisper-large-v3-groq', ready: status.groqV3.configured },
    { id: 'custom-server', ready: status.customServer.configured },
    { id: 'parakeet-tdt-0.6b-v2', ready: status.parakeet.downloaded }
  ]

  return candidates
    .filter((item) => item.id !== excludedModelId && item.ready)
    .map((item) => ({ id: item.id, label: SPEECH_MODEL_LABELS[item.id] }))
}

export function GroqBrandMark({
  size = 'md',
  isDarkMode = true
}: {
  size?: 'sm' | 'md' | 'lg'
  isDarkMode?: boolean
}): JSX.Element {
  const sizeClass =
    size === 'sm' ? 'w-7 h-7 rounded-lg' : size === 'lg' ? 'w-11 h-11 rounded-xl' : 'w-9 h-9 rounded-xl'
  const svgSize = size === 'sm' ? 16 : size === 'lg' ? 22 : 18

  return (
    <span
      aria-hidden="true"
      className={`inline-flex items-center justify-center shrink-0 border ${sizeClass} ${
        isDarkMode
          ? 'bg-orange-500/15 border-orange-400/25 text-orange-400'
          : 'bg-orange-50 border-orange-200 text-orange-600'
      }`}
    >
      <svg
        width={svgSize}
        height={svgSize}
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2.1"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d="M12 4a8 8 0 1 0 7.75 10H13" />
        <circle cx="12" cy="12" r="2.2" fill="currentColor" stroke="none" />
      </svg>
    </span>
  )
}

export function ActiveCheckBadge({ isDarkMode }: { isDarkMode: boolean }): JSX.Element {
  return (
    <span
      aria-label="Active"
      className={`inline-flex items-center justify-center w-6 h-6 rounded-full shrink-0 shadow-sm ${
        isDarkMode ? 'bg-white text-zinc-900' : 'bg-zinc-900 text-white'
      }`}
    >
      <CheckIcon size={14} />
    </span>
  )
}

export function getModelCardStyle(isActive: boolean, isDarkMode: boolean): React.CSSProperties {
  if (isDarkMode) {
    return {
      background: 'var(--dark-dashboard-card-background, #222327)',
      border: isActive
        ? '1px solid rgba(255, 255, 255, 0.45)'
        : '1px solid var(--dark-border-subtle, rgba(223, 226, 232, 0.06))',
      boxShadow: isActive
        ? '0 4px 16px rgba(0, 0, 0, 0.35), inset 0 1px 0 rgba(255, 255, 255, 0.08)'
        : '0 1px 6px rgba(0, 0, 0, 0.2), inset 0 1px 0 var(--dark-surface-highlight, rgba(239, 241, 245, 0.02))'
    }
  }

  return {
    background: 'linear-gradient(165deg, rgb(252, 252, 252), rgb(248, 248, 248))',
    border: isActive ? '1px solid rgba(17, 24, 39, 0.35)' : '1px solid #ffffff',
    boxShadow: isActive ? '0 4px 14px rgba(0, 0, 0, 0.08)' : '0 1px 3px rgba(0, 0, 0, 0.05)'
  }
}

export function getModalInputStyle(isDarkMode: boolean): React.CSSProperties {
  return {
    backgroundColor: isDarkMode ? 'var(--dark-modal-elevated, #1f2024)' : '#ffffff',
    border: isDarkMode
      ? '1px solid var(--dark-modal-control-border, rgba(223, 226, 232, 0.12))'
      : '1px solid rgba(0, 0, 0, 0.14)'
  }
}

export interface ModelModalShellProps {
  isOpen: boolean
  title: string
  subtitle?: string
  icon?: ReactNode
  onClose: () => void
  isDarkMode: boolean
  portal?: boolean
  disableClose?: boolean
  children: ReactNode
}

export function ModelModalShell({
  isOpen,
  title,
  subtitle,
  icon,
  onClose,
  isDarkMode,
  portal = true,
  disableClose = false,
  children
}: ModelModalShellProps): JSX.Element | null {
  useEffect(() => {
    if (!isOpen) return

    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape' && !disableClose) {
        onClose()
      }
    }

    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [isOpen, disableClose, onClose])

  if (!isOpen) return null

  const modalNode = (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={title}
      onClick={() => {
        if (!disableClose) onClose()
      }}
    >
      <div
        className={`w-full max-w-lg rounded-2xl p-6 shadow-2xl ${
          isDarkMode ? 'text-gray-100' : 'text-gray-900'
        }`}
        onClick={(e) => e.stopPropagation()}
        style={{
          backgroundColor: isDarkMode ? 'var(--dark-modal-background, #1a1b1e)' : '#ffffff',
          border: isDarkMode
            ? '1px solid var(--dark-modal-border, rgba(223, 226, 232, 0.08))'
            : '1px solid rgba(0, 0, 0, 0.08)',
          boxShadow: isDarkMode
            ? 'var(--dark-modal-shadow, 0 24px 64px -20px #000000d1)'
            : '0 24px 64px -20px rgba(0, 0, 0, 0.2)'
        }}
      >
        <div className="flex items-start justify-between gap-3 mb-5">
          <div className="flex items-start gap-3 min-w-0">
            {icon}
            <div className="min-w-0">
              <h2
                className={`text-lg font-semibold leading-snug ${
                  isDarkMode ? 'text-white' : 'text-gray-900'
                }`}
              >
                {title}
              </h2>
              {subtitle && (
                <p
                  className={`text-xs mt-1 leading-relaxed ${
                    isDarkMode ? 'text-gray-400' : 'text-gray-600'
                  }`}
                >
                  {subtitle}
                </p>
              )}
            </div>
          </div>

          <button
            type="button"
            aria-label="Close"
            disabled={disableClose}
            onClick={onClose}
            className={`modal-close-btn shrink-0 ${
              isDarkMode ? 'text-gray-400 hover:text-white' : 'text-gray-500 hover:text-gray-900'
            }`}
          >
            <XIcon size={18} />
          </button>
        </div>

        {children}
      </div>
    </div>
  )

  if (portal && typeof document !== 'undefined' && document.body) {
    return createPortal(modalNode, document.body)
  }

  return modalNode
}

export function GroqKeyHelpLink({ isDarkMode }: { isDarkMode: boolean }): JSX.Element {
  return (
    <button
      type="button"
      onClick={() => openExternalUrl(GROQ_CONSOLE_KEYS_URL)}
      title={GROQ_CONSOLE_KEYS_URL}
      className={`inline-flex items-center gap-1.5 text-xs font-medium underline-offset-2 hover:underline cursor-pointer ${
        isDarkMode ? 'text-blue-400 hover:text-blue-300' : 'text-blue-600 hover:text-blue-700'
      }`}
    >
      <span>Get your Groq API key</span>
      <ExternalLinkIcon size={12} />
    </button>
  )
}

export interface ReuseGroqKeyControlProps {
  canReuse: boolean
  isReusing: boolean
  disabled?: boolean
  isDarkMode: boolean
  onUseSaved: () => void
  onClearReuse: () => void
}

export function ReuseGroqKeyControl({
  canReuse,
  isReusing,
  disabled = false,
  isDarkMode,
  onUseSaved,
  onClearReuse
}: ReuseGroqKeyControlProps): JSX.Element | null {
  if (!canReuse) return null

  if (isReusing) {
    return (
      <div
        className={`flex items-center justify-between gap-2 rounded-lg px-3 py-2 text-xs border ${
          isDarkMode
            ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'
            : 'bg-emerald-50 border-emerald-200 text-emerald-800'
        }`}
      >
        <span className="font-medium">Using saved Groq key</span>
        <button
          type="button"
          disabled={disabled}
          onClick={onClearReuse}
          className={`text-xs font-medium underline-offset-2 hover:underline cursor-pointer ${
            isDarkMode ? 'text-gray-300 hover:text-white' : 'text-gray-700 hover:text-gray-900'
          }`}
        >
          Use different key
        </button>
      </div>
    )
  }

  return (
    <div className="flex items-center justify-between gap-2">
      <button
        type="button"
        disabled={disabled}
        onClick={onUseSaved}
        className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors cursor-pointer ${
          isDarkMode
            ? 'bg-white/5 border-white/15 text-gray-200 hover:bg-white/10 hover:text-white'
            : 'bg-gray-100 border-gray-300 text-gray-800 hover:bg-gray-200'
        }`}
      >
        Reuse saved Groq key
      </button>
    </div>
  )
}

export interface SpeechDisconnectConfirmProps {
  providerLabel: string
  isActive: boolean
  fallbackOptions: Array<{ id: SpeechModelId; label: string }>
  selectedFallback: SpeechModelId | ''
  onChangeFallback: (value: SpeechModelId | '') => void
  onCancel: () => void
  onConfirm: () => void
  busy?: boolean
  isDarkMode: boolean
}

export function SpeechDisconnectConfirm({
  providerLabel,
  isActive,
  fallbackOptions,
  selectedFallback,
  onChangeFallback,
  onCancel,
  onConfirm,
  busy = false,
  isDarkMode
}: SpeechDisconnectConfirmProps): JSX.Element {
  return (
    <div
      className={`rounded-xl p-3.5 border space-y-3 ${
        isDarkMode
          ? 'bg-red-500/10 border-red-500/25 text-gray-100'
          : 'bg-red-50 border-red-200 text-gray-900'
      }`}
    >
      <div className="text-xs leading-relaxed">
        Disconnect <span className="font-semibold">{providerLabel}</span>? Its saved credentials will
        be removed.
      </div>

      {isActive && fallbackOptions.length > 0 && (
        <label className="block space-y-1">
          <span
            className={`block text-xs font-medium ${
              isDarkMode ? 'text-gray-300' : 'text-gray-700'
            }`}
          >
            Switch active transcription model to
          </span>
          <select
            value={selectedFallback}
            disabled={busy}
            onChange={(e) => onChangeFallback(e.target.value as SpeechModelId | '')}
            className={`w-full h-9 px-2.5 rounded-lg text-xs outline-none ${
              isDarkMode ? 'text-gray-100' : 'text-gray-900'
            }`}
            style={getModalInputStyle(isDarkMode)}
          >
            {fallbackOptions.map((option) => (
              <option
                key={option.id}
                value={option.id}
                className={isDarkMode ? 'bg-zinc-900 text-gray-100' : 'bg-white text-gray-900'}
              >
                {option.label}
              </option>
            ))}
            <option
              value=""
              className={isDarkMode ? 'bg-zinc-900 text-gray-100' : 'bg-white text-gray-900'}
            >
              None (disable transcription)
            </option>
          </select>
        </label>
      )}

      <div className="flex items-center justify-end gap-2">
        <button
          type="button"
          disabled={busy}
          onClick={onCancel}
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
          onClick={onConfirm}
          className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-red-600 text-white hover:bg-red-700 transition-colors cursor-pointer disabled:opacity-50"
        >
          {busy ? 'Disconnecting...' : 'Confirm Disconnect'}
        </button>
      </div>
    </div>
  )
}
