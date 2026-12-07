import type { JSX } from 'react'

/**
 * Vowen-style window controls: minimize and close only.
 * Behavior stays on our existing window IPC handlers.
 */
export function WindowControls(): JSX.Element {
  return (
    <div className="window-controls-group">
      <button
        type="button"
        className="toolbar-btn"
        onClick={() => window.kestrel?.minimizeWindow()}
        aria-label="Minimize window"
        title="Minimize window"
      >
        <svg
          viewBox="0 0 16 16"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.75"
          strokeLinecap="round"
          aria-hidden="true"
        >
          <line x1="3" y1="8" x2="13" y2="8" />
        </svg>
      </button>
      <button
        type="button"
        className="toolbar-btn toolbar-btn--close"
        onClick={() => window.kestrel?.closeWindow()}
        aria-label="Close window"
        title="Close window"
      >
        <svg
          viewBox="0 0 16 16"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.75"
          strokeLinecap="round"
          aria-hidden="true"
        >
          <path d="M4 4l8 8M12 4l-8 8" />
        </svg>
      </button>
    </div>
  )
}
