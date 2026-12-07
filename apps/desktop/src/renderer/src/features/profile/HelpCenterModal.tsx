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
                <HelpCircleIcon
                  className={`w-5 h-5 ${isDarkMode ? 'text-gray-300' : 'text-gray-600'}`}
                />
              </span>
            </div>
            <div className="flex-1">
              <h2
                className={`text-lg font-semibold tracking-tight ${
                  isDarkMode ? 'text-gray-100' : 'text-gray-900'
                }`}
              >
                Help Center
              </h2>
              <p className={`text-xs mt-0.5 ${isDarkMode ? 'text-gray-500' : 'text-gray-500'}`}>
                Get support and stay connected
              </p>
            </div>
          </div>

          <div className="space-y-3">
            {/* Email Support */}
            <button type="button" onClick={handleEmailClick} className="w-full group">
              <div
                className={`flex items-center justify-between p-4 rounded-xl transition-all duration-200 ${
                  emailCopied
                    ? isDarkMode
                      ? 'bg-emerald-500/10 border border-emerald-500/20'
                      : 'bg-emerald-50 border border-emerald-200'
                    : isDarkMode
                      ? 'bg-[var(--dark-modal-elevated)] hover:bg-[var(--vowen-chip)] border border-[var(--dark-modal-control-border)] hover:border-[var(--dark-modal-control-hover-border)]'
                      : 'bg-white hover:bg-gray-50/80 border border-gray-100 hover:border-gray-200'
                }`}
                style={{ boxShadow: isDarkMode ? 'none' : '0 1px 3px rgba(0,0,0,0.04)' }}
              >
                <div className="flex items-center gap-3">
                  <div
                    className={`liquid-glass-badge ${badgeTone}`}
                    style={{
                      width: '36px',
                      height: '36px',
                      ...(emailCopied && {
                        background: isDarkMode
                          ? 'linear-gradient(-75deg, rgba(16, 185, 129, 0.15), rgba(16, 185, 129, 0.25), rgba(16, 185, 129, 0.15))'
                          : 'linear-gradient(-75deg, rgba(16, 185, 129, 0.1), rgba(16, 185, 129, 0.2), rgba(16, 185, 129, 0.1))'
                      })
                    }}
                  >
                    <span className="liquid-glass-badge__icon">
                      {emailCopied ? (
                        <CheckMark className="w-4 h-4 text-emerald-500" />
                      ) : (
                        <svg
                          className="w-4 h-4"
                          viewBox="0 0 24 24"
                          fill="none"
                          stroke={isDarkMode ? '#60a5fa' : '#3b82f6'}
                          strokeWidth="2"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          aria-hidden="true"
                        >
                          <rect width="20" height="16" x="2" y="4" rx="2" />
                          <path d="m22 7-8.97 5.7a1.94 1.94 0 0 1-2.06 0L2 7" />
                        </svg>
                      )}
                    </span>
                  </div>
                  <div className="text-left">
                    <h3
                      className={`text-sm font-medium ${
                        emailCopied
                          ? 'text-emerald-600'
                          : isDarkMode
                            ? 'text-gray-100'
                            : 'text-gray-900'
                      }`}
                    >
                      {emailCopied ? 'Copied!' : 'Email Support'}
                    </h3>
                    <p
                      className={`text-xs mt-0.5 ${
                        emailCopied
                          ? isDarkMode
                            ? 'text-emerald-400/70'
                            : 'text-emerald-600/70'
                          : isDarkMode
                            ? 'text-gray-400'
                            : 'text-gray-500'
                      }`}
                    >
                      {emailCopied ? 'Email copied to clipboard' : HELP_LINKS.email}
                    </p>
                  </div>
                </div>
                {emailCopied ? (
                  <div
                    className="w-6 h-6 rounded-full flex items-center justify-center"
                    style={{ background: 'linear-gradient(135deg, #10b981 0%, #059669 100%)' }}
                  >
                    <CheckMark className="w-3.5 h-3.5 text-white" />
                  </div>
                ) : (
                  <svg
                    className={`w-4 h-4 transition-all duration-200 ${
                      isDarkMode
                        ? 'text-gray-600 group-hover:text-gray-400'
                        : 'text-gray-300 group-hover:text-gray-500'
                    }`}
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden="true"
                  >
                    <rect width="14" height="14" x="8" y="8" rx="2" ry="2" />
                    <path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2" />
                  </svg>
                )}
              </div>
            </button>

            {/* Connect on LinkedIn */}
            <button
              type="button"
              onClick={() => handleLinkClick(HELP_LINKS.linkedin)}
              className="w-full group"
            >
              <div
                className={`flex items-center justify-between p-4 rounded-xl transition-all duration-200 ${
                  isDarkMode
                    ? 'bg-[var(--dark-modal-elevated)] hover:bg-[var(--vowen-chip)] border border-[var(--dark-modal-control-border)] hover:border-[var(--dark-modal-control-hover-border)]'
                    : 'bg-white hover:bg-gray-50/80 border border-gray-100 hover:border-gray-200'
                }`}
                style={{ boxShadow: isDarkMode ? 'none' : '0 1px 3px rgba(0,0,0,0.04)' }}
              >
                <div className="flex items-center gap-3">
                  <div
                    className={`liquid-glass-badge ${badgeTone}`}
                    style={{ width: '36px', height: '36px' }}
                  >
                    <span className="liquid-glass-badge__icon">
                      <LinkedInBrandIcon
                        size={16}
                        className="w-4 h-4"
                        style={{ color: isDarkMode ? '#3897f0' : '#0A66C2' }}
                      />
                    </span>
                  </div>
                  <div className="text-left">
                    <h3 className={`text-sm font-medium ${isDarkMode ? 'text-gray-100' : 'text-gray-900'}`}>
                      Connect on LinkedIn
                    </h3>
                    <p className={`text-xs mt-0.5 ${isDarkMode ? 'text-gray-400' : 'text-gray-500'}`}>
                      Product updates and insights
                    </p>
                  </div>
                </div>
                <ExternalLinkIcon
                  className={`w-4 h-4 transition-all duration-200 ${
                    isDarkMode
                      ? 'text-gray-600 group-hover:text-gray-400'
                      : 'text-gray-300 group-hover:text-gray-500'
                  }`}
                />
              </div>
            </button>

            {/* Follow on X */}
            <button
              type="button"
              onClick={() => handleLinkClick(HELP_LINKS.twitter)}
              className="w-full group"
            >
              <div
                className={`flex items-center justify-between p-4 rounded-xl transition-all duration-200 ${
                  isDarkMode
                    ? 'bg-[var(--dark-modal-elevated)] hover:bg-[var(--vowen-chip)] border border-[var(--dark-modal-control-border)] hover:border-[var(--dark-modal-control-hover-border)]'
                    : 'bg-white hover:bg-gray-50/80 border border-gray-100 hover:border-gray-200'
                }`}
                style={{ boxShadow: isDarkMode ? 'none' : '0 1px 3px rgba(0,0,0,0.04)' }}
              >
                <div className="flex items-center gap-3">
                  <div
                    className={`liquid-glass-badge ${badgeTone}`}
                    style={{ width: '36px', height: '36px' }}
                  >
                    <span className="liquid-glass-badge__icon">
                      <svg className="w-4 h-4" viewBox="0 0 24 24" fill={isDarkMode ? '#ffffff' : '#000000'} aria-hidden="true">
                        <path d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z" />
                      </svg>
                    </span>
                  </div>
                  <div className="text-left">
                    <h3 className={`text-sm font-medium ${isDarkMode ? 'text-gray-100' : 'text-gray-900'}`}>
                      Follow on X
                    </h3>
                    <p className={`text-xs mt-0.5 ${isDarkMode ? 'text-gray-400' : 'text-gray-500'}`}>
                      Get the latest news from the founder
                    </p>
                  </div>
                </div>
                <ExternalLinkIcon
                  className={`w-4 h-4 transition-all duration-200 ${
                    isDarkMode
                      ? 'text-gray-600 group-hover:text-gray-400'
                      : 'text-gray-300 group-hover:text-gray-500'
                  }`}
                />
              </div>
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
              Response time is typically within 24 hours
            </p>
          </div>
        </div>
      </div>
    </div>
  )
}
