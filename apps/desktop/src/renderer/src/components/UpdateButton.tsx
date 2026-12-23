import { useEffect, useRef, useState } from 'react'
import type { UpdateState } from '../../../shared/update'
import { DownloadIcon } from './dashboard-icons'

interface UpdateButtonProps {
  placement: 'sidebar' | 'settings' | 'troubleshoot'
  isDarkMode?: boolean
}

const light = {
  fill: '#1a1a1a',
  fillHover: '#000000',
  text: '#ffffff',
  border: '1px solid rgba(0, 0, 0, 0.2)',
  shadow: '0 1px 2px rgba(0, 0, 0, 0.18), inset 0 1px 0 rgba(255, 255, 255, 0.12)',
  shadowHover: '0 2px 6px rgba(0, 0, 0, 0.24), inset 0 1px 0 rgba(255, 255, 255, 0.16)'
}

const dark = {
  fill: '#ffffff',
  fillHover: '#f9f9f9',
  text: '#1a1a1a',
  border: '1px solid rgba(255, 255, 255, 0.15)',
  shadow: '0 1px 2px rgba(0, 0, 0, 0.08), inset 0 1px 0 rgba(255, 255, 255, 0.8)',
  shadowHover: '0 2px 4px rgba(0, 0, 0, 0.1), inset 0 1px 0 rgba(255, 255, 255, 0.9)'
}

const feedback: Partial<Record<UpdateState['phase'], string>> = {
  'download-error': 'Download failed. Click Update to retry.',
  'check-error': "Couldn't check for updates. Please try again.",
  unavailable: 'Updates are unavailable here. Open the installed VoiceDesk app and try again.',
  current: "You're up to date."
}

export function UpdateButtonView({
  placement,
  state,
  isDarkMode,
  onAction
}: UpdateButtonProps & { state: UpdateState; onAction: () => void }) {
  const [hovered, setHovered] = useState(false)
  const { phase } = state
  const downloading = phase === 'downloading'
  const busy = downloading || phase === 'checking'
  const available = downloading || phase === 'ready' || phase === 'available' || phase === 'download-error'
  if (!available && placement !== 'settings') return null

  const percent = downloading && state.percent != null && Number.isFinite(state.percent)
    ? Math.min(100, Math.max(0, Math.floor(state.percent)))
    : undefined
  let label = 'Update'
  if (!available) label = busy ? 'Checking…' : 'Check updates'
  if (phase === 'ready') label = 'Restart and install'
  if (downloading) {
    label = percent === 100 ? 'Preparing…' : percent == null ? 'Downloading...' : `Downloading ${percent}%`
  }

  const colors = isDarkMode ? dark : light
  const hover = hovered && !busy
  const settingsFill = isDarkMode ? '#f3f6fa' : '#1a1a1a'
  const styles = {
    sidebar: {
      className: 'w-full px-4 py-2.5 font-semibold',
      style: {
        background: hover ? colors.fillHover : colors.fill,
        color: colors.text,
        border: colors.border,
        boxShadow: hover ? colors.shadowHover : colors.shadow,
        letterSpacing: '0.02em',
        borderRadius: '100px'
      }
    },
    settings: {
      className: 'shrink-0 rounded-lg px-3 py-1.5 font-semibold border',
      style: {
        background: settingsFill,
        color: isDarkMode ? '#0c1118' : '#ffffff',
        borderColor: settingsFill
      }
    },
    troubleshoot: {
      className: 'shrink-0 rounded-lg border border-blue-600 bg-[#126ff6] px-3 py-1.5 font-medium text-white enabled:hover:bg-blue-600',
      style: undefined
    }
  }[placement]
  const action = (
    <>
      <button
        type="button"
        disabled={busy}
        aria-busy={busy}
        aria-label={label}
        title={phase === 'download-error' ? feedback[phase] : undefined}
        className={`relative isolate cursor-pointer overflow-hidden text-xs transition-colors duration-200 motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-400 focus-visible:ring-offset-2 disabled:cursor-wait ${styles.className}`}
        style={styles.style}
        onMouseEnter={() => setHovered(true)}
        onMouseLeave={() => setHovered(false)}
        onClick={onAction}
      >
        {downloading && (
          <span
            aria-hidden="true"
            data-update-progress-fill="true"
            className="pointer-events-none absolute inset-y-0 left-0 transition-[width] duration-200 ease-out motion-reduce:transition-none"
            style={{ width: `${percent ?? 0}%`, background: 'currentColor', opacity: 0.18 }}
          />
        )}
        <span className="relative z-10">{label}</span>
      </button>
      {downloading && (
        <span
          className="sr-only"
          role="progressbar"
          aria-label="Downloading..."
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={percent}
          aria-valuetext={label}
        />
      )}
      <span className="sr-only" role="status" aria-live="polite" aria-atomic="true">
        {feedback[phase] ?? (downloading && percent !== 100 ? 'Downloading...' : label)}
      </span>
    </>
  )
  if (placement === 'sidebar') return <div className="px-3 pb-3">{action}</div>
  if (placement === 'troubleshoot') {
    return (
      <div
        className="flex items-center justify-between gap-4 rounded-xl border border-blue-100 bg-white p-4 transition-all duration-200"
        style={{ boxShadow: '0 1px 3px rgba(0,0,0,0.04)' }}
      >
        <div className="flex items-center gap-3">
          <div className="liquid-glass-badge liquid-glass-badge--light flex h-9 w-9 shrink-0 items-center justify-center text-blue-600">
            <DownloadIcon size={18} />
          </div>
          <div className="min-w-0 text-left">
            <h4 className="text-sm font-medium text-gray-900">Update available</h4>
            <p className="mt-0.5 text-xs leading-5 text-gray-500">Install the latest version to get recent fixes.</p>
          </div>
        </div>
        {action}
      </div>
    )
  }
  return (
    <div className={`mt-4 border-t pt-4 ${isDarkMode ? 'border-white/[0.06]' : 'border-black/[0.06]'}`}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className={`min-w-0 flex-1 basis-48 text-xs leading-5 ${isDarkMode ? 'text-gray-400' : 'text-gray-500'}`}>
          Check for a new version. Downloads start only when you click Update.
        </p>
        {action}
      </div>
      {feedback[phase] && (
        <p className={`mt-2 text-xs leading-5 ${phase === 'current' ? 'text-gray-500' : 'text-red-500'}`}>
          {feedback[phase]}
        </p>
      )}
    </div>
  )
}

export function UpdateButton(props: UpdateButtonProps) {
  const [state, setState] = useState<UpdateState>({ phase: 'idle' })
  const locked = useRef(false)
  const api = typeof window === 'undefined' ? undefined : window.kestrel?.appUpdates

  useEffect(() => {
    if (!api) return
    let ignoreSnapshot = false
    const unsubscribe = api.onState((next) => {
      ignoreSnapshot = true
      setState(next)
    })
    void api.getState().then(
      (next) => { if (!ignoreSnapshot) setState(next) },
      () => { if (!ignoreSnapshot) setState({ phase: 'unavailable' }) }
    )
    return () => {
      ignoreSnapshot = true
      unsubscribe()
    }
  }, [api])

  async function handleAction() {
    if (locked.current) return
    if (!api) {
      setState({ phase: 'unavailable' })
      return
    }
    const download = state.phase === 'available' || state.phase === 'download-error'
    const install = state.phase === 'ready'
    locked.current = true
    try {
      if (install) {
        const prompt = props.placement === 'troubleshoot'
          ? 'Install the update now? VoiceDesk will restart automatically.'
          : 'Are you sure you want to install the update? The app will restart.'
        if (window.confirm(prompt)) await api.install()
      } else if (download) {
        setState({ phase: 'downloading' })
        await api.download()
      } else {
        setState({ phase: 'checking' })
        await api.check()
        setState(await api.getState())
      }
    } catch {
      setState({ phase: download ? 'download-error' : install ? 'ready' : 'check-error' })
    } finally {
      locked.current = false
    }
  }

  return <UpdateButtonView {...props} state={state} onAction={() => void handleAction()} />
}
