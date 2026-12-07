import { useId, type CSSProperties, type ReactNode } from 'react'
import type { NotchScheduleCard } from '../../../shared/types'
import { useScrollEdgeFade } from './markdown'

const RAIL_COL = 17
const TIME_COL_MIN = 66
const DOT = 6
const ROW_PAD_Y = 7
const REMINDER_ACCENT = '#f28c00'
const NEXT_RING = 'rgba(242, 140, 0, 0.2)'

const TOKENS = {
  font: `-apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI", system-ui, sans-serif`,
  ink: {
    primary: 'rgba(255, 255, 255, 0.95)',
    secondary: 'rgba(255, 255, 255, 0.72)',
    muted: 'rgba(255, 255, 255, 0.5)',
    faint: 'rgba(255, 255, 255, 0.42)'
  },
  fill: {
    track: 'rgba(255, 255, 255, 0.12)'
  },
  accentNeutral: 'rgba(255, 255, 255, 0.30)',
  type: {
    body: 13.5,
    label: 11,
    trailing: 12
  }
} as const

const SQUIRCLE_34 =
  'M17 0C3.75 0 0 3.75 0 17 0 30.25 3.75 34 17 34 30.25 34 34 30.25 34 17 34 3.75 30.25 0 17 0Z'

function seqStyle(delayMs: number): CSSProperties {
  return { '--vosui-d': `${delayMs}ms` } as CSSProperties
}

export function ReminderTile({ size = 18 }: { size?: number }): ReactNode {
  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, '')
  const tileId = `vosui-sched-tile-${uid}`
  const sheenId = `vosui-sched-sheen-${uid}`
  const glyphId = `vosui-sched-glyph-${uid}`

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 34 34"
      aria-hidden="true"
      style={{ display: 'block', flex: 'none' }}
    >
      <defs>
        <linearGradient
          id={tileId}
          x1="17"
          y1="0"
          x2="17"
          y2="34"
          gradientUnits="userSpaceOnUse"
        >
          <stop stopColor="#FFB84D" />
          <stop offset="0.55" stopColor="#F28C00" />
          <stop offset="1" stopColor="#E07800" />
        </linearGradient>
        <radialGradient id={sheenId} cx="0.5" cy="0" r="1">
          <stop stopColor="#FFFFFF" stopOpacity="0.26" />
          <stop offset="0.6" stopColor="#FFFFFF" stopOpacity="0" />
        </radialGradient>
        <linearGradient
          id={glyphId}
          x1="12"
          y1="2"
          x2="12"
          y2="21.5"
          gradientUnits="userSpaceOnUse"
        >
          <stop stopColor="#FFFFFF" />
          <stop offset="1" stopColor="#FFFFFF" stopOpacity="0.6" />
        </linearGradient>
      </defs>
      <path d={SQUIRCLE_34} fill={`url(#${tileId})`} />
      <path d={SQUIRCLE_34} fill={`url(#${sheenId})`} />
      <g transform="translate(5 5)">
        <path
          fill={`url(#${glyphId})`}
          d="M12 2.75c-3.35 0-6.05 2.7-6.05 6.05 0 3.9-.95 5.9-1.9 7.05-.5.62-.08 1.65.85 1.65h14.2c.93 0 1.35-1.03.85-1.65-.95-1.15-1.9-3.15-1.9-7.05 0-3.35-2.7-6.05-6.05-6.05Z"
        />
        <path
          fill="#FFFFFF"
          fillOpacity="0.5"
          d="M9.75 19.5a2.25 2.25 0 0 0 4.5 0Z"
        />
      </g>
      <path
        d={SQUIRCLE_34}
        fill="none"
        stroke="rgba(255,255,255,0.18)"
        strokeWidth="1"
      />
    </svg>
  )
}

export interface ScheduleCardProps {
  card: NotchScheduleCard
  maxHeight?: number
}

/**
 * Port of VoiceOS `ScheduleBlock` (bundle L102366-102669) inside the scrollable
 * `AgentUiCardScroll` slot for `list_scheduled(show_list: true)`.
 */
export function ScheduleCard({
  card,
  maxHeight = 340
}: ScheduleCardProps): ReactNode {
  const { scrollRef, fadeClass } = useScrollEdgeFade([card, maxHeight])
  let rowIndex = 0

  return (
    <div
      ref={scrollRef}
      className={`kestrel-schedule-card agent-notch-response-scroll agent-notch-card-present${fadeClass}`}
      style={{
        maxHeight: `${Math.max(0, maxHeight)}px`
      }}
    >
      <div
        className="vosui-in"
        style={{
          fontFamily: TOKENS.font,
          display: 'flex',
          flexDirection: 'column',
          gap: 14,
          minHeight: 0
        }}
      >
        <div>
          {card.title ? (
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 7,
                marginBottom: 9
              }}
            >
              <ReminderTile size={18} />
              <div
                style={{
                  flex: 1,
                  minWidth: 0,
                  fontSize: 13,
                  fontWeight: 600,
                  color: TOKENS.ink.primary,
                  whiteSpace: 'nowrap',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis'
                }}
              >
                {card.title}
              </div>
              {card.trailing ? (
                <div
                  style={{
                    flex: 'none',
                    fontSize: TOKENS.type.trailing,
                    color: TOKENS.ink.faint,
                    fontVariantNumeric: 'tabular-nums'
                  }}
                >
                  {card.trailing}
                </div>
              ) : null}
            </div>
          ) : null}

          {card.groups.map((group, gi) => (
            <div key={gi} style={{ marginTop: gi === 0 ? 0 : 14 }}>
              <div
                style={{
                  fontSize: TOKENS.type.label,
                  letterSpacing: 0.8,
                  textTransform: 'uppercase',
                  color: TOKENS.ink.faint,
                  paddingLeft: RAIL_COL,
                  marginBottom: 3
                }}
              >
                {group.label}
              </div>
              {group.entries.map((entry, ei) => {
                const paused = entry.state === 'paused'
                const accented = entry.state === 'next' || entry.state === 'now'
                const delay = rowIndex++ * 24
                return (
                  <div
                    key={ei}
                    className="vosui-wseq"
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      padding: `${ROW_PAD_Y}px 0`,
                      ...seqStyle(delay)
                    }}
                  >
                    <div
                      style={{
                        width: RAIL_COL,
                        alignSelf: 'stretch',
                        position: 'relative',
                        flex: 'none'
                      }}
                    >
                      {ei > 0 ? (
                        <div
                          style={{
                            position: 'absolute',
                            left: 5.75,
                            top: 0,
                            bottom: '50%',
                            width: 1.5,
                            background: TOKENS.fill.track
                          }}
                        />
                      ) : null}
                      {ei < group.entries.length - 1 ? (
                        <div
                          style={{
                            position: 'absolute',
                            left: 5.75,
                            top: '50%',
                            bottom: 0,
                            width: 1.5,
                            background: TOKENS.fill.track
                          }}
                        />
                      ) : null}
                      <div
                        data-schedule-dot={entry.state ?? 'default'}
                        style={{
                          position: 'absolute',
                          left: 3.5,
                          top: '50%',
                          marginTop: -DOT / 2,
                          width: DOT,
                          height: DOT,
                          borderRadius: '50%',
                          boxSizing: 'border-box',
                          ...(paused
                            ? {
                                border: `1.5px solid ${TOKENS.ink.faint}`,
                                background: 'transparent'
                              }
                            : {
                                background: accented
                                  ? REMINDER_ACCENT
                                  : TOKENS.accentNeutral
                              }),
                          ...(accented
                            ? { boxShadow: `0 0 0 3px ${NEXT_RING}` }
                            : {})
                        }}
                      />
                    </div>
                    {entry.time ? (
                      <div
                        style={{
                          minWidth: TIME_COL_MIN,
                          paddingRight: 8,
                          boxSizing: 'border-box',
                          flex: 'none',
                          fontSize: TOKENS.type.body,
                          color: paused ? TOKENS.ink.faint : TOKENS.ink.secondary,
                          fontVariantNumeric: 'tabular-nums',
                          whiteSpace: 'nowrap'
                        }}
                      >
                        {entry.time}
                      </div>
                    ) : null}
                    <div
                      style={{
                        flex: 1,
                        minWidth: 0,
                        fontSize: '1em',
                        color: paused ? TOKENS.ink.muted : 'rgba(255,255,255,0.92)',
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap'
                      }}
                    >
                      {entry.title}
                    </div>
                    {entry.repeat || entry.note ? (
                      <div
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          gap: 3,
                          flex: 'none',
                          marginLeft: 10,
                          fontSize: TOKENS.type.trailing,
                          color:
                            accented && !entry.repeat
                              ? REMINDER_ACCENT
                              : TOKENS.ink.faint,
                          whiteSpace: 'nowrap'
                        }}
                      >
                        {entry.repeat ? (
                          <span
                            aria-hidden="true"
                            style={{ fontSize: 10, lineHeight: 1 }}
                          >
                            ↻
                          </span>
                        ) : null}
                        {entry.note ? <span>{entry.note}</span> : null}
                      </div>
                    ) : null}
                  </div>
                )
              })}
            </div>
          ))}

          {card.footnote ? (
            <div
              style={{
                marginTop: 10,
                paddingLeft: RAIL_COL,
                fontSize: TOKENS.type.trailing,
                color: TOKENS.ink.faint
              }}
            >
              {card.footnote}
            </div>
          ) : null}
        </div>
      </div>
    </div>
  )
}

export default ScheduleCard
