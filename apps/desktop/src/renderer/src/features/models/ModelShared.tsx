import { useEffect, type CSSProperties, type JSX, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { CheckIcon, ExternalLinkIcon } from '../../components/dashboard-icons'
import type { SpeechModelId, SpeechProviderStatus } from '../../../../shared/types'
import { ActiveCheckTag, CloseXIcon, ProviderLogo } from './ProviderLogos'

export { ActiveCheckTag, ProviderLogo }

export const GROQ_CONSOLE_KEYS_URL = 'https://console.groq.com/keys'

export const SPEECH_MODEL_LABELS: Record<SpeechModelId, string> = {
  'parakeet-tdt-0.6b-v2': 'Parakeet V2',
  'nemotron-streaming-en': 'Nemotron EN',
  'medium.en': 'Whisper Medium (English)',
  'small.en': 'Whisper Small (English)',
  'base.en': 'Whisper Base (English)',
  'tiny.en': 'Whisper Tiny (English)',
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
    { id: 'parakeet-tdt-0.6b-v2', ready: status.parakeet.downloaded },
    { id: 'nemotron-streaming-en', ready: status.nemotron.downloaded },
    { id: 'medium.en', ready: status.whisper['medium.en'].downloaded },
    { id: 'small.en', ready: status.whisper['small.en'].downloaded },
    { id: 'base.en', ready: status.whisper['base.en'].downloaded },
    { id: 'tiny.en', ready: status.whisper['tiny.en'].downloaded }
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
  const boxSize = size === 'sm' ? 28 : size === 'lg' ? 40 : 32
  const logoSize = size === 'sm' ? 16 : size === 'lg' ? 22 : 18

  return (
    <span
      aria-hidden="true"
      className="inline-flex items-center justify-center shrink-0"
      style={{
        width: boxSize,
        height: boxSize,
        borderRadius: 9,
        background: isDarkMode ? '#232326' : '#ffffff',
        boxShadow: isDarkMode
          ? '0 0 0 1px #29292d'
          : '0 0 0 1px #ebebeb, 0 1px 2px rgba(0, 0, 0, 0.04)'
      }}
    >
      <ProviderLogo provider="groq" variant="raw" size={logoSize} isDarkMode={isDarkMode} />
    </span>
  )
}

export function ActiveCheckBadge({ isDarkMode: _isDarkMode }: { isDarkMode: boolean }): JSX.Element {
  return (
    <span
      aria-label="Active"
      className="inline-flex items-center justify-center w-5 h-5 rounded-full shrink-0 bg-[#126ff6] text-white"
    >
      <CheckIcon size={12} />
    </span>
  )
}

export function getModelCardStyle(isActive: boolean, isDarkMode: boolean): CSSProperties {
  if (isDarkMode) {
    return {
      background: isActive ? 'var(--vx-card, #1b1b1e)' : 'transparent',
      border: 'none',
      boxShadow: isActive
        ? 'inset 0 0 0 1.67px var(--vx-ink, #f4f4f5), var(--vx-shadow-xs, 0 1px 2px rgba(0, 0, 0, 0.4))'
        : 'none'
    }
  }

  return {
    background: isActive ? 'var(--vx-card, #ffffff)' : 'transparent',
    border: 'none',
    boxShadow: isActive
      ? 'inset 0 0 0 1.67px var(--vx-ink, #171717), var(--vx-shadow-xs, 0 1px 2px rgba(0, 0, 0, 0.05))'
      : 'none'
  }
}

export function getModalInputStyle(isDarkMode: boolean): CSSProperties {
  return {
    backgroundColor: isDarkMode ? 'var(--vx-chip, #232326)' : 'var(--vx-card, #ffffff)',
    boxShadow: isDarkMode
      ? '0 0 0 1px var(--vx-line, #29292d)'
      : '0 0 0 1px var(--vx-line, #ebebeb), 0 1px 2px rgba(0, 0, 0, 0.03)'
  }
}

export interface ModelModalShellProps {
  isOpen: boolean
  title: string
  subtitle?: string
  icon?: ReactNode
  logoProvider?: string
  logoAlt?: string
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
  logoProvider,
  logoAlt = '',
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

  const headerLogo = logoProvider ? (
    <ProviderLogo
      provider={logoProvider}
      variant="modal"
      alt={logoAlt}
      isDarkMode={isDarkMode}
    />
  ) : (
    icon
  )

  const modalNode = (
    <div
      className={`kestrel-modal-scope${isDarkMode ? ' is-dark' : ''} ai-modal-overlay`}
      role="dialog"
      aria-modal="true"
      aria-label={title}
      onClick={() => {
        if (!disableClose) onClose()
      }}
    >
      <div
        className="mgr-expand-panel"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mgr-expand-header">
          {headerLogo}
          <div className="mgr-expand-header-text">
            <h2 className="mgr-expand-title">{title}</h2>
            {subtitle && <p className="mgr-expand-desc">{subtitle}</p>}
          </div>

          <button
            type="button"
            aria-label="Close"
            disabled={disableClose}
            onClick={onClose}
            className="mgr-expand-close"
          >
            <CloseXIcon size={16} />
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

export function GroqKeyHelpLink(): JSX.Element {
  return (
    <button
      type="button"
      onClick={() => openExternalUrl(GROQ_CONSOLE_KEYS_URL)}
      title={GROQ_CONSOLE_KEYS_URL}
      className="mgr-expand-config-link inline-flex items-center gap-1.5"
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
  onUseSaved,
  onClearReuse
}: ReuseGroqKeyControlProps): JSX.Element | null {
  if (!canReuse) return null

  if (isReusing) {
    return (
      <div
        className="flex items-center justify-between gap-2 mt-2.5"
        style={{
          padding: '8px 12px',
          borderRadius: 10,
          background: 'var(--vx-ok-bg)',
          border: '1px solid color-mix(in srgb, var(--vx-ok) 25%, transparent)',
          color: 'var(--vx-ok)',
          fontSize: 'var(--vx-fs-meta)'
        }}
      >
        <span className="font-medium">Using saved Groq key</span>
        <button
          type="button"
          disabled={disabled}
          onClick={onClearReuse}
          className="mgr-expand-config-link"
          style={{ color: 'var(--vx-ink)' }}
        >
          Use different key
        </button>
      </div>
    )
  }

  return (
    <div className="flex items-center justify-between gap-2 mt-2.5">
      <button
        type="button"
        disabled={disabled}
        onClick={onUseSaved}
        className="vx-btn vx-btn--secondary vx-btn--small"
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
  busy = false
}: SpeechDisconnectConfirmProps): JSX.Element {
  return (
    <div className="disconnect-modal-panel">
      <p className="disconnect-modal-message">
        Disconnect <span className="font-semibold">{providerLabel}</span>? Its saved credentials will
        be removed.
      </p>

      {isActive && fallbackOptions.length > 0 && (
        <label className="block">
          <span className="disconnect-modal-section-label">
            Switch active transcription model to
          </span>
          <select
            value={selectedFallback}
            disabled={busy}
            onChange={(e) => onChangeFallback(e.target.value as SpeechModelId | '')}
            className="mgr-expand-config-input mgr-expand-config-select"
          >
            {fallbackOptions.map((option) => (
              <option key={option.id} value={option.id}>
                {option.label}
              </option>
            ))}
            <option value="">None (disable transcription)</option>
          </select>
        </label>
      )}

      <div className="flex items-center justify-end gap-2">
        <button
          type="button"
          disabled={busy}
          onClick={onCancel}
          className="vx-btn vx-btn--secondary vx-btn--small"
        >
          Cancel
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={onConfirm}
          className="vx-btn vx-btn--danger vx-btn--small"
        >
          {busy ? 'Disconnecting...' : 'Confirm Disconnect'}
        </button>
      </div>
    </div>
  )
}
