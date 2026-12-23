import { useEffect, useRef, useState } from 'react'
import type { JSX } from 'react'
import { createPortal } from 'react-dom'
import { useSystemTheme } from '../context/ThemeContext'
import { CloseIcon, ExternalLinkIcon, MailIcon } from '../features/profile/icons'
import { DashboardButton } from './ui/DashboardButton'
import cloudsBlue from '../voiceos-notch/assets/cloudsBlue.png'

export interface SendFeedbackModalProps {
  isOpen: boolean
  onClose: () => void
}

/** Solo builder contact and support links shown in the Feedback & support dialog. */
export const BUILDER_CONTACT = {
  name: 'Faiz Jamadar',
  role: 'Builder, VoiceDesk',
  email: 'faizjamadar18@gmail.com',
  meetingUrl: 'https://cal.com/faiz-jamadar/15min',
  coffeeUrl: 'https://buymeacoffee.com/faizjamadar18',
  coffeeHandle: 'buymeacoffee.com/faizjamadar18'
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

function CoffeeIcon({ className }: { className?: string }): JSX.Element {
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
      <path d="M10 2v2M14 2v2M16 8a1 1 0 0 1 1 1v8a4 4 0 0 1-4 4H7a4 4 0 0 1-4-4V9a1 1 0 0 1 1-1h14a4 4 0 1 1 0 8h-1M6 2v2" />
    </svg>
  )
}

function CheckIcon({ className }: { className?: string }): JSX.Element {
  return (
    <svg
      className={className}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.4"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M20 6 9 17l-5-5" />
    </svg>
  )
}

export function SendFeedbackModal({ isOpen, onClose }: SendFeedbackModalProps): JSX.Element | null {
  const { isDarkMode } = useSystemTheme()
  const [isVisible, setIsVisible] = useState(false)
  const [emailCopied, setEmailCopied] = useState(false)
  const copyTimerRef = useRef<number | null>(null)

  useEffect(() => {
    if (!isOpen) {
      setIsVisible(false)
      setEmailCopied(false)
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current)
        copyTimerRef.current = null
      }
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
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current)
        copyTimerRef.current = null
      }
    }
  }, [isOpen, onClose])

  if (!isOpen) return null

  const handleLinkClick = (url: string): void => {
    if (!url) return
    window.open(url, '_blank', 'noopener,noreferrer')
  }

  const handleCopyEmail = async (): Promise<void> => {
    try {
      await navigator.clipboard.writeText(BUILDER_CONTACT.email)
      setEmailCopied(true)
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current)
      }
      copyTimerRef.current = window.setTimeout(() => {
        setEmailCopied(false)
        copyTimerRef.current = null
      }, 1800)
    } catch {
      // Clipboard may be unavailable in restricted environments.
    }
  }

  const cardStyle = {
    background: isDarkMode
      ? 'linear-gradient(180deg, rgba(255, 255, 255, 0.05) 0%, rgba(255, 255, 255, 0.02) 100%)'
      : 'linear-gradient(180deg, rgba(255, 255, 255, 0.98) 0%, rgba(255, 255, 255, 0.92) 100%)',
    border: isDarkMode ? '1px solid rgba(255, 255, 255, 0.08)' : '1px solid rgba(0, 0, 0, 0.06)',
    boxShadow: isDarkMode ? '0 10px 22px rgba(0, 0, 0, 0.2)' : '0 8px 18px rgba(30, 55, 100, 0.08)'
  }

  const avatarTileStyle = {
    border: isDarkMode ? '1px solid rgba(255, 255, 255, 0.18)' : '1px solid rgba(34, 45, 70, 0.12)',
    background: isDarkMode
      ? 'linear-gradient(180deg, rgba(255, 255, 255, 0.12) 0%, rgba(255, 255, 255, 0.05) 100%)'
      : 'linear-gradient(180deg, #ffffff 0%, #f1f4f9 100%)'
  }

  const modalElement = (
    <div
      className="send-feedback-overlay fixed inset-0 z-[300] flex items-center justify-center"
      role="dialog"
      aria-modal="true"
      aria-labelledby="feedback-support-title"
    >
      <div
        className="absolute inset-0 transition-all duration-200"
        style={{
          backgroundColor: isDarkMode
            ? `rgba(0, 0, 0, ${isVisible ? 0.75 : 0})`
            : `rgba(0, 0, 0, ${isVisible ? 0.5 : 0})`
        }}
        onClick={onClose}
      />

      <div
        className="relative z-[110] mx-4 p-0 gap-0 overflow-hidden transition-all duration-200 ease-out"
        style={{
          width: '660px',
          maxWidth: '90vw',
          backgroundColor: isDarkMode ? 'var(--dark-modal-background)' : '#f6f7fb',
          border: isDarkMode ? '1px solid var(--dark-modal-border)' : '1px solid rgba(0, 0, 0, 0.06)',
          borderRadius: '22px',
          boxShadow: isDarkMode
            ? 'var(--dark-modal-shadow)'
            : '0 25px 50px -12px rgba(0, 0, 0, 0.25), 0 0 0 1px rgba(255, 255, 255, 0.9)',
          transform: isVisible ? 'scale(1)' : 'scale(0.95)',
          opacity: isVisible ? 1 : 0
        }}
      >
        <section className="relative px-6 pt-6 pb-6">
          {/* VoiceOS cloud header image layer */}
          <div
            className="pointer-events-none absolute inset-x-0 top-0 h-36"
            aria-hidden="true"
            style={{
              backgroundImage: `url(${cloudsBlue})`,
              backgroundSize: 'cover',
              backgroundPosition: 'center top',
              opacity: isDarkMode ? 0.14 : 0.22,
              maskImage:
                'linear-gradient(to bottom, rgba(0,0,0,0.95) 0%, rgba(0,0,0,0.55) 42%, rgba(0,0,0,0) 100%)',
              WebkitMaskImage:
                'linear-gradient(to bottom, rgba(0,0,0,0.95) 0%, rgba(0,0,0,0.55) 42%, rgba(0,0,0,0) 100%)'
            }}
          />

          {/* VoiceOS top radial blue glow layer */}
          <div
            className="pointer-events-none absolute inset-x-0 top-0 h-28"
            aria-hidden="true"
            style={{
              background: isDarkMode
                ? 'radial-gradient(ellipse 75% 65% at 50% 0%, rgba(52, 113, 246, 0.24), transparent)'
                : 'radial-gradient(ellipse 75% 65% at 50% 0%, rgba(52, 113, 246, 0.12), transparent)'
            }}
          />

          <button
            type="button"
            onClick={onClose}
            className={`absolute top-4 right-4 z-10 rounded-sm opacity-70 transition-opacity hover:opacity-100 focus:outline-none ${
              isDarkMode ? 'text-gray-400 hover:text-gray-100' : 'text-gray-600 hover:text-gray-900'
            }`}
            title="Close"
            aria-label="Close"
          >
            <CloseIcon size={16} />
          </button>

          <div className="relative pr-8">
            <h2
              id="feedback-support-title"
              className={`text-[20px] font-semibold tracking-tight ${
                isDarkMode ? 'text-gray-100' : 'text-gray-900'
              }`}
            >
              Feedback &amp; support
            </h2>
            <p className={`mt-1 text-sm ${isDarkMode ? 'text-gray-400' : 'text-gray-500'}`}>
              Email, book a quick 15-minute meeting, or support VoiceDesk
            </p>
          </div>

          <div className="relative mt-5 grid grid-cols-1 sm:grid-cols-2 gap-3">
            {/* Left card: Book meeting */}
            <article className="flex flex-col rounded-2xl p-4" style={cardStyle}>
              <div className="flex items-center gap-3">
                <div
                  aria-hidden="true"
                  className={`flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl text-base font-semibold tracking-tight ${
                    isDarkMode ? 'text-gray-100' : 'text-gray-900'
                  }`}
                  style={avatarTileStyle}
                >
                  FJ
                </div>
                <div className="min-w-0">
                  <p
                    className={`text-sm font-semibold truncate ${
                      isDarkMode ? 'text-gray-100' : 'text-gray-900'
                    }`}
                  >
                    {BUILDER_CONTACT.name}
                  </p>
                  <p className="text-xs text-gray-500 truncate">{BUILDER_CONTACT.role}</p>
                </div>
              </div>

              <p
                className={`mt-3 text-xs leading-relaxed ${
                  isDarkMode ? 'text-gray-400' : 'text-gray-500'
                }`}
              >
                Share feedback, ideas, or report a bug
              </p>

              <button
                type="button"
                onClick={() => void handleCopyEmail()}
                className={`mt-2 flex items-center gap-1.5 text-left text-xs font-medium transition-opacity hover:opacity-100 ${
                  isDarkMode ? 'text-gray-300 opacity-90' : 'text-gray-700 opacity-90'
                }`}
                title="Click to copy email"
                aria-label={`Copy email address ${BUILDER_CONTACT.email}`}
              >
                <MailIcon size={14} className="shrink-0 opacity-70" />
                <span className="truncate">{BUILDER_CONTACT.email}</span>
                {emailCopied && (
                  <span
                    className={`ml-1 inline-flex shrink-0 items-center gap-0.5 text-[11px] font-medium ${
                      isDarkMode ? 'text-emerald-400' : 'text-emerald-600'
                    }`}
                  >
                    <CheckIcon className="h-3 w-3" />
                    Copied
                  </span>
                )}
              </button>

              <div className="mt-auto pt-4">
                <DashboardButton
                  type="button"
                  variant="secondary"
                  size="md"
                  isDarkMode={isDarkMode}
                  onClick={() => handleLinkClick(BUILDER_CONTACT.meetingUrl)}
                  className="h-10 w-full justify-center rounded-lg px-3 text-sm font-medium whitespace-nowrap"
                  aria-label="Book a 15-minute meeting"
                >
                  <CalendarIcon className="w-3.5 h-3.5" />
                  Book meeting
                  <ExternalLinkIcon size={14} className="opacity-70" />
                </DashboardButton>
              </div>
            </article>

            {/* Right card: Buy me a coffee */}
            <article className="flex flex-col rounded-2xl p-4" style={cardStyle}>
              <div className="flex items-center gap-3">
                <div
                  aria-hidden="true"
                  className={`flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl ${
                    isDarkMode ? 'text-gray-100' : 'text-gray-900'
                  }`}
                  style={avatarTileStyle}
                >
                  <CoffeeIcon className="w-6 h-6" />
                </div>
                <div className="min-w-0">
                  <p
                    className={`text-sm font-semibold truncate ${
                      isDarkMode ? 'text-gray-100' : 'text-gray-900'
                    }`}
                  >
                    Buy me a coffee
                  </p>
                  <p className="text-xs text-gray-500 truncate">Support VoiceDesk</p>
                </div>
              </div>

              <p
                className={`mt-3 text-xs leading-relaxed ${
                  isDarkMode ? 'text-gray-400' : 'text-gray-500'
                }`}
              >
                Enjoying VoiceDesk? Fuel future updates
              </p>

              <p
                className={`mt-2 flex items-center gap-1.5 text-xs font-medium ${
                  isDarkMode ? 'text-gray-300' : 'text-gray-700'
                }`}
              >
                <CoffeeIcon className="w-3.5 h-3.5 shrink-0 opacity-70" />
                <span className="truncate">{BUILDER_CONTACT.coffeeHandle}</span>
              </p>

              <div className="mt-auto pt-4">
                <DashboardButton
                  type="button"
                  variant="secondary"
                  size="md"
                  isDarkMode={isDarkMode}
                  onClick={() => handleLinkClick(BUILDER_CONTACT.coffeeUrl)}
                  className="h-10 w-full justify-center rounded-lg px-3 text-sm font-medium whitespace-nowrap"
                  aria-label="Buy me a coffee on buymeacoffee.com"
                >
                  <CoffeeIcon className="w-3.5 h-3.5" />
                  Buy me a coffee
                  <ExternalLinkIcon size={14} className="opacity-70" />
                </DashboardButton>
              </div>
            </article>
          </div>
        </section>
      </div>
    </div>
  )

  return typeof document !== 'undefined' && document.body
    ? createPortal(modalElement, document.body)
    : modalElement
}
