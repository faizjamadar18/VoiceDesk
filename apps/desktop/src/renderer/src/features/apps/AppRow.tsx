import type { JSX } from 'react'
import { AppleSwitch } from '../agent/AppleSwitch'
import type { AppItem } from './types'

export interface AppRowProps {
  app: AppItem
  onToggle: (id: string, connected: boolean) => void
  onSelect?: (app: AppItem) => void
  onSetup?: (app: AppItem) => void
  requiresSetup?: boolean
  disabled?: boolean
  showSeparator?: boolean
}

export function AppRow({
  app,
  onToggle,
  onSelect,
  onSetup,
  requiresSetup = false,
  disabled = false,
  showSeparator = true
}: AppRowProps): JSX.Element {
  const isSwitchDisabled = disabled || Boolean(app.soon)
  const isRowInteractive = !app.soon
  const showSetupButton = !app.soon && requiresSetup

  return (
    <div
      className={`app-row-item ${isRowInteractive ? 'cursor-pointer' : 'cursor-default'}`}
      onClick={() => {
        if (isRowInteractive) onSelect?.(app)
      }}
      role={isRowInteractive ? 'button' : undefined}
      tabIndex={isRowInteractive ? 0 : undefined}
      onKeyDown={(event) => {
        if (!isRowInteractive) return
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault()
          onSelect?.(app)
        }
      }}
    >
      <div className="app-row-left">
        <div className="app-icon-squircle" aria-hidden="true">
          <img src={app.iconUrl} alt="" className="app-icon-img" />
        </div>

        <div className="app-row-text">
          <div className="app-title-group">
            <h4 className="app-title">{app.name}</h4>
            {app.soon ? (
              <span className="app-soon-chip">SOON</span>
            ) : (
              app.beta && <span className="app-beta-chip">BETA</span>
            )}
          </div>
          <p className="app-description" title={app.description}>
            {app.description}
          </p>
        </div>
      </div>

      <div
        className={app.soon ? 'app-row-switch-wrap app-row-switch-wrap--soon' : undefined}
        title={app.soon ? 'Coming soon' : undefined}
        onClick={(event) => event.stopPropagation()}
      >
        {showSetupButton ? (
          <button
            type="button"
            onClick={() => onSetup?.(app)}
            aria-label={`Set up ${app.name}`}
            className="mgr-list-card-badge-setup"
          >
            Setup
          </button>
        ) : (
          <AppleSwitch
            checked={app.soon ? false : app.connected}
            disabled={isSwitchDisabled}
            label={app.name}
            variant="green"
            onToggle={() => {
              if (isSwitchDisabled) return
              onToggle(app.id, !app.connected)
            }}
          />
        )}
      </div>

      {showSeparator && <span className="app-row-separator" aria-hidden="true" />}
    </div>
  )
}
