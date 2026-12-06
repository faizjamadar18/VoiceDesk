import { useEffect, useState } from 'react'
import type { JSX } from 'react'
import { useSystemTheme } from '../../context/ThemeContext'
import { CloseIcon, ExternalLinkIcon, HelpCircleIcon, LinkedInBrandIcon } from './icons'

export interface HelpCenterModalProps {
  isOpen: boolean
  onClose: () => void
}

const HELP_LINKS = {
  email: 'faizjamadar18@gmail.com',
  linkedin: 'https://www.linkedin.com/in/faizjamadar/',
  twitter: 'https://x.com/faizjamadar18'
}

function CheckMark({ className }: { className?: string }): JSX.Element {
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
      <path d="M20 6 9 17l-5-5" />
    </svg>
  )
}

export function HelpCenterModal({ isOpen, onClose }: HelpCenterModalProps): JSX.Element | null {
  const { isDarkMode } = useSystemTheme()
  const [emailCopied, setEmailCopied] = useState(false)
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

  const handleEmailClick = async (): Promise<void> => {
    try {
      await navigator.clipboard.writeText(HELP_LINKS.email)
      setEmailCopied(true)
      setTimeout(() => setEmailCopied(false), 2000)
    } catch (err) {
      console.error('Failed to copy email:', err)
    }
  }

  return (
    <div
      className="fixed inset-0 z-[100] flex items-center justify-center"
      role="dialog"
      aria-modal="true"
      aria-label="Help Center"
    >
      {/* Dimmed Backdrop (no blur, matching VoiceOS) */}
      <div
        className="absolute inset-0 transition-all duration-300"
        style={{
          backgroundColor: isDarkMode
            ? `rgba(0, 0, 0, ${isVisible ? 0.8 : 0})`
            : `rgba(0, 0, 0, ${isVisible ? 0.4 : 0})`
        }}
        onClick={onClose}
      />

      {/* Modal Panel */}
      <div
        className={`help-center-modal relative z-[110] mx-4 flex min-h-0 w-full max-w-md flex-col overflow-hidden transition-all duration-300 ease-out ${themeClass}`}
        style={{
          backgroundColor: isDarkMode ? 'var(--dark-modal-background)' : '#f3f3f3',
          border: isDarkMode
            ? '1px solid var(--dark-modal-border)'
            : '1px solid rgba(0, 0, 0, 0.08)',
          borderRadius: '20px',
          boxShadow: isDarkMode
            ? 'var(--dark-modal-shadow)'
            : '0 25px 50px -12px rgba(0, 0, 0, 0.25), 0 0 0 1px rgba(255, 255, 255, 0.9)',
          transform: isVisible ? 'scale(1) translateY(0)' : 'scale(0.95) translateY(10px)',
          opacity: isVisible ? 1 : 0
        }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Close button */}
        <button
          type="button"
          className={`help-center-close ${themeClass}`}
          onClick={onClose}
          title="Close"
          aria-label="Close"
        >
          <CloseIcon size={20} />
        </button>

        {/* Ambient top glow */}
        <div
          className="help-center-top-glow"
          style={{
            background: isDarkMode
              ? 'radial-gradient(ellipse 80% 50% at 50% 0%, rgba(86, 128, 190, 0.07), transparent)'
              : 'radial-gradient(ellipse 80% 50% at 50% 0%, rgba(18, 111, 246, 0.08), transparent)'
          }}
        />

        <div className="help-center-content">
          {/* Header */}
          <div className="help-center-header">
            <div className={`liquid-glass-badge ${badgeToneClass}`}>
              <span className="liquid-glass-badge__icon">
                <HelpCircleIcon
                  size={20}
                  style={{ color: isDarkMode ? '#d1d5db' : '#4b5563' }}
                />
              </span>
            </div>
            <div className="help-center-title-group">
              <h2 className={`help-center-title ${themeClass}`}>Help Center</h2>
              <p className="help-center-subtitle">Get help and share feedback</p>
            </div>
          </div>

          {/* Action List */}
          <div className="help-center-list">
            {/* 1. Connect on LinkedIn */}
            <button
              type="button"
              className="help-center-row-trigger group"
              onClick={() => handleOpenExternal(LINKEDIN_URL)}
            >
              <div className={`help-center-row ${themeClass}`}>
                <div className="help-center-row-left">
                  <div
                    className={`liquid-glass-badge ${badgeToneClass}`}
                    style={{ width: '36px', height: '36px' }}
                  >
                    <span className="liquid-glass-badge__icon">
                      <LinkedInBrandIcon
                        size={16}
                        style={{ color: isDarkMode ? '#3897f0' : '#0a66c2' }}
                      />
                    </span>
                  </div>
                  <div className="help-center-row-copy">
                    <h3 className={`help-center-row-title ${themeClass}`}>Connect on LinkedIn</h3>
                    <p className={`help-center-row-desc ${themeClass}`}>
                      Product updates and insights
                    </p>
                  </div>
                </div>
                <ExternalLinkIcon
                  size={16}
                  className={`help-center-row-trailing ${themeClass}`}
                />
              </div>
            </button>

            {/* 2. Follow on X */}
            <button
              type="button"
              className="help-center-row-trigger group"
              onClick={() => handleOpenExternal(TWITTER_URL)}
            >
              <div className={`help-center-row ${themeClass}`}>
                <div className="help-center-row-left">
                  <div
                    className={`liquid-glass-badge ${badgeToneClass}`}
                    style={{ width: '36px', height: '36px' }}
                  >
                    <span className="liquid-glass-badge__icon">
                      <XTwitterIcon
                        size={16}
                        style={{ color: isDarkMode ? '#ffffff' : '#000000' }}
                      />
                    </span>
                  </div>
                  <div className="help-center-row-copy">
                    <h3 className={`help-center-row-title ${themeClass}`}>Follow on X</h3>
                    <p className={`help-center-row-desc ${themeClass}`}>
                      Short updates and announcements
                    </p>
                  </div>
                </div>
                <ExternalLinkIcon
                  size={16}
                  className={`help-center-row-trailing ${themeClass}`}
                />
              </div>
            </button>

            {/* 3. Email Support */}
            <button
              type="button"
              className="help-center-row-trigger group"
              onClick={() => handleOpenExternal(SUPPORT_MAILTO)}
            >
              <div className={`help-center-row ${themeClass}`}>
                <div className="help-center-row-left">
                  <div
                    className={`liquid-glass-badge ${badgeToneClass}`}
                    style={{ width: '36px', height: '36px' }}
                  >
                    <span className="liquid-glass-badge__icon">
                      <MailIcon
                        size={16}
                        style={{ color: isDarkMode ? '#60a5fa' : '#3b82f6' }}
                      />
                    </span>
                  </div>
                  <div className="help-center-row-copy">
                    <h3 className={`help-center-row-title ${themeClass}`}>Email Support</h3>
                    <p className={`help-center-row-desc ${themeClass}`}>{SUPPORT_EMAIL}</p>
                  </div>
                </div>
                <ExternalLinkIcon
                  size={16}
                  className={`help-center-row-trailing ${themeClass}`}
                />
              </div>
            </button>
          </div>

          {/* Footer response time */}
          <div
            className="help-center-footer"
            style={{
              borderTop: isDarkMode
                ? '1px solid rgba(255, 255, 255, 0.06)'
                : '1px solid rgba(0, 0, 0, 0.04)'
            }}
          >
            <p className={`help-center-footer-text ${themeClass}`}>
              Responses are typically within 24 hours
            </p>
          </div>
        </div>
      </div>
    </div>
  )
}
