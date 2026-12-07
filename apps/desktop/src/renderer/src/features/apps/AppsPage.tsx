import { useEffect, useRef, useState } from 'react'
import type { JSX } from 'react'
import { BlocksIcon } from '../../components/dashboard-icons'
import { useToast } from '../../components/Toast'
import { useSystemTheme } from '../../context/ThemeContext'
import {
  findIntegrationAction,
  integrationActionPermissionKey,
  normalizeIntegrationActionPermissions
} from '../../../../shared/integration-actions'
import type { IntegrationId, IntegrationsStatus, KestrelApi } from '../../../../shared/types'
import { AppDetailModal } from './AppDetailModal'
import { AppRow } from './AppRow'
import { ComposioKeyCard } from './ComposioKeyCard'
import { ComposioSetupModal } from './ComposioSetupModal'
import { INITIAL_APPS } from './dummy-data'
import type { AppItem, AppsPageProps } from './types'

/** The catalog ids Kestrel can actually drive through Composio. */
const INTEGRATION_IDS: readonly IntegrationId[] = [
  'googlecalendar',
  'gmail',
  'googlesuper',
  'notion',
  'slack'
]

const NO_KEY_MESSAGE = 'Connect your Composio API key first, then connect an app.'
const CONNECT_FAILED_MESSAGE = 'Could not start the connection. Please try again.'
const DISCONNECT_FAILED_MESSAGE = 'Could not disconnect the app. Please try again.'
const PERMISSION_UPDATE_FAILED_MESSAGE = 'Could not update action permission. Please try again.'

/** Display order for the Coming Soon section. */
const COMING_SOON_ORDER: readonly string[] = [
  'claude-code',
  'codex',
  'spotify',
  'twitter',
  'linear',
  'jira',
  'outlook',
  'manus'
]

function isIntegrationId(id: string): id is IntegrationId {
  return (INTEGRATION_IDS as readonly string[]).includes(id)
}

/**
 * Overlays live Composio status onto the catalog. Integration rows take their
 * connected value from the main process; every other app keeps the value it
 * was given, so the list reflects reality on every status change.
 */
export function resolveApps(apps: AppItem[], status: IntegrationsStatus | null): AppItem[] {
  return apps.map((app) => {
    if (!isIntegrationId(app.id)) {
      return app
    }
    const provider = status?.providers.find((entry) => entry.id === app.id)
    return { ...app, connected: provider?.connected ?? false }
  })
}

export interface IntegrationToggleOutcome {
  /** Whether the integration action succeeded or initiated cleanly. */
  ok: boolean
  /** Toast variant matching the toggle outcome. */
  toastType: 'info' | 'success' | 'warning' | 'error'
  /** The notification message to display to the user. */
  message: string
  /** True when the caller should ask the main process to refresh the status. */
  refresh: boolean
}

/**
 * Decides what a toggle on an integration row should do. Kept pure and
 * injectable so the no-key guard and the main-process calls can be tested
 * without a running main process.
 */
export async function runIntegrationToggle(
  id: IntegrationId,
  connected: boolean,
  status: IntegrationsStatus | null,
  kestrel:
    | Pick<
        KestrelApi,
        'connectIntegration' | 'disconnectIntegration' | 'refreshIntegrations'
      >
    | undefined
): Promise<IntegrationToggleOutcome> {
  if (!connected) {
    if (!kestrel?.disconnectIntegration) {
      return {
        ok: false,
        toastType: 'error',
        message: DISCONNECT_FAILED_MESSAGE,
        refresh: false
      }
    }
    try {
      const result = await kestrel.disconnectIntegration(id)
      return {
        ok: result.ok,
        toastType: result.ok ? 'success' : 'error',
        message: result.message || DISCONNECT_FAILED_MESSAGE,
        refresh: result.ok
      }
    } catch (err) {
      return {
        ok: false,
        toastType: 'error',
        message: err instanceof Error ? err.message : String(err),
        refresh: false
      }
    }
  }
  if (status?.hasKey !== true) {
    return {
      ok: false,
      toastType: 'warning',
      message: NO_KEY_MESSAGE,
      refresh: false
    }
  }
  try {
    const result = await kestrel?.connectIntegration(id)
    if (!result || !result.ok) {
      return {
        ok: false,
        toastType: 'error',
        message: result?.message ?? CONNECT_FAILED_MESSAGE,
        refresh: false
      }
    }
    return {
      ok: true,
      toastType: 'info',
      message: result.message,
      refresh: true
    }
  } catch (err) {
    return {
      ok: false,
      toastType: 'error',
      message: err instanceof Error ? err.message : String(err),
      refresh: false
    }
  }
}

export function AppsPage({
  initialApps,
  onToggleApp
}: AppsPageProps): JSX.Element {
  const { isDarkMode } = useSystemTheme()
  const { showToast } = useToast()
  const [status, setStatus] = useState<IntegrationsStatus | null>(null)
  const [statusLoaded, setStatusLoaded] = useState(false)
  const [appOverrides, setAppOverrides] = useState<Record<string, boolean>>({})
  const [actionPermissions, setActionPermissions] = useState<Record<string, boolean>>({})
  const actionPermissionsRef = useRef<Record<string, boolean>>({})
  const permissionSyncSeqRef = useRef(0)
  const pendingKeySeqRef = useRef<Record<string, number>>({})
  const [selectedApp, setSelectedApp] = useState<AppItem | null>(null)
  const [setupOpen, setSetupOpen] = useState(false)
  const [pendingApp, setPendingApp] = useState<AppItem | null>(null)

  useEffect(() => {
    let cancelled = false

    const load = async (): Promise<void> => {
      try {
        const initial = await window.kestrel?.getIntegrationsStatus?.()
        if (!cancelled && initial) {
          setStatus(initial)
        }
      } catch {
        // No key configured, or the main process is still being wired. The key
        // card covers the "no key" case; the list stays available either way.
      } finally {
        if (!cancelled) {
          setStatusLoaded(true)
        }
      }
    }
    void load()

    const loadPermissions = async (): Promise<void> => {
      const startSeq = permissionSyncSeqRef.current
      try {
        const initialPermissions = await window.kestrel?.getIntegrationActionPermissions?.()
        if (!cancelled && initialPermissions && permissionSyncSeqRef.current === startSeq) {
          const normalized = normalizeIntegrationActionPermissions(initialPermissions)
          actionPermissionsRef.current = normalized
          setActionPermissions(normalized)
        }
      } catch {
        // Fall back to default confirmation rules when main process is unavailable.
      }
    }
    void loadPermissions()

    let unsubscribe: (() => void) | undefined
    try {
      unsubscribe = window.kestrel?.onIntegrationsChanged?.((next) => {
        setStatus(next)
        setStatusLoaded(true)
      })
    } catch {
      // A missing listener is fine while the main process is incomplete.
    }

    let unsubscribeSettings: (() => void) | undefined
    try {
      unsubscribeSettings = window.kestrel?.onSettingsChanged?.((next) => {
        if (next.integrationActionPermissions === undefined) {
          return
        }
        permissionSyncSeqRef.current += 1
        pendingKeySeqRef.current = {}
        const normalized = normalizeIntegrationActionPermissions(next.integrationActionPermissions)
        actionPermissionsRef.current = normalized
        setActionPermissions(normalized)
      })
    } catch {
      // A missing listener is fine while the main process is incomplete.
    }

    return () => {
      cancelled = true
      unsubscribe?.()
      unsubscribeSettings?.()
    }
  }, [])

  const apps = resolveApps(initialApps ?? INITIAL_APPS, status).map((app) =>
    app.id in appOverrides ? { ...app, connected: appOverrides[app.id] } : app
  )

  const isComposioReady = Boolean(status?.hasKey && !status?.error)

  const openComposioSetup = (targetApp: AppItem | null = null): void => {
    setPendingApp(targetApp)
    setSetupOpen(true)
  }

  const handleToggle = (
    id: string,
    connected: boolean,
    statusOverride?: IntegrationsStatus | null
  ): void => {
    const app = apps.find((entry) => entry.id === id)
    if (app?.soon) {
      return
    }
    if (!isIntegrationId(id)) {
      // Non-integration apps keep their existing local behaviour.
      setAppOverrides((prev) => ({ ...prev, [id]: connected }))
      setSelectedApp((prev) => (prev && prev.id === id ? { ...prev, connected } : prev))
      onToggleApp?.(id, connected)
      return
    }

    const effectiveStatus = statusOverride ?? status
    const effectiveReady = Boolean(effectiveStatus?.hasKey && !effectiveStatus?.error)
    if (connected && !effectiveReady) {
      setSelectedApp(null)
      openComposioSetup(app ?? null)
      return
    }

    void (async () => {
      const outcome = await runIntegrationToggle(id, connected, effectiveStatus, window.kestrel)
      const duration = outcome.toastType === 'success' ? 3000 : 4000
      showToast(outcome.message, outcome.toastType, duration)
      if (outcome.refresh) {
        try {
          await window.kestrel?.refreshIntegrations?.()
        } catch {
          // Best-effort: the push channel delivers the real status anyway.
        }
      }
    })()
  }

  const handleSetupSaved = (next: IntegrationsStatus, targetApp: AppItem | null): void => {
    setStatus(next)
    setStatusLoaded(true)
    if (!next.hasKey || next.error) {
      return
    }
    setSetupOpen(false)
    setPendingApp(null)
    if (targetApp) {
      handleToggle(targetApp.id, true, next)
      return
    }
    showToast('Composio connected', 'success', 2000)
  }

  const handleSetupDisconnected = (next: IntegrationsStatus): void => {
    setStatus(next)
    setStatusLoaded(true)
    setSetupOpen(false)
    setPendingApp(null)
    showToast('Composio disconnected', 'success', 2000)
  }

  const handleToggleActionPermission = (
    appId: string,
    actionId: string,
    asksFirst: boolean
  ): void => {
    if (!isIntegrationId(appId)) {
      return
    }
    const action = findIntegrationAction(appId, actionId)
    if (!action || !action.confirmable || action.pinned) {
      return
    }

    const key = integrationActionPermissionKey(appId, actionId)
    const previous = actionPermissionsRef.current
    const hadPrevious = Object.prototype.hasOwnProperty.call(previous, key)
    const previousValue = previous[key]

    const seq = ++permissionSyncSeqRef.current
    pendingKeySeqRef.current[key] = seq
    const optimistic = normalizeIntegrationActionPermissions({
      ...previous,
      [key]: asksFirst
    })
    actionPermissionsRef.current = optimistic
    setActionPermissions(optimistic)

    const persist = window.kestrel?.setIntegrationActionPermission
    if (!persist) {
      return
    }

    void (async () => {
      try {
        const canonical = await persist(appId, actionId, asksFirst)
        if (canonical && permissionSyncSeqRef.current === seq) {
          const normalized = normalizeIntegrationActionPermissions(canonical)
          actionPermissionsRef.current = normalized
          setActionPermissions(normalized)
        }
      } catch (err) {
        if (pendingKeySeqRef.current[key] === seq) {
          const reverted = { ...actionPermissionsRef.current }
          if (hadPrevious) {
            reverted[key] = previousValue
          } else {
            delete reverted[key]
          }
          const normalized = normalizeIntegrationActionPermissions(reverted)
          actionPermissionsRef.current = normalized
          setActionPermissions(normalized)
        }
        const message =
          err instanceof Error && err.message ? err.message : PERMISSION_UPDATE_FAILED_MESSAGE
        showToast(message, 'error', 4000)
      }
    })()
  }

  const availableApps = apps.filter((app) => !app.soon)
  const comingSoonApps = apps
    .filter((app) => app.soon)
    .sort((a, b) => {
      const aIndex = COMING_SOON_ORDER.indexOf(a.id)
      const bIndex = COMING_SOON_ORDER.indexOf(b.id)
      return (aIndex === -1 ? COMING_SOON_ORDER.length : aIndex) -
        (bIndex === -1 ? COMING_SOON_ORDER.length : bIndex)
    })

  const liveSelectedApp = selectedApp
    ? (apps.find((entry) => entry.id === selectedApp.id) ?? selectedApp)
    : null

  const showRowSeparator = (index: number, count: number): boolean =>
    index < count - (count % 2 === 0 ? 2 : 1)

  return (
    <div
      className={`apps-page kestrel-models-scope${isDarkMode ? ' is-dark' : ''} @container w-full min-w-0`}
    >
      <h1 className="apps-title">Apps</h1>

      <div className="apps-card">
        <div className="apps-card-header">
          <div className="apps-header-left">
            <BlocksIcon className="apps-section-icon" />
            <div className="apps-header-text">
              <h2 className="apps-header-title">App Store</h2>
              <p className="apps-header-desc">
                Connect apps to use with Agent Mode
              </p>
            </div>
          </div>

          {isComposioReady && (
            <button
              type="button"
              onClick={() => openComposioSetup(null)}
              className="vx-btn vx-btn--secondary vx-btn--small composio-manage-btn"
            >
              Manage
            </button>
          )}
        </div>

        {statusLoaded && (
          <ComposioKeyCard status={status} onOpenSetup={() => openComposioSetup(null)} />
        )}

        <div className="apps-sections-container">
          {availableApps.length > 0 && (
            <section className="apps-section" aria-labelledby="available-heading">
              <h3 id="available-heading" className="apps-section-title">
                Available
              </h3>
              <div className="apps-grid md:grid md:grid-cols-2 md:gap-x-12 @[600px]:grid-cols-2 @[600px]:gap-x-12">
                {availableApps.map((app, index) => (
                  <AppRow
                    key={app.id}
                    app={app}
                    requiresSetup={statusLoaded && !isComposioReady && isIntegrationId(app.id)}
                    onSetup={(target) => openComposioSetup(target)}
                    onToggle={handleToggle}
                    onSelect={(selected) => setSelectedApp(selected)}
                    showSeparator={showRowSeparator(index, availableApps.length)}
                  />
                ))}
              </div>
            </section>
          )}

          {comingSoonApps.length > 0 && (
            <section className="apps-section" aria-labelledby="private-beta-heading">
              <h3 id="private-beta-heading" className="apps-section-title">
                Private Beta
              </h3>
              <div className="apps-grid md:grid md:grid-cols-2 md:gap-x-12 @[600px]:grid-cols-2 @[600px]:gap-x-12">
                {comingSoonApps.map((app, index) => (
                  <AppRow
                    key={app.id}
                    app={app}
                    onToggle={handleToggle}
                    onSelect={(selected) => setSelectedApp(selected)}
                    showSeparator={showRowSeparator(index, comingSoonApps.length)}
                  />
                ))}
              </div>
            </section>
          )}
        </div>
      </div>

      {liveSelectedApp && (
        <AppDetailModal
          app={liveSelectedApp}
          actionPermissions={actionPermissions}
          requiresSetup={statusLoaded && !isComposioReady && isIntegrationId(liveSelectedApp.id)}
          onClose={() => setSelectedApp(null)}
          onToggleConnect={(id, connected) => handleToggle(id, connected)}
          onToggleActionPermission={handleToggleActionPermission}
        />
      )}

      <ComposioSetupModal
        isOpen={setupOpen}
        status={status}
        pendingApp={pendingApp}
        isDarkMode={isDarkMode}
        onClose={() => {
          setSetupOpen(false)
          setPendingApp(null)
        }}
        onSaved={handleSetupSaved}
        onDisconnected={handleSetupDisconnected}
      />
    </div>
  )
}

export default AppsPage
