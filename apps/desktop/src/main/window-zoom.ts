export const ZOOM_STEP_LEVEL = 0.5
export const DEFAULT_ZOOM_LEVEL = 0
export const MIN_ZOOM_LEVEL = -3
export const MAX_ZOOM_LEVEL = 3

export const WINDOW_PARTITIONS = {
  notch: 'persist:notch',
  overlay: 'persist:overlay',
  sidebar: 'persist:sidebar',
  spotlight: 'persist:spotlight',
  pill: 'persist:pill',
  notification: 'persist:notification'
} as const

export type ZoomAction = 'in' | 'out' | 'reset'

export interface ZoomKeyInput {
  type: string
  key: string
  code: string
  control: boolean
  meta: boolean
  alt: boolean
  shift: boolean
}

export interface ZoomEventLike {
  preventDefault(): void
}

export interface ZoomWebContentsLike {
  isDestroyed(): boolean
  getZoomLevel(): number
  setZoomLevel(level: number): void
  setVisualZoomLevelLimits(minimumLevel: number, maximumLevel: number): Promise<void>
  on(
    event: 'before-input-event',
    listener: (event: ZoomEventLike, input: ZoomKeyInput) => void
  ): unknown
  on(event: 'did-finish-load', listener: () => void): unknown
  on(
    event: 'zoom-changed',
    listener: (event: ZoomEventLike, zoomDirection: 'in' | 'out') => void
  ): unknown
}

export interface MediaPermissionSessionLike {
  setPermissionRequestHandler(
    handler:
      | ((
          webContents: unknown,
          permission: string,
          callback: (permissionGranted: boolean) => void
        ) => void)
      | null
  ): void
  setPermissionCheckHandler(
    handler: ((webContents: unknown, permission: string) => boolean) | null
  ): void
}

export interface WindowZoomOptions {
  platform?: NodeJS.Platform
}

function roundToStep(level: number): number {
  const rounded = Math.round(level / ZOOM_STEP_LEVEL) * ZOOM_STEP_LEVEL
  return rounded === 0 ? 0 : rounded
}

export function resolveZoomShortcut(
  input: ZoomKeyInput,
  platform: NodeJS.Platform = process.platform
): ZoomAction | null {
  if (input.type !== 'keyDown') return null
  const hasPrimaryModifier = platform === 'darwin' ? input.meta : input.control
  if (!hasPrimaryModifier || input.alt) return null

  if (
    input.code === 'Minus' ||
    input.code === 'NumpadSubtract' ||
    input.key === '-' ||
    input.key === '_'
  ) {
    return 'out'
  }
  if (
    input.code === 'Equal' ||
    input.code === 'NumpadAdd' ||
    input.key === '+' ||
    input.key === '='
  ) {
    return 'in'
  }
  if (!input.shift && (input.code === 'Digit0' || input.code === 'Numpad0' || input.key === '0')) {
    return 'reset'
  }
  return null
}

export function computeNextZoomLevel(currentLevel: number, action: ZoomAction): number {
  if (action === 'reset') return DEFAULT_ZOOM_LEVEL
  const base = Number.isFinite(currentLevel) ? currentLevel : DEFAULT_ZOOM_LEVEL
  if (action === 'in') {
    return Math.min(MAX_ZOOM_LEVEL, roundToStep(base + ZOOM_STEP_LEVEL))
  }
  return Math.max(MIN_ZOOM_LEVEL, roundToStep(base - ZOOM_STEP_LEVEL))
}

export function attachWindowZoomShortcuts(
  webContents: ZoomWebContentsLike,
  options: WindowZoomOptions = {}
): void {
  const platform = options.platform ?? process.platform
  webContents.on('before-input-event', (event, input) => {
    const action = resolveZoomShortcut(input, platform)
    if (!action) return
    event.preventDefault()
    if (webContents.isDestroyed()) return
    const next = computeNextZoomLevel(webContents.getZoomLevel(), action)
    webContents.setZoomLevel(next)
  })
}

export function attachLockedZoom(
  webContents: ZoomWebContentsLike,
  options: WindowZoomOptions = {}
): void {
  const platform = options.platform ?? process.platform
  const lockZoom = (): void => {
    if (webContents.isDestroyed()) return
    void webContents.setVisualZoomLevelLimits(1, 1)
    webContents.setZoomLevel(DEFAULT_ZOOM_LEVEL)
  }

  lockZoom()
  webContents.on('did-finish-load', lockZoom)
  webContents.on('zoom-changed', lockZoom)
  webContents.on('before-input-event', (event, input) => {
    if (!resolveZoomShortcut(input, platform)) return
    event.preventDefault()
    lockZoom()
  })
}

export function configureMediaPermissions(targetSession: MediaPermissionSessionLike): void {
  targetSession.setPermissionRequestHandler((_webContents, permission, callback) => {
    callback(permission === 'media')
  })
  targetSession.setPermissionCheckHandler((_webContents, permission) => {
    return permission === 'media'
  })
}
