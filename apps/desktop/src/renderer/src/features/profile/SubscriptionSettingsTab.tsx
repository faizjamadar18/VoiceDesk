import { useState } from 'react'
import type { CSSProperties, JSX } from 'react'
import { Card } from './Card'
import { CheckIcon, ChevronRightIcon, ExternalLinkIcon } from './icons'
import { DashboardButton } from '../../components/ui/DashboardButton'

export function SubscriptionSettingsTab({
  isDarkMode = true
}: {
  isDarkMode?: boolean
}): JSX.Element {
  const [billingInterval, setBillingInterval] = useState<'monthly' | 'yearly'>('yearly')

  const freeFeatures = [
    '100 dictation / week',
    '25 agent / week',
    'AI Dictation',
    'Custom vocabulary'
  ]

  const proFeatures = [
    'Everything in Free',
    'Unlimited usage',
    'Prioritized customer support',
    'Priority feature access'
  ]

  const teamFeatures = [
    'Everything in Pro',
    'Shared keywords & knowledge',
    'Centralized billing',
    'Add seats anytime'
  ]

  // VoiceOS plan-pill (liquid glass)
  const planPillClass =
    'self-start inline-block px-2.5 py-1 text-xs font-semibold rounded-full tracking-tight mb-4 relative overflow-hidden'
  const planPillStyle: CSSProperties = {
    background: isDarkMode
      ? 'linear-gradient(-75deg, rgba(140, 150, 170, 0.12), rgba(255, 255, 255, 0.18), rgba(140, 150, 170, 0.12))'
      : 'linear-gradient(-75deg, rgba(230, 245, 255, 0.2), rgba(255, 255, 255, 0.5), rgba(230, 245, 255, 0.2))',
    backdropFilter: 'blur(6px)',
    WebkitBackdropFilter: 'blur(6px)',
    color: isDarkMode ? 'rgba(255, 255, 255, 0.9)' : 'rgba(50, 50, 50, 0.9)',
    letterSpacing: '0.01em',
    textShadow: isDarkMode
      ? '0 1px 2px rgba(0, 0, 0, 0.3)'
      : '0 1px 1px rgba(255, 255, 255, 0.5)',
    boxShadow: isDarkMode
      ? 'rgba(0, 0, 0, 0.5) 0px 1px 2px 0px inset, rgba(255, 255, 255, 0.25) 0px -1px 1px 0px inset, rgba(0, 0, 0, 0.2) 0px 2px 4px -1px, rgba(255, 255, 255, 0.12) 0px 1px 1px 1px inset'
      : 'rgba(0, 0, 0, 0.03) 0px 1px 2px 0px inset, rgba(255, 255, 255, 0.5) 0px -1px 1px 0px inset, rgba(30, 30, 30, 0.08) 0px 2px 3px -1px, rgba(210, 235, 255, 0.2) 0px 0px 1px 2px inset',
    border: isDarkMode
      ? '1px solid rgba(255, 255, 255, 0.12)'
      : '1px solid rgba(220, 240, 255, 0.5)'
  }

  // VoiceOS current-plan ring + badge
  const currentRingStyle: CSSProperties = {
    borderRadius: '18px',
    boxShadow: isDarkMode ? '0 0 0 2px rgba(255, 255, 255, 0.85)' : '0 0 0 2px rgba(17, 24, 39, 0.9)'
  }

  return (
    <div>
      {/* Interval Toggle */}
      <div className="flex items-center justify-center mb-6 relative">
        <div
          className="inline-flex rounded-full p-0.5 backdrop-blur-sm"
          style={{
            backgroundColor: isDarkMode ? 'var(--dark-preview-background)' : 'rgba(0, 0, 0, 0.04)',
            border: isDarkMode
              ? '1px solid var(--dark-border-subtle)'
              : '1px solid rgba(0, 0, 0, 0.06)'
          }}
        >
          <button
            type="button"
            onClick={() => setBillingInterval('monthly')}
            className="group relative transition-all duration-200"
            style={{
              padding: '6px 14px',
              borderRadius: '999px',
              backgroundColor:
                billingInterval === 'monthly'
                  ? isDarkMode
                    ? 'var(--dark-segment-selected)'
                    : '#ffffff'
                  : 'transparent',
              boxShadow:
                billingInterval === 'monthly'
                  ? isDarkMode
                    ? '0 1px 3px rgba(0, 0, 0, 0.3)'
                    : '0 1px 3px rgba(0, 0, 0, 0.1), 0 1px 2px rgba(0, 0, 0, 0.06)'
                  : 'none'
            }}
          >
            <span
              className={`text-xs font-medium transition-colors duration-200 ${
                billingInterval === 'monthly'
                  ? isDarkMode
                    ? 'text-gray-50'
                    : 'text-black'
                  : isDarkMode
                    ? 'text-gray-500 group-hover:text-gray-400'
                    : 'text-gray-400 group-hover:text-gray-600'
              }`}
            >
              Monthly
            </span>
          </button>
          <button
            type="button"
            onClick={() => setBillingInterval('yearly')}
            className="group relative transition-all duration-200"
            style={{
              padding: '6px 14px',
              borderRadius: '999px',
              backgroundColor:
                billingInterval === 'yearly'
                  ? isDarkMode
                    ? 'var(--dark-segment-selected)'
                    : '#ffffff'
                  : 'transparent',
              boxShadow:
                billingInterval === 'yearly'
                  ? isDarkMode
                    ? '0 1px 3px rgba(0, 0, 0, 0.3)'
                    : '0 1px 3px rgba(0, 0, 0, 0.1), 0 1px 2px rgba(0, 0, 0, 0.06)'
                  : 'none'
            }}
          >
            <span
              className={`flex items-center gap-1.5 text-xs font-medium transition-colors duration-200 ${
                billingInterval === 'yearly'
                  ? isDarkMode
                    ? 'text-gray-50'
                    : 'text-black'
                  : isDarkMode
                    ? 'text-gray-500 group-hover:text-gray-400'
                    : 'text-gray-400 group-hover:text-gray-600'
              }`}
            >
              Yearly
              <span
                className="px-1.5 py-1 rounded-full text-[9px] font-semibold leading-none"
                style={{
                  backgroundColor: isDarkMode
                    ? 'rgba(0, 122, 255, 0.15)'
                    : 'rgba(0, 122, 255, 0.12)',
                  color: '#007AFF',
                  textShadow: '0 0 6px rgba(0, 122, 255, 0.4)'
                }}
              >
                Save 20%
              </span>
            </span>
          </button>
        </div>
      </div>

      {/* 3 Pricing Cards Grid */}
      <div className="grid grid-cols-3 gap-3">
        {/* Card 1: Free */}
        <div className="relative">
          <Card isDarkMode={isDarkMode} className="p-4 flex flex-col h-full">
            <h3 className={`text-base font-bold mb-4 ${isDarkMode ? 'text-gray-100' : 'text-gray-900'}`}>
              Free
            </h3>
            <div className="mb-1">
              <span className={`text-2xl font-bold ${isDarkMode ? 'text-white' : 'text-gray-900'}`}>
                $0
              </span>
              <span className="text-xs ml-1 text-gray-500">/forever</span>
            </div>
            <p className={`text-xs mb-4 ${isDarkMode ? 'text-gray-500' : 'text-gray-400'}`}>
              no credit card required
            </p>

            <span className={planPillClass} style={planPillStyle}>
              Limited usage
            </span>

            <div className="space-y-2 mb-5 flex-1">
              {freeFeatures.map((feature, idx) => (
                <div key={idx} className="flex items-center gap-2">
                  <CheckIcon
                    size={12}
                    className={`flex-shrink-0 ${isDarkMode ? 'text-gray-400' : 'text-gray-500'}`}
                  />
                  <span className={`text-xs ${isDarkMode ? 'text-gray-300' : 'text-gray-700'}`}>
                    {feature}
                  </span>
                </div>
              ))}
            </div>

            <DashboardButton
              variant="ghost"
              size="md"
              isDarkMode={isDarkMode}
              className="w-full"
            >
              Downgrade
            </DashboardButton>
          </Card>
        </div>

        {/* Card 2: Pro (Current active plan) */}
        <div className="relative" style={currentRingStyle}>
          {/* Current plan badge */}
          <span
            className="absolute -top-3 left-1/2 -translate-x-1/2 z-10 px-3 py-1 text-[11px] font-semibold rounded-full whitespace-nowrap leading-none"
            style={{
              background: isDarkMode ? 'rgba(255, 255, 255, 0.92)' : 'rgba(17, 24, 39, 0.92)',
              color: isDarkMode ? '#111827' : '#ffffff',
              boxShadow: '0 2px 6px rgba(0, 0, 0, 0.18)'
            }}
          >
            Current plan
          </span>

          <Card isDarkMode={isDarkMode} className="p-4 flex flex-col h-full">
            <h3 className={`text-base font-bold mb-4 ${isDarkMode ? 'text-gray-100' : 'text-gray-900'}`}>
              Pro
            </h3>
            <div className="mb-1">
              <span className={`text-2xl font-bold ${isDarkMode ? 'text-white' : 'text-gray-900'}`}>
                {billingInterval === 'yearly' ? '$16' : '$20'}
              </span>
              <span className="text-xs ml-1 text-gray-500">/month</span>
            </div>
            <p className={`text-xs mb-4 ${isDarkMode ? 'text-gray-500' : 'text-gray-400'}`}>
              {billingInterval === 'yearly' ? 'billed annually' : 'billed monthly'}
            </p>

            <span className={planPillClass} style={planPillStyle}>
              Unlimited usage
            </span>

            <div className="space-y-2 mb-5 flex-1">
              {proFeatures.map((feature, idx) => (
                <div key={idx} className="flex items-center gap-2">
                  <CheckIcon
                    size={12}
                    className={`flex-shrink-0 ${isDarkMode ? 'text-gray-400' : 'text-gray-500'}`}
                  />
                  <span className={`text-xs ${isDarkMode ? 'text-gray-300' : 'text-gray-700'}`}>
                    {feature}
                  </span>
                </div>
              ))}
            </div>

            <DashboardButton
              variant="primary"
              size="md"
              isDarkMode={isDarkMode}
              disabled
              className="w-full"
            >
              Current ({billingInterval === 'yearly' ? 'Yearly' : 'Monthly'})
            </DashboardButton>
          </Card>
        </div>

        {/* Card 3: Team */}
        <div className="relative">
          <Card isDarkMode={isDarkMode} className="p-4 flex flex-col h-full">
            <h3 className={`text-base font-bold mb-4 ${isDarkMode ? 'text-gray-100' : 'text-gray-900'}`}>
              Team
            </h3>
            <div className="mb-1">
              <span className={`text-2xl font-bold ${isDarkMode ? 'text-white' : 'text-gray-900'}`}>
                {billingInterval === 'yearly' ? '$24' : '$30'}
              </span>
              <span className="text-xs ml-1 text-gray-500">/seat/month</span>
            </div>
            <p className={`text-xs mb-4 ${isDarkMode ? 'text-gray-500' : 'text-gray-400'}`}>
              2 seats minimum
            </p>

            <span className={planPillClass} style={planPillStyle}>
              Included in Team
            </span>

            <div className="space-y-2 mb-5 flex-1">
              {teamFeatures.map((feature, idx) => (
                <div key={idx} className="flex items-center gap-2">
                  <CheckIcon
                    size={12}
                    className={`flex-shrink-0 ${isDarkMode ? 'text-gray-400' : 'text-gray-500'}`}
                  />
                  <span className={`text-xs ${isDarkMode ? 'text-gray-300' : 'text-gray-700'}`}>
                    {feature}
                  </span>
                </div>
              ))}
            </div>

            <DashboardButton
              variant="primary"
              size="md"
              isDarkMode={isDarkMode}
              className="w-full"
            >
              Create Team
            </DashboardButton>
          </Card>
        </div>
      </div>

      {/* Billing & Invoices / Cancel Subscription */}
      <div className="mt-6 grid grid-cols-2 gap-3">
        <button
          type="button"
          className="group flex flex-col text-left rounded-xl px-4 py-3.5 transition-colors focus:outline-none"
          style={{
            backgroundColor: isDarkMode ? 'rgba(255, 255, 255, 0.06)' : '#ffffff',
            border: isDarkMode
              ? '1px solid rgba(255, 255, 255, 0.12)'
              : '1px solid rgba(0, 0, 0, 0.08)',
            boxShadow: isDarkMode
              ? '0 1px 3px rgba(0, 0, 0, 0.2)'
              : '0 1px 3px rgba(0, 0, 0, 0.05)'
          }}
          onMouseEnter={(e) => {
            e.currentTarget.style.backgroundColor = isDarkMode
              ? 'rgba(255, 255, 255, 0.09)'
              : '#fafafa'
          }}
          onMouseLeave={(e) => {
            e.currentTarget.style.backgroundColor = isDarkMode
              ? 'rgba(255, 255, 255, 0.06)'
              : '#ffffff'
          }}
        >
          <span className="flex items-center justify-between">
            <span
              className="flex items-center gap-2 text-sm font-medium"
              style={{ color: isDarkMode ? 'rgba(255, 255, 255, 0.9)' : 'rgba(0, 0, 0, 0.85)' }}
            >
              <ExternalLinkIcon size={16} className="opacity-60" />
              Billing &amp; Invoices
            </span>
            <ChevronRightIcon
              size={16}
              className="flex-shrink-0"
              style={{ color: isDarkMode ? 'rgba(255, 255, 255, 0.35)' : 'rgba(0, 0, 0, 0.3)' }}
            />
          </span>
          <span
            className="text-xs mt-1"
            style={{ color: isDarkMode ? 'rgba(255, 255, 255, 0.45)' : 'rgba(0, 0, 0, 0.45)' }}
          >
            View invoices and payment
          </span>
        </button>

        <button
          type="button"
          className="group flex flex-col text-left rounded-xl px-4 py-3.5 transition-colors focus:outline-none"
          style={{
            backgroundColor: isDarkMode ? 'rgba(255, 255, 255, 0.06)' : '#ffffff',
            border: isDarkMode
              ? '1px solid rgba(255, 255, 255, 0.12)'
              : '1px solid rgba(0, 0, 0, 0.08)',
            boxShadow: isDarkMode
              ? '0 1px 3px rgba(0, 0, 0, 0.2)'
              : '0 1px 3px rgba(0, 0, 0, 0.05)'
          }}
          onMouseEnter={(e) => {
            e.currentTarget.style.backgroundColor = isDarkMode
              ? 'rgba(255, 255, 255, 0.09)'
              : '#fafafa'
          }}
          onMouseLeave={(e) => {
            e.currentTarget.style.backgroundColor = isDarkMode
              ? 'rgba(255, 255, 255, 0.06)'
              : '#ffffff'
          }}
        >
          <span className="flex items-center justify-between">
            <span
              className="text-sm font-medium"
              style={{ color: isDarkMode ? 'rgba(255, 255, 255, 0.9)' : 'rgba(0, 0, 0, 0.85)' }}
            >
              Cancel Subscription
            </span>
            <ChevronRightIcon
              size={16}
              className="flex-shrink-0"
              style={{ color: isDarkMode ? 'rgba(255, 255, 255, 0.35)' : 'rgba(0, 0, 0, 0.3)' }}
            />
          </span>
          <span
            className="text-xs mt-1"
            style={{ color: isDarkMode ? 'rgba(255, 255, 255, 0.45)' : 'rgba(0, 0, 0, 0.45)' }}
          >
            End your plan and billing
          </span>
        </button>
      </div>
    </div>
  )
}
