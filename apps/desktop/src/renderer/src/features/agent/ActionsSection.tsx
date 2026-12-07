import type { JSX } from 'react'
import { ZapIcon } from '../../components/dashboard-icons'
import { useSystemTheme } from '../../context/ThemeContext'
import { AppleSwitch } from './AppleSwitch'
import {
  AlertTriangleIcon,
  AppLaunchIcon,
  ClockIcon,
  MusicIcon,
  PointerTrailIcon,
  PromptDocumentIcon,
  TextSelectionIcon
} from './icons'
import {
  SCREEN_PERMISSION_NEEDED_MESSAGE,
  ScreenPermissionNotice
} from './ScreenPermissionNotice'
import type { AgentActionGlyph, AgentActionId, AgentActionItem } from './types'

export interface ActionsSectionProps {
  actions: AgentActionItem[]
  onToggleAction: (actionId: AgentActionId, enabled: boolean) => void
  onSelectAction?: (actionId: AgentActionId) => void
  screenPermissionNeeded?: boolean
  error?: string | null
  onOpenScreenRecordingSettings?: () => void
}

function renderActionGlyph(glyph: AgentActionGlyph): JSX.Element {
  switch (glyph) {
    case 'pointerTrail':
      return <PointerTrailIcon width={18} height={18} className="agent-action-glyph" />
    case 'promptDocument':
      return <PromptDocumentIcon width={18} height={18} className="agent-action-glyph" />
    case 'textSelection':
      return <TextSelectionIcon width={18} height={18} className="agent-action-glyph" />
    case 'clock':
      return <ClockIcon width={18} height={18} className="agent-action-glyph" />
    case 'music':
      return <MusicIcon width={18} height={18} className="agent-action-glyph" />
    case 'appLaunch':
      return <AppLaunchIcon width={18} height={18} className="agent-action-glyph" />
  }
}

export function ActionsSection({
  actions,
  onToggleAction,
  onSelectAction,
  screenPermissionNeeded = false,
  error = null,
  onOpenScreenRecordingSettings
}: ActionsSectionProps): JSX.Element {
  const { isDarkMode } = useSystemTheme()

  return (
    <section className="agent-card agent-actions-card" aria-labelledby="actions-heading">
      <div className="agent-card-header">
        <div className="agent-section-info">
          <ZapIcon className="agent-section-icon" />
          <div>
            <h2 id="actions-heading" className="agent-section-title">
              Actions
            </h2>
            <p className="agent-section-desc">
              Common system actions Agent Mode can perform.
            </p>
          </div>
        </div>
      </div>

      <div className="agent-actions-grid md:grid md:grid-cols-2 md:gap-x-12 @[600px]:grid-cols-2 @[600px]:gap-x-12">
        {actions.map((action) => {
          const showPermissionBadge =
            action.id === 'insertText' && action.enabled && screenPermissionNeeded

          return (
            <div
              key={action.id}
              className="agent-action-item cursor-pointer focus:outline-none focus-visible:ring-1 focus-visible:ring-white/20"
              role="button"
              tabIndex={0}
              onClick={() => onSelectAction?.(action.id)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault()
                  onSelectAction?.(action.id)
                }
              }}
            >
              <div className="agent-action-left">
                <div className="agent-action-tile" aria-hidden="true">
                  {renderActionGlyph(action.glyph)}
                </div>

                <div className="agent-action-text">
                  <div className="flex min-w-0 items-center gap-1.5">
                    <h3 className="agent-action-title">{action.title}</h3>
                    {showPermissionBadge && (
                      <span
                        className="inline-flex shrink-0 items-center"
                        title={SCREEN_PERMISSION_NEEDED_MESSAGE}
                        aria-label={SCREEN_PERMISSION_NEEDED_MESSAGE}
                      >
                        <AlertTriangleIcon size={14} style={{ color: '#ff9f0a' }} />
                      </span>
                    )}
                  </div>
                  <p className="agent-action-desc">{action.description}</p>
                </div>
              </div>

              <div
                className="shrink-0"
                onClick={(e) => e.stopPropagation()}
                onKeyDown={(e) => e.stopPropagation()}
              >
                <AppleSwitch
                  checked={action.enabled}
                  disabled={!action.available}
                  label={action.title}
                  variant="green"
                  onToggle={() => onToggleAction(action.id, !action.enabled)}
                />
              </div>
            </div>
          )
        })}
      </div>

      {screenPermissionNeeded && (
        <ScreenPermissionNotice
          isDarkMode={isDarkMode}
          layout="section"
          onOpenSystemSettings={onOpenScreenRecordingSettings}
        />
      )}

      {error && (
        <p
          role="alert"
          className={`mt-3 text-[11px] ${isDarkMode ? 'text-red-300' : 'text-red-600'}`}
        >
          {error}
        </p>
      )}
    </section>
  )
}
