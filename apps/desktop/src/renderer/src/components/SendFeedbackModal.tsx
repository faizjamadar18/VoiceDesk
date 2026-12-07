import { useEffect, useState } from 'react'
import type { JSX } from 'react'
import { useSystemTheme } from '../context/ThemeContext'
import { CloseIcon, ExternalLinkIcon, MailIcon } from '../features/profile/icons'

export interface SendFeedbackModalProps {
  isOpen: boolean
  onClose: () => void
}

/** Solo builder contact shown in the feedback dialog. */
export const BUILDER_CONTACT = {
  name: 'Faiz Jamadar',
  role: 'Builder, VoiceDesk',
  email: 'faizjamadar18@gmail.com',
  meetingUrl: 'https://cal.com/faiz-jamadar/15min'
} as const

function CalendarIcon({ className }: { className?: string }): JSX.Element {
  return (
    <svg
      className={className}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M8 2v4M16 2v4M3 10h18" />
      <rect width="18" height="18" x="3" y="4" rx="2" />
    </svg>
  )
}

function MessageIcon({ className }: { className?: string }): JSX.Element {
  return (
    <svg
      className={className}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
    </svg>
  )
}

export function SendFeedbackModal({ isOpen, onClose }: SendFeedbackModalProps): JSX.Element | null {
  const { isDarkMode } = useSystemTheme()
  const [isVisible, setIsVisible] = useState(false)

  useEffect(() => {
    if (!isOpen) {
      setIsVisible(false)
      return
    }

    const frame = requestAnimationFrame(() => setIsVisible(true))

    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        onClose()
      }
    }

    document.addEventListener('keydown', handleKeyDown)
    return () => {
      cancelAnimationFrame(frame)
      document.removeEventListener('keydown', handleKeyDown)
    }
  }, [isOpen, onClose])

  if (!isOpen) return null

  const badgeTone = isDarkMode ? 'liquid-glass-badge--dark' : 'liquid-glass-badge--light'

  const handleLinkClick = (url: string): void => {
    if (!url) return
    window.open(url, '_blank', 'noopener,noreferrer')
  }

  return (
    <div
      className="send-feedback-overlay fixed inset-0 z-[100] flex items-center justify-center"
      role="dialog"
      aria-modal="true"
      aria-label="Send feedback"
    >
      <div
        className="absolute inset-0 transition-all duration-300"
        style={{
          backgroundColor: isDarkMode
            ? `rgba(0, 0, 0, ${isVisible ? 0.8 : 0})`
            : `rgba(0, 0, 0, ${isVisible ? 0.4 : 0})`
        }}
        onClick={onClose}
      />

      <div
        className="relative z-[110] mx-4 flex min-h-0 w-full max-w-md flex-col overflow-hidden transition-all duration-300 ease-out"
        style={{
          backgroundColor: isDarkMode ? 'var(--dark-modal-background)' : 'var(--vowen-panel)',
          border: isDarkMode ? '1px solid var(--dark-modal-border)' : '1px solid rgba(0, 0, 0, 0.08)',
          borderRadius: '20px',
          boxShadow: isDarkMode
            ? 'var(--dark-modal-shadow)'
            : '0 25px 50px -12px rgba(0, 0, 0, 0.25), 0 0 0 1px rgba(255, 255, 255, 0.9)',
          transform: isVisible ? 'scale(1) translateY(0)' : 'scale(0.95) translateY(10px)',
          opacity: isVisible ? 1 : 0
        }}
      >
        <button
          type="button"
          onClick={onClose}
          className={`absolute top-4 right-4 z-10 p-2 rounded-xl transition-all duration-200 ${
            isDarkMode
              ? 'text-gray-500 hover:text-gray-300 hover:bg-white/5'
              : 'text-gray-400 hover:text-gray-600 hover:bg-black/5'
          }`}
          title="Close"
          aria-label="Close"
        >
          <CloseIcon size={20} />
        </button>

        <div
          className="absolute top-0 left-0 right-0 h-32 pointer-events-none"
          style={{
            background: isDarkMode
              ? 'radial-gradient(ellipse 80% 50% at 50% 0%, rgba(86, 128, 190, 0.07), transparent)'
              : 'radial-gradient(ellipse 80% 50% at 50% 0%, rgba(18, 111, 246, 0.08), transparent)'
          }}
        />

        <div className="relative p-6">
          <div className="flex items-center gap-3 mb-6">
            <div className={`liquid-glass-badge ${badgeTone}`}>
              <span className="liquid-glass-badge__icon">
                <MessageIcon className={`w-5 h-5 ${isDarkMode ? 'text-gray-300' : 'text-gray-600'}`} />
              </span>
            </div>
            <div className="flex-1">
              <h2
                className={`text-lg font-semibold tracking-tight ${
                  isDarkMode ? 'text-gray-100' : 'text-gray-900'
                }`}
              >
                Send feedback
              </h2>
              <p className={`text-xs mt-0.5 ${isDarkMode ? 'text-gray-500' : 'text-gray-500'}`}>
                Email or book a quick 15-minute meeting
              </p>
            </div>
          </div>

          <div
            className={`rounded-xl p-4 ${
              isDarkMode
                ? 'bg-[var(--dark-modal-elevated)] border border-[var(--dark-modal-control-border)]'
                : 'bg-white border border-gray-100'
            }`}
            style={{ boxShadow: isDarkMode ? 'none' : '0 1px 3px rgba(0,0,0,0.04)' }}
          >
            <div className="flex items-center justify-between">
              <div className="min-w-0">
                <h3
                  className={`text-sm font-semibold ${
                    isDarkMode ? 'text-gray-100' : 'text-gray-900'
                  }`}
                >
                  {BUILDER_CONTACT.name}
                </h3>
                <p className={`text-xs mt-0.5 ${isDarkMode ? 'text-gray-500' : 'text-gray-500'}`}>
                  {BUILDER_CONTACT.role}
                </p>
              </div>
            </div>

            <p
              className={`mt-3 flex items-center gap-1.5 text-xs font-medium ${
                isDarkMode ? 'text-gray-300' : 'text-gray-700'
              }`}
            >
              <MailIcon size={14} className="opacity-70" />
              {BUILDER_CONTACT.email}
            </p>

            <button
              type="button"
              onClick={() => handleLinkClick(BUILDER_CONTACT.meetingUrl)}
              className={`mt-4 flex h-10 w-full items-center justify-center gap-2 rounded-lg px-3 text-sm font-medium transition-all duration-200 ${
                isDarkMode
                  ? 'bg-white/10 text-gray-100 hover:bg-white/15'
                  : 'bg-gray-900 text-white hover:bg-gray-800'
              }`}
              aria-label="Book a 15-minute meeting"
            >
              <CalendarIcon className="w-3.5 h-3.5" />
              Book meeting
              <ExternalLinkIcon size={14} className="opacity-70" />
            </button>
          </div>

          <div
            className="mt-5 pt-4"
            style={{
              borderTop: isDarkMode
                ? '1px solid rgba(255, 255, 255, 0.06)'
                : '1px solid rgba(0, 0, 0, 0.04)'
            }}
          >
            <p className={`text-xs text-center ${isDarkMode ? 'text-gray-500' : 'text-gray-400'}`}>
              How can we improve? Let us know!
            </p>
          </div>
        </div>
      </div>
    </div>
  )
}
