import { useCallback, useEffect, useState } from 'react'
import type { JSX } from 'react'
import voiceDeskMark from '../../../../../../../docs/assets/brand/v-black.svg'

const LOOP_DURATION_MS = 8400

type CursorStage =
  | 'hidden'
  | 'enter'
  | 'toRow'
  | 'dragging'
  | 'release'
  | 'toSwitch'
  | 'pressing'
  | 'exit'

interface SidebarPlaceholderItem {
  label: string
  color: string
  glyph: 'bell' | 'speaker' | 'moon' | 'clock' | 'gear' | 'contrast' | 'access' | 'dock' | 'display' | 'wallpaper' | 'keyboard'
}

const SIDEBAR_ITEMS_ABOVE: SidebarPlaceholderItem[] = [
  { label: 'Notifications', color: '#eb5545', glyph: 'bell' },
  { label: 'Sound', color: '#ea4c6c', glyph: 'speaker' },
  { label: 'Focus', color: '#6b5ce7', glyph: 'moon' },
  { label: 'Screen Time', color: '#5856d6', glyph: 'clock' },
  { label: 'General', color: '#8e8e93', glyph: 'gear' },
  { label: 'Appearance', color: '#3a3a3c', glyph: 'contrast' },
  { label: 'Accessibility', color: '#2b7de9', glyph: 'access' }
]

const SIDEBAR_ITEMS_BELOW: SidebarPlaceholderItem[] = [
  { label: 'Desktop & Dock', color: '#3a3a3c', glyph: 'dock' },
  { label: 'Displays', color: '#2b7de9', glyph: 'display' },
  { label: 'Wallpaper', color: '#2eb5cc', glyph: 'wallpaper' },
  { label: 'Keyboard', color: '#8e8e93', glyph: 'keyboard' }
]

function SidebarGlyph({ glyph }: { glyph: SidebarPlaceholderItem['glyph'] }): JSX.Element {
  switch (glyph) {
    case 'bell':
      return <path d="M8 3.5a2.5 2.5 0 0 1 2.5 2.5v2l1 1.5H4.5l1-1.5V6A2.5 2.5 0 0 1 8 3.5ZM7 11a1 1 0 0 0 2 0" />
    case 'speaker':
      return <path d="M4.5 6.8h2L9 4.5v7l-2.5-2.3h-2V6.8ZM10.8 6.2a2.5 2.5 0 0 1 0 3.6" />
    case 'moon':
      return <path d="M10.8 9.6A3.7 3.7 0 0 1 6.4 5.2a3.7 3.7 0 1 0 4.4 4.4Z" />
    case 'clock':
      return <path d="M8 4a4 4 0 1 0 0 8 4 4 0 0 0 0-8Zm0 2v2l1.4 1" />
    case 'gear':
      return <path d="M8 6.3a1.7 1.7 0 1 0 0 3.4 1.7 1.7 0 0 0 0-3.4ZM8 3.7v1m0 6.6v1M3.7 8h1m6.6 0h1M5 5l.7.7m4.6 4.6.7.7M11 5l-.7.7M5.7 10.3 5 11" />
    case 'contrast':
      return <path d="M8 4a4 4 0 1 0 0 8 4 4 0 0 0 0-8Zm0 0v8" />
    case 'access':
      return <path d="M8 4.4a.8.8 0 1 0 0 1.6.8.8 0 0 0 0-1.6ZM4.8 7h6.4M8 7v2.4l-1.5 2.2M8 9.4l1.5 2.2" />
    case 'dock':
      return <path d="M3.8 5.2h8.4v5.6H3.8V5.2Zm1.4 4h5.6" />
    case 'display':
      return <path d="M3.8 4.8h8.4v4.8H3.8V4.8ZM6.2 11.2h3.6" />
    case 'wallpaper':
      return <path d="M8 4.2a1.7 1.7 0 1 1 0 3.4 1.7 1.7 0 0 1 0-3.4Zm0 4.2a1.7 1.7 0 1 1 0 3.4 1.7 1.7 0 0 1 0-3.4ZM4.2 8a1.7 1.7 0 1 1 3.4 0 1.7 1.7 0 0 1-3.4 0Zm4.2 0a1.7 1.7 0 1 1 3.4 0 1.7 1.7 0 0 1-3.4 0Z" />
    case 'keyboard':
      return <path d="M3.8 5.5h8.4v5H3.8v-5Zm1.6 1.7h.8m1.4 0h.8m1.4 0h.8M5.4 8.9h5.2" />
  }
}

function SidebarMutedRow({ item }: { item: SidebarPlaceholderItem }): JSX.Element {
  return (
    <div
      className="flex items-center gap-[5px] px-[5px] py-[2.5px]"
      style={{ opacity: 0.45, filter: 'blur(0.9px)' }}
    >
      <div
        className="flex h-[13px] w-[13px] shrink-0 items-center justify-center rounded-[3.5px]"
        style={{ backgroundColor: item.color }}
      >
        <svg viewBox="0 0 16 16" className="h-[10px] w-[10px]" fill="none" stroke="#ffffff" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round">
          <SidebarGlyph glyph={item.glyph} />
        </svg>
      </div>
      <span className="truncate text-[8.5px] font-medium leading-none text-[#2c2c2e]">
        {item.label}
      </span>
    </div>
  )
}

function ToggleSwitch({
  on,
  showRipple = false,
  rippleExpanded = false
}: {
  on: boolean
  showRipple?: boolean
  rippleExpanded?: boolean
}): JSX.Element {
  return (
    <div className="relative flex h-[15px] w-[26px] shrink-0 items-center">
      {showRipple && (
        <span
          aria-hidden="true"
          className="pointer-events-none absolute inset-[-2px] rounded-full"
          style={{
            border: `2px solid ${rippleExpanded ? '#d2dbf4' : '#aec3f3'}`,
            opacity: rippleExpanded ? 0 : 0.95,
            transform: rippleExpanded ? 'scale(1.45)' : 'scale(0.92)',
            transition: 'transform 500ms cubic-bezier(0.22, 1, 0.36, 1), opacity 500ms ease, border-color 500ms ease'
          }}
        />
      )}
      <div
        className="relative h-[15px] w-[26px] rounded-full"
        style={{
          backgroundColor: on ? '#336dee' : '#dadce0',
          boxShadow: 'inset 0 0 0 0.5px rgba(0,0,0,0.06)',
          transition: 'background-color 180ms ease'
        }}
      >
        <div
          className="absolute top-[2px] left-[2px] h-[11px] w-[11px] rounded-full bg-white"
          style={{
            boxShadow: '0 1px 2px rgba(0,0,0,0.2)',
            transform: on ? 'translateX(11px)' : 'translateX(0)',
            transition: 'transform 180ms cubic-bezier(0.34, 1.3, 0.64, 1)'
          }}
        />
      </div>
    </div>
  )
}

export function ScreenPermissionDemo(): JSX.Element {
  const [sceneVisible, setSceneVisible] = useState(false)
  const [cursorStage, setCursorStage] = useState<CursorStage>('hidden')
  const [isDragging, setIsDragging] = useState(false)
  const [dragTileMounted, setDragTileMounted] = useState(false)
  const [dragTileMoving, setDragTileMoving] = useState(false)
  const [isDragOver, setIsDragOver] = useState(false)
  const [rowVisible, setRowVisible] = useState(false)
  const [switchOn, setSwitchOn] = useState(false)
  const [showRipple, setShowRipple] = useState(false)
  const [rippleExpanded, setRippleExpanded] = useState(false)
  const [tooltipVisible, setTooltipVisible] = useState(true)

  const runCycle = useCallback(() => {
    setSceneVisible(false)
    setCursorStage('hidden')
    setIsDragging(false)
    setDragTileMounted(false)
    setDragTileMoving(false)
    setIsDragOver(false)
    setRowVisible(false)
    setSwitchOn(false)
    setShowRipple(false)
    setRippleExpanded(false)
    setTooltipVisible(true)

    const timeouts: Array<ReturnType<typeof setTimeout>> = []
    const at = (fn: () => void, ms: number): void => {
      timeouts.push(setTimeout(fn, ms))
    }

    // 0-300 ms: smooth fade in
    at(() => setSceneVisible(true), 20)

    // 767-1033 ms: cursor fades in near bottom-right of tooltip
    at(() => setCursorStage('enter'), 767)

    // 1133-1767 ms: cursor glides left onto the VoiceDesk drag row
    at(() => setCursorStage('toRow'), 1133)

    // 2067-3767 ms: pick up VoiceDesk tile and carry it up into the drop zone
    at(() => {
      setIsDragging(true)
      setDragTileMounted(true)
    }, 2067)
    at(() => {
      setDragTileMoving(true)
      setCursorStage('dragging')
    }, 2100)

    // 3000-3767 ms: drop zone blue halo active while hovering over list
    at(() => setIsDragOver(true), 3000)

    // 3767-3800 ms: release tile and clear drop zone halo
    at(() => {
      setIsDragOver(false)
      setIsDragging(false)
      setDragTileMounted(false)
      setDragTileMoving(false)
    }, 3767)

    // 3800-4333 ms: cursor rests briefly over Row 3
    at(() => setCursorStage('release'), 3800)

    // 3900-4033 ms: Row 3 fades in
    at(() => setRowVisible(true), 3900)

    // 4367-5033 ms: cursor glides right onto Row 3's toggle switch
    at(() => setCursorStage('toSwitch'), 4367)

    // 5133-5633 ms: press switch ON + expanding blue ripple ring
    at(() => {
      setCursorStage('pressing')
      setSwitchOn(true)
      setShowRipple(true)
    }, 5133)
    at(() => setRippleExpanded(true), 5160)
    at(() => setShowRipple(false), 5667)

    // 5633-6333 ms: cursor drifts slightly down-right and fades out
    at(() => setCursorStage('exit'), 5633)

    // 5700-5967 ms: tooltip fades out and stays hidden
    at(() => setTooltipVisible(false), 5700)

    // 6400-8067 ms: payoff hold

    // 8100-8367 ms: gentle fade back to white before loop resets at 8400 ms
    at(() => setSceneVisible(false), 8100)

    return () => {
      timeouts.forEach((id) => clearTimeout(id))
    }
  }, [])

  useEffect(() => {
    const cleanup = runCycle()
    const loop = setInterval(runCycle, LOOP_DURATION_MS)
    return () => {
      cleanup()
      clearInterval(loop)
    }
  }, [runCycle])

  const cursorStyle = ((): {
    left: string
    top: string
    opacity: number
    transform: string
    transition: string
  } => {
    switch (cursorStage) {
      case 'hidden':
        return {
          left: '64%',
          top: '93%',
          opacity: 0,
          transform: 'translate(-2px, -2px) scale(1)',
          transition: 'none'
        }
      case 'enter':
        return {
          left: '64%',
          top: '93%',
          opacity: 1,
          transform: 'translate(-2px, -2px) scale(1)',
          transition: 'opacity 266ms ease'
        }
      case 'toRow':
        return {
          left: '38%',
          top: '87.5%',
          opacity: 1,
          transform: 'translate(-2px, -2px) scale(1)',
          transition: 'left 634ms cubic-bezier(0.32, 0.08, 0.25, 1), top 634ms cubic-bezier(0.32, 0.08, 0.25, 1)'
        }
      case 'dragging':
        return {
          left: '63.5%',
          top: '38.5%',
          opacity: 1,
          transform: 'translate(-2px, -2px) scale(0.96)',
          transition: 'left 1667ms cubic-bezier(0.32, 0.08, 0.25, 1), top 1667ms cubic-bezier(0.18, 0.65, 0.22, 1), transform 140ms ease'
        }
      case 'release':
        return {
          left: '63.5%',
          top: '39.5%',
          opacity: 1,
          transform: 'translate(-2px, -2px) scale(1)',
          transition: 'top 220ms ease, transform 140ms ease'
        }
      case 'toSwitch':
        return {
          left: '89.2%',
          top: '39.5%',
          opacity: 1,
          transform: 'translate(-2px, -2px) scale(1)',
          transition: 'left 666ms cubic-bezier(0.32, 0.08, 0.25, 1), top 666ms cubic-bezier(0.32, 0.08, 0.25, 1)'
        }
      case 'pressing':
        return {
          left: '89.2%',
          top: '39.5%',
          opacity: 1,
          transform: 'translate(-2px, -2px) scale(0.88)',
          transition: 'transform 120ms ease'
        }
      case 'exit':
        return {
          left: '93%',
          top: '45%',
          opacity: 0,
          transform: 'translate(-2px, -2px) scale(1)',
          transition: 'left 700ms ease, top 700ms ease, opacity 520ms ease 140ms, transform 180ms ease'
        }
    }
  })()

  return (
    <div
      className="relative h-full w-full max-h-[400px] max-w-[436px] select-none overflow-hidden rounded-2xl bg-white shadow-lg"
      style={{ aspectRatio: '12 / 11' }}
      role="img"
      aria-label="Drag VoiceDesk into the Screen & System Audio Recording list, then turn its switch on."
    >
      <div
        className="absolute inset-0"
        style={{
          opacity: sceneVisible ? 1 : 0,
          transition: sceneVisible ? 'opacity 300ms ease' : 'opacity 267ms ease'
        }}
      >
        {/* Mock macOS System Settings Window */}
        <div
          className="absolute flex overflow-hidden rounded-[14px]"
          style={{
            top: '2%',
            left: '2.06%',
            right: '2.06%',
            height: '77.5%',
            backgroundColor: '#fcfcfc',
            border: '1px solid #e6e6e6',
            boxShadow: '0 2px 12px rgba(0, 0, 0, 0.03)'
          }}
        >
          {/* Left Sidebar */}
          <div
            className="flex shrink-0 flex-col px-[7px] pt-[10px] pb-[8px]"
            style={{
              width: '27%',
              backgroundColor: '#f3f2f5',
              borderRight: '1px solid #e7e7e7'
            }}
          >
            {/* Traffic lights */}
            <div className="mb-[10px] flex items-center gap-[5px] pl-[5px]">
              <span className="h-[7px] w-[7px] rounded-full" style={{ backgroundColor: '#eb6b60' }} />
              <span className="h-[7px] w-[7px] rounded-full" style={{ backgroundColor: '#f3be4d' }} />
              <span className="h-[7px] w-[7px] rounded-full" style={{ backgroundColor: '#5fc352' }} />
            </div>

            {/* Search bar */}
            <div
              className="mb-[8px] flex h-[19px] items-center gap-[4px] rounded-[5px] px-[6px]"
              style={{ backgroundColor: '#e6e5e8' }}
            >
              <svg
                viewBox="0 0 16 16"
                className="h-[9px] w-[9px] shrink-0"
                fill="none"
                stroke="#929197"
                strokeWidth="1.6"
                strokeLinecap="round"
              >
                <circle cx="7" cy="7" r="4.2" />
                <path d="m10.3 10.3 2.5 2.5" />
              </svg>
              <span className="text-[8.5px] leading-none text-[#8e8d93]">Search</span>
            </div>

            {/* Blurred muted rows above Privacy & Security */}
            <div className="pointer-events-none flex flex-col gap-[1px]">
              {SIDEBAR_ITEMS_ABOVE.map((item) => (
                <SidebarMutedRow key={item.label} item={item} />
              ))}
            </div>

            {/* Sharp active row: Privacy & Security */}
            <div
              className="my-[2px] flex items-center gap-[5px] rounded-[5px] px-[5px] py-[4px]"
              style={{ backgroundColor: '#316bec' }}
            >
              <div
                className="flex h-[13px] w-[13px] shrink-0 items-center justify-center rounded-[3.5px]"
                style={{ backgroundColor: 'rgba(255, 255, 255, 0.2)' }}
              >
                <svg
                  viewBox="0 0 16 16"
                  className="h-[9px] w-[9px]"
                  fill="none"
                  stroke="#ffffff"
                  strokeWidth="1.4"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <path d="M5 8V5a1 1 0 0 1 2 0v2m0-2.2V3.8a1 1 0 0 1 2 0V7m0-2V4.5a1 1 0 0 1 2 0v4.3a3 3 0 0 1-3 3H7a2.5 2.5 0 0 1-2-1L3.6 8.6a.9.9 0 0 1 1.4-1.1" />
                </svg>
              </div>
              <span className="truncate whitespace-nowrap text-[8px] font-medium leading-none text-white">
                Privacy &amp; Security
              </span>
            </div>

            {/* Blurred muted rows below Privacy & Security */}
            <div className="pointer-events-none flex flex-col gap-[1px]">
              {SIDEBAR_ITEMS_BELOW.map((item) => (
                <SidebarMutedRow key={item.label} item={item} />
              ))}
            </div>
          </div>

          {/* Right Main Pane */}
          <div className="flex min-w-0 flex-1 flex-col bg-[#fcfcfc] px-[14px] py-[10px]">
            {/* Top nav header */}
            <div className="mb-[10px] flex h-[24px] items-center gap-[8px]">
              <div className="flex items-center gap-[6px]">
                <svg viewBox="0 0 12 16" className="h-[11px] w-[8px]" fill="none" stroke="#8e8e93" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M8.5 3 3.5 8l5 5" />
                </svg>
                <svg viewBox="0 0 12 16" className="h-[11px] w-[8px]" fill="none" stroke="#b9b9be" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M3.5 3 8.5 8l-5 5" />
                </svg>
              </div>
              <span className="truncate text-[11px] font-semibold leading-none tracking-[-0.01em] text-[#212023]">
                Screen &amp; System Audio Recording
              </span>
            </div>

            {/* Main list / drop-zone card (reserved full 3-row height so it never resizes on drop) */}
            <div
              className="flex flex-col overflow-hidden rounded-[9px]"
              style={{
                backgroundColor: isDragOver ? '#edf2f8' : '#f3f2f5',
                border: isDragOver ? '1px solid #b4c8f4' : '1px solid #e8e7ea',
                boxShadow: isDragOver ? '0 0 0 2.5px #b8c7f4' : 'none',
                transition: 'background-color 180ms ease, border-color 180ms ease, box-shadow 180ms ease'
              }}
            >
              {/* Card subtitle */}
              <div
                className="flex h-[26px] items-center px-[10px]"
                style={{ borderBottom: '1px solid #e3e2e5' }}
              >
                <span className="text-[8px] leading-none text-[#747378]">
                  Allow the applications below to record your screen and audio.
                </span>
              </div>

              {/* Skeleton Row 1 */}
              <div
                className="flex h-[30px] items-center justify-between px-[10px]"
                style={{ borderBottom: '1px solid #e3e2e5' }}
              >
                <div className="flex items-center gap-[8px]">
                  <div className="h-[18px] w-[18px] rounded-[4px]" style={{ backgroundColor: '#dbdcdf' }} />
                  <div className="h-[5px] w-[66px] rounded-full" style={{ backgroundColor: '#dbdcdf' }} />
                </div>
                <ToggleSwitch on={false} />
              </div>

              {/* Skeleton Row 2 */}
              <div
                className="flex h-[30px] items-center justify-between px-[10px]"
                style={{ borderBottom: '1px solid #e3e2e5' }}
              >
                <div className="flex items-center gap-[8px]">
                  <div className="h-[18px] w-[18px] rounded-[4px]" style={{ backgroundColor: '#dbdcdf' }} />
                  <div className="h-[5px] w-[46px] rounded-full" style={{ backgroundColor: '#dbdcdf' }} />
                </div>
                <ToggleSwitch on={false} />
              </div>

              {/* Row 3: VoiceDesk (space reserved; fades in at 3900-4033 ms) */}
              <div className="flex h-[30px] items-center justify-between px-[10px]">
                <div
                  className="flex w-full items-center justify-between"
                  style={{
                    opacity: rowVisible ? 1 : 0,
                    transition: 'opacity 140ms ease'
                  }}
                >
                  <div className="flex items-center gap-[8px]">
                    <div
                      className="flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-[4px] bg-white"
                      style={{ boxShadow: '0 0 0 0.5px rgba(0,0,0,0.06)' }}
                    >
                      <img
                        src={voiceDeskMark}
                        alt=""
                        draggable={false}
                        className="h-[12px] w-[12px] object-contain"
                      />
                    </div>
                    <span className="text-[9.5px] font-medium leading-none text-[#13151e]">
                      VoiceDesk
                    </span>
                  </div>
                  <ToggleSwitch
                    on={switchOn}
                    showRipple={showRipple}
                    rippleExpanded={rippleExpanded}
                  />
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Floating tooltip card */}
        <div
          className="absolute bottom-[24px] left-1/2 z-10 w-[74%] rounded-[12px] bg-white p-[10px]"
          style={{
            border: '1px solid #dfdfdf',
            boxShadow: '0 10px 28px rgba(0, 0, 0, 0.12), 0 2px 6px rgba(0, 0, 0, 0.06)',
            opacity: tooltipVisible ? 1 : 0,
            transform: tooltipVisible ? 'translateX(-50%) translateY(0)' : 'translateX(-50%) translateY(4px)',
            transition: 'opacity 267ms ease, transform 267ms ease',
            pointerEvents: 'none'
          }}
        >
          {/* Top instruction row */}
          <div className="mb-[9px] flex items-center gap-[8px]">
            <div
              className="flex h-[20px] w-[20px] shrink-0 items-center justify-center rounded-full"
              style={{ backgroundColor: '#316bec' }}
            >
              <svg
                viewBox="0 0 16 16"
                className="h-[11px] w-[11px]"
                fill="none"
                stroke="#ffffff"
                strokeWidth="1.9"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <path d="M8 12.2V3.8M4.6 7.1 8 3.7l3.4 3.4" />
              </svg>
            </div>
            <p className="flex-1 text-[8.5px] font-medium leading-[1.35] text-[#21232c]">
              Drag VoiceDesk into the Screen &amp; System Audio Recording list, then turn its switch on.
            </p>
            <svg
              viewBox="0 0 16 16"
              className="h-[10px] w-[10px] shrink-0"
              fill="none"
              stroke="#9b9ea4"
              strokeWidth="1.7"
              strokeLinecap="round"
            >
              <path d="M4.5 4.5 11.5 11.5M11.5 4.5 4.5 11.5" />
            </svg>
          </div>

          {/* Inner drag row */}
          <div
            className="flex h-[28px] items-center justify-between rounded-[7px] px-[9px]"
            style={{
              backgroundColor: isDragging ? '#f8f8f8' : '#f1f2f5',
              transition: 'background-color 180ms ease'
            }}
          >
            <div className="flex items-center gap-[7px]">
              <div
                className="flex h-[19px] w-[19px] shrink-0 items-center justify-center rounded-[5px] bg-white"
                style={{
                  boxShadow: '0 1px 2px rgba(0,0,0,0.06)',
                  opacity: isDragging ? 0.55 : 1,
                  transition: 'opacity 180ms ease'
                }}
              >
                <img
                  src={voiceDeskMark}
                  alt=""
                  draggable={false}
                  className="h-[12px] w-[12px] object-contain"
                />
              </div>
              <span
                className="text-[9px] font-medium leading-none"
                style={{
                  color: isDragging ? '#707077' : '#13151e',
                  transition: 'color 180ms ease'
                }}
              >
                VoiceDesk
              </span>
            </div>
            <span
              className="text-[8px] leading-none"
              style={{
                color: isDragging ? '#c5c6cb' : '#a2a5aa',
                transition: 'color 180ms ease'
              }}
            >
              Drag me
            </span>
          </div>
        </div>

        {/* Floating dragged VoiceDesk tile */}
        {dragTileMounted && (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute z-20 flex h-[30px] w-[30px] items-center justify-center rounded-[8px] bg-white"
            style={{
              left: dragTileMoving ? '62%' : '38%',
              top: dragTileMoving ? '35%' : '87%',
              transform: 'translate(-50%, -50%)',
              boxShadow: '0 6px 16px rgba(0, 0, 0, 0.18), 0 0 0 0.5px rgba(0, 0, 0, 0.06)',
              transition:
                'left 1667ms cubic-bezier(0.32, 0.08, 0.25, 1), top 1667ms cubic-bezier(0.18, 0.65, 0.22, 1)'
            }}
          >
            <img
              src={voiceDeskMark}
              alt=""
              draggable={false}
              className="h-[19px] w-[19px] object-contain"
            />
            <span
              className="absolute -right-[4px] -bottom-[4px] flex h-[12px] w-[12px] items-center justify-center rounded-full"
              style={{
                backgroundColor: '#57ac5a',
                boxShadow: '0 1px 2px rgba(0, 0, 0, 0.18)'
              }}
            >
              <svg
                viewBox="0 0 12 12"
                className="h-[8px] w-[8px]"
                fill="none"
                stroke="#ffffff"
                strokeWidth="1.9"
                strokeLinecap="round"
              >
                <path d="M6 2.6v6.8M2.6 6h6.8" />
              </svg>
            </span>
          </div>
        )}

        {/* Animated macOS pointer cursor */}
        <svg
          aria-hidden="true"
          viewBox="0 0 24 24"
          className="pointer-events-none absolute z-30 h-[20px] w-[20px]"
          style={{
            ...cursorStyle,
            filter: 'drop-shadow(0 1.5px 2px rgba(0, 0, 0, 0.28))'
          }}
        >
          <path
            d="M4.5 2.5 18.8 13.6l-6.4.8 3.2 6.4-2.5 1.2-3.2-6.4-4.2 4.1V2.5Z"
            fill="#111111"
            stroke="#ffffff"
            strokeWidth="1.6"
            strokeLinejoin="round"
          />
        </svg>
      </div>
    </div>
  )
}
