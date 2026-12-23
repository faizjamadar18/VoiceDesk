export interface UpdateState {
  phase:
    | 'idle'
    | 'checking'
    | 'current'
    | 'available'
    | 'downloading'
    | 'ready'
    | 'check-error'
    | 'download-error'
    | 'unavailable'
  percent?: number
}

export interface AppUpdates {
  getState(): Promise<UpdateState>
  onState(cb: (state: UpdateState) => void): () => void
  check(): Promise<void>
  download(): Promise<void>
  install(): Promise<void>
}
