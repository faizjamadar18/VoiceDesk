import type { ToolOutcome } from '../types'

export type ConnectionFailure = 'configuration' | 'not_connected' | 'transient'

export function connectionFailureMessage(kind: ConnectionFailure, label: string): string {
  switch (kind) {
    case 'configuration':
      return 'Your integrations are unavailable. Please check your connector configuration.'
    case 'not_connected':
      return `Your ${label} account connection failed. Reconnect ${label} in Settings.`
    case 'transient':
      return `I couldn't reach ${label}. Please try again later.`
  }
}

export function connectionFailureOutcome(
  kind: ConnectionFailure,
  label: string,
  action: string
): ToolOutcome {
  return {
    status: 'error',
    action,
    message: connectionFailureMessage(kind, label),
    data: { connectionFailure: kind }
  }
}

export function isConnectionFailure(outcome: ToolOutcome): boolean {
  const kind = outcome.data?.connectionFailure
  return kind === 'configuration' || kind === 'not_connected' || kind === 'transient'
}
