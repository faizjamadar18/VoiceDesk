import type { JSX } from 'react'
import type { IntegrationsStatus } from '../../../../shared/types'

export interface ComposioKeyCardProps {
  status: IntegrationsStatus | null
  onOpenSetup: () => void
}

/**
 * Calm setup callout displayed at the top of the App Store when the user has
 * not configured a working Composio Project API key yet. Never shows raw error
 * dumps or ak_/ck_ developer jargon on initial load.
 */
export function ComposioKeyCard({
  status,
  onOpenSetup
}: ComposioKeyCardProps): JSX.Element | null {
  if (status?.hasKey && !status?.error) {
    return null
  }

  return (
    <div className="composio-setup-banner">
      <div className="composio-setup-banner-text">
        <h3 className="composio-setup-banner-title">Connect apps with Composio</h3>
        <p className="composio-setup-banner-desc">
          Add your free Composio Project API key to connect Notion, Slack, Gmail, Calendar, and
          Drive.
        </p>
      </div>

      <button
        type="button"
        onClick={onOpenSetup}
        className="vx-btn vx-btn--primary vx-btn--small composio-setup-banner-btn"
      >
        Connect Composio
      </button>
    </div>
  )
}

export default ComposioKeyCard
