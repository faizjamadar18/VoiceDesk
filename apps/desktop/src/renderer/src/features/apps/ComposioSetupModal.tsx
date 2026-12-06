import { useEffect, useState, type JSX } from 'react'
import type { IntegrationsStatus } from '../../../../shared/types'
import { BlocksIcon, ExternalLinkIcon } from '../../components/dashboard-icons'
import { ModelModalShell, openExternalUrl } from '../models/ModelShared'
import { CloseXIcon } from '../models/ProviderLogos'
import type { AppItem } from './types'

const COMPOSIO_DASHBOARD_URL = 'https://dashboard.composio.dev'

export interface ComposioSetupModalProps {
  isOpen: boolean
  status: IntegrationsStatus | null
  pendingApp: AppItem | null
  isDarkMode: boolean
  onClose: () => void
  onSaved: (next: IntegrationsStatus, pendingApp: AppItem | null) => void
  onDisconnected: (next: IntegrationsStatus) => void
}

export function ComposioSetupModal({
  isOpen,
  status,
  pendingApp,
  isDarkMode,
  onClose,
  onSaved,
  onDisconnected
}: ComposioSetupModalProps): JSX.Element | null {
  const [key, setKey] = useState('')
  const [saving, setSaving] = useState(false)
  const [disconnecting, setDisconnecting] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const isConnected = Boolean(status?.hasKey && !status?.error)
  const busy = saving || disconnecting

  useEffect(() => {
    if (!isOpen) return
    setKey('')
    setError(null)
    setSaving(false)
    setDisconnecting(false)
  }, [isOpen, pendingApp?.id])

  const handleOpenDashboard = (): void => {
    const open = window.kestrel?.openOAuthUrl
    if (open) {
      void open(COMPOSIO_DASHBOARD_URL)
      return
    }
    openExternalUrl(COMPOSIO_DASHBOARD_URL)
  }

  const handleSave = async (): Promise<void> => {
    const trimmed = key.trim()
    if (!trimmed) {
      setError('Paste your Composio Project API key first.')
      return
    }
    if (!window.kestrel?.setIntegrationsKey) {
      setError('Integration settings are unavailable in this window.')
      return
    }

    setSaving(true)
    setError(null)
    try {
      const next = await window.kestrel.setIntegrationsKey(trimmed)
      if (next.error) {
        setError(next.error)
      }
      onSaved(next, pendingApp)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setSaving(false)
    }
  }

  const handleDisconnect = async (): Promise<void> => {
    if (!window.kestrel?.clearIntegrationsKey) {
      setError('Integration settings are unavailable in this window.')
      return
    }

    setDisconnecting(true)
    setError(null)
    try {
      const next = await window.kestrel.clearIntegrationsKey()
      if (next.error) {
        setError(next.error)
        return
      }
      onDisconnected(next)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setDisconnecting(false)
    }
  }

  const title = pendingApp
    ? `Connect ${pendingApp.name}`
    : isConnected
      ? 'Manage Composio'
      : 'Connect Composio'

  const subtitle = pendingApp
    ? `Add your free Composio Project API key once to unlock ${pendingApp.name} and your workspace apps.`
    : isConnected
      ? 'Replace your saved Composio Project API key or disconnect your account.'
      : 'Bring your own free Composio API key to link Notion, Slack, Gmail, Calendar, and Drive.'

  const icon = pendingApp?.iconUrl ? (
    <img
      src={pendingApp.iconUrl}
      alt={pendingApp.name}
      width={34}
      height={34}
      className="composio-modal-app-icon"
    />
  ) : (
    <div className="composio-modal-icon-badge" aria-hidden="true">
      <BlocksIcon size={18} />
    </div>
  )

  const submitLabel = saving
    ? 'Saving...'
    : pendingApp
      ? `Save & Connect ${pendingApp.name}`
      : isConnected
        ? 'Save new key'
        : 'Save key'

  return (
    <ModelModalShell
      isOpen={isOpen}
      title={title}
      subtitle={subtitle}
      icon={icon}
      onClose={onClose}
      isDarkMode={isDarkMode}
      disableClose={busy}
    >
      <form
        onSubmit={(event) => {
          event.preventDefault()
          void handleSave()
        }}
        className="mgr-expand-config-inner"
      >
        <div className="mgr-expand-config-field">
          <label htmlFor="composio-key-input" className="mgr-expand-config-label">
            Project API key
          </label>
          <input
            id="composio-key-input"
            type="password"
            autoComplete="off"
            spellCheck={false}
            disabled={busy}
            value={key}
            onChange={(event) => {
              setKey(event.target.value)
              if (error) setError(null)
            }}
            placeholder={
              isConnected
                ? 'Enter a new API key to replace the current one'
                : 'Paste your Composio API key'
            }
            className="mgr-expand-config-input masked-key-input"
          />

          <p className="mgr-expand-config-hint">
            In Composio Dashboard, open{' '}
            <strong>Settings &rarr; Project Settings &rarr; API Keys</strong> and copy your Project
            API key.{' '}
            <button
              type="button"
              onClick={handleOpenDashboard}
              className="mgr-expand-config-link inline-flex items-center gap-1"
            >
              <span>Open Composio Dashboard</span>
              <ExternalLinkIcon size={11} />
            </button>
          </p>

          {isConnected && !key.trim() && (
            <p className="mgr-expand-config-hint">
              Your Composio key is active. Leave blank and cancel to keep it, or disconnect below.
            </p>
          )}

          {error && (
            <div role="alert" className="ai-error-container">
              <span className="test-result error">{error}</span>
              <button
                type="button"
                onClick={() => setError(null)}
                title="Dismiss error"
                aria-label="Dismiss error"
                className="ai-error-dismiss-btn"
              >
                <CloseXIcon size={14} />
              </button>
            </div>
          )}

          <div className="mgr-expand-config-actions">
            <button
              type="button"
              disabled={busy}
              onClick={onClose}
              className="vx-btn vx-btn--secondary vx-btn--small"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleSave()}
              className="vx-btn vx-btn--primary vx-btn--small"
            >
              {submitLabel}
            </button>
            {isConnected && (
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleDisconnect()}
                className="vx-btn vx-btn--danger vx-btn--small"
                style={{ marginLeft: 'auto' }}
              >
                {disconnecting ? 'Disconnecting...' : 'Disconnect'}
              </button>
            )}
          </div>
        </div>
      </form>
    </ModelModalShell>
  )
}

export default ComposioSetupModal
