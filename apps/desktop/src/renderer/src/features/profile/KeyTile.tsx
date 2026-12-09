import { useEffect, useState } from 'react'
import type { CSSProperties, JSX } from 'react'
import { useSystemTheme } from '../../context/ThemeContext'
import { detectShortcutPlatform } from './shortcut-keys'

export type KeyboardKeyVariant = 'tile' | 'inline'

export interface KeyboardKeyProps {
  keyboardKey: string
  variant?: KeyboardKeyVariant
  className?: string
  style?: CSSProperties
  showDirectionalText?: boolean
  showDirectionalArrow?: boolean
  hideModifierSide?: boolean
  isDarkMode?: boolean
  isPressed?: boolean
  onClick?: () => void
}

export interface KeyDisplayInfo {
  label: string
  symbol?: string
  isModifier?: boolean
  side?: string
}

const LEGACY_KEY_MAP: Record<string, string> = {
  command: 'command-left',
  cmd: 'command-left',
  meta: 'command-left',
  win: 'command-left',
  control: 'control-left',
  ctrl: 'control-left',
  option: 'option-left',
  shift: 'shift-left',
  alt: 'option-left'
}

function cx(...classes: Array<string | false | null | undefined>): string {
  return classes.filter(Boolean).join(' ')
}

function usePlatform(): string {
  const [platform, setPlatform] = useState<string>(() => detectShortcutPlatform())
  useEffect(() => {
    setPlatform(detectShortcutPlatform())
  }, [])
  return platform
}

function isMouseButtonKey(key: string): boolean {
  return (
    key === 'mouse-left' ||
    key === 'mouse-right' ||
    key === 'mouse-middle' ||
    /^mouse-button-\d+$/.test(key)
  )
}

export function getKeyDisplayInfo(keyName: string, platform: string): KeyDisplayInfo {
  const normalizedKey = LEGACY_KEY_MAP[keyName.toLowerCase()] ?? keyName
  if (isMouseButtonKey(normalizedKey.toLowerCase())) {
    const lower = normalizedKey.toLowerCase()
    const label =
      lower === 'mouse-left'
        ? 'mouse left'
        : lower === 'mouse-right'
          ? 'mouse right'
          : lower === 'mouse-middle'
            ? 'mouse middle'
            : lower.replace('mouse-button-', 'mouse ')
    return { label, isModifier: false }
  }
  if (normalizedKey.includes('-')) {
    const [rawBase, side] = normalizedKey.split('-')
    const baseKey = rawBase.toLowerCase()
    switch (baseKey) {
      case 'command':
      case 'cmd':
        if (platform === 'darwin') {
          return { label: 'command', symbol: '⌘', isModifier: true, side }
        }
        return { label: 'win', symbol: '⊞', isModifier: true, side }
      case 'control':
      case 'ctrl':
        return { label: 'control', symbol: platform === 'darwin' ? '⌃' : 'Ctrl', isModifier: true, side }
      case 'shift':
        return { label: 'shift', symbol: '⇧', isModifier: true, side }
      case 'fn':
      case 'option':
      case 'alt':
        if (platform === 'darwin') {
          return { label: 'option', symbol: '⌥', isModifier: true, side }
        }
        return { label: 'alt', symbol: 'Alt', isModifier: true, side }
    }
  }
  if (normalizedKey.toLowerCase() === 'fn') {
    return { label: 'fn', isModifier: true }
  }
  return { label: keyName, isModifier: false }
}

export function getSideHintLabel(side: string): string {
  const isJapanese =
    typeof navigator !== 'undefined' &&
    navigator.language?.split('-')[0]?.toLowerCase() === 'ja'
  if (isJapanese) return side === 'left' ? '(左)' : '(右)'
  return `(${side})`
}

function getDirectionalIndicator(side: string | undefined, showText = false): string {
  if (!side || !showText) return ''
  return getSideHintLabel(side)
}

export function getKeyDisplay(
  keyboardKey: string,
  platform: string,
  options: { showDirectionalText?: boolean; format?: 'symbol' | 'label' | 'both' } = {}
): string {
  const { showDirectionalText = false, format = 'symbol' } = options
  const displayInfo = getKeyDisplayInfo(keyboardKey, platform)
  const dirIndicator = getDirectionalIndicator(displayInfo.side, showDirectionalText)
  const label = displayInfo.label
  let result: string
  if (displayInfo.isModifier && displayInfo.symbol) {
    if (format === 'symbol') {
      result = displayInfo.symbol
      if (dirIndicator && showDirectionalText) {
        result = `${result} ${dirIndicator}`
      }
    } else if (format === 'label') {
      result = label
      if (dirIndicator && showDirectionalText) {
        result = `${result} ${dirIndicator}`
      }
    } else {
      result = `${displayInfo.symbol} ${label}`
      if (dirIndicator && showDirectionalText) {
        result = `${result} ${dirIndicator}`
      }
    }
  } else {
    result = label
  }
  return result
}

const FnKey = ({ isDarkMode = false }: { isDarkMode?: boolean }): JSX.Element => {
  const strokeColor = isDarkMode ? '#ccc' : '#666'
  const textColor = isDarkMode ? '#ccc' : '#333'
  return (
    <svg width="100%" height="100%" viewBox="0 0 80 80" xmlns="http://www.w3.org/2000/svg">
      <g transform="translate(15, 46)">
        <circle cx="9" cy="9" r="8" fill="none" stroke={strokeColor} strokeWidth="1.5" />
        <line x1="9" y1="1" x2="9" y2="17" stroke={strokeColor} strokeWidth="1.2" />
        <line x1="1" y1="9" x2="17" y2="9" stroke={strokeColor} strokeWidth="1.2" />
        <path d="M9 1 C4.5 4.5 4.5 13.5 9 17" fill="none" stroke={strokeColor} strokeWidth="1" />
        <path d="M9 1 C13.5 4.5 13.5 13.5 9 17" fill="none" stroke={strokeColor} strokeWidth="1" />
        <path
          d="M2.5 5.5 C5.5 4.5 12.5 4.5 15.5 5.5"
          fill="none"
          stroke={strokeColor}
          strokeWidth="1"
        />
        <path
          d="M2.5 12.5 C5.5 13.5 12.5 13.5 15.5 12.5"
          fill="none"
          stroke={strokeColor}
          strokeWidth="1"
        />
      </g>
      <text
        x="56"
        y="28"
        fontFamily="SF Pro Display, -apple-system, BlinkMacSystemFont, sans-serif"
        fontSize="16"
        fontWeight="400"
        fill={textColor}
        textAnchor="middle"
      >
        fn
      </text>
    </svg>
  )
}

const ModifierKey = ({
  keyboardKey,
  symbol,
  side,
  isDarkMode = false
}: {
  keyboardKey: string
  symbol: string
  side?: string
  isDarkMode?: boolean
}): JSX.Element => {
  const primaryColor = isDarkMode ? '#ccc' : '#666'
  const secondaryColor = isDarkMode ? '#999' : '#999'
  return (
    <svg width="100%" height="100%" viewBox="0 0 80 80" xmlns="http://www.w3.org/2000/svg">
      <text
        x="40"
        y="28"
        fontFamily="SF Pro Display, -apple-system, BlinkMacSystemFont, sans-serif"
        fontSize="18"
        fontWeight="400"
        fill={primaryColor}
        textAnchor="middle"
      >
        {symbol}
      </text>
      <text
        x="40"
        y={side ? '55' : '60'}
        fontFamily="SF Pro Display, -apple-system, BlinkMacSystemFont, sans-serif"
        fontSize="11"
        fontWeight="400"
        fill={primaryColor}
        textAnchor="middle"
      >
        {keyboardKey}
      </text>
      {side && (
        <text
          x="40"
          y="69"
          fontFamily="SF Pro Display, -apple-system, BlinkMacSystemFont, sans-serif"
          fontSize="8"
          fontWeight="400"
          fill={secondaryColor}
          textAnchor="middle"
        >
          {getSideHintLabel(side)}
        </text>
      )}
    </svg>
  )
}

const DefaultKey = ({
  keyboardKey,
  isDarkMode = false
}: {
  keyboardKey: string
  isDarkMode?: boolean
}): JSX.Element => {
  let label = keyboardKey
  if (/^[a-zA-Z]$/.test(label)) label = label.toUpperCase()
  let fontSize = 20
  if (label.length > 3) fontSize = 18
  if (label.length > 6) fontSize = 16
  const textColor = isDarkMode ? '#ccc' : '#666'
  return (
    <svg width="100%" height="100%" viewBox="0 0 80 80" xmlns="http://www.w3.org/2000/svg">
      <text
        x="40"
        y="44"
        fontFamily="SF Pro Display, -apple-system, BlinkMacSystemFont, sans-serif"
        fontSize={fontSize}
        fontWeight="400"
        fill={textColor}
        textAnchor="middle"
      >
        {label}
      </text>
    </svg>
  )
}

const KeyToRender = ({
  keyboardKey,
  platform,
  isDarkMode = false,
  hideModifierSide = false
}: {
  keyboardKey: string
  platform: string
  isDarkMode?: boolean
  hideModifierSide?: boolean
}): JSX.Element => {
  if (keyboardKey === 'fn' || keyboardKey === 'fn_fast') {
    return <FnKey isDarkMode={isDarkMode} />
  }
  const displayInfo = getKeyDisplayInfo(keyboardKey, platform)
  if (displayInfo.isModifier && displayInfo.symbol) {
    return (
      <ModifierKey
        keyboardKey={displayInfo.label}
        symbol={displayInfo.symbol}
        side={hideModifierSide ? undefined : displayInfo.side}
        isDarkMode={isDarkMode}
      />
    )
  }
  return <DefaultKey keyboardKey={displayInfo.label} isDarkMode={isDarkMode} />
}

export function KeyboardKey({
  keyboardKey,
  className,
  variant = 'tile',
  showDirectionalText = false,
  showDirectionalArrow = true,
  hideModifierSide = false,
  isDarkMode = false,
  isPressed = false,
  style,
  onClick
}: KeyboardKeyProps): JSX.Element {
  const platform = usePlatform()
  if (variant === 'inline') {
    const display = getKeyDisplay(keyboardKey, platform, {
      showDirectionalText: !hideModifierSide && showDirectionalText,
      format: 'label'
    })
    const displayInfo = getKeyDisplayInfo(keyboardKey, platform)
    let finalDisplay = display
    if (!hideModifierSide && showDirectionalArrow && !showDirectionalText && displayInfo.side) {
      finalDisplay += ` ${getSideHintLabel(displayInfo.side)}`
    }
    return (
      <kbd
        onClick={onClick}
        className={cx(
          'inline-flex select-none items-center justify-center rounded-lg text-xs font-semibold backdrop-blur-sm',
          'transition-all duration-200 hover:brightness-105 active:scale-95',
          isPressed
            ? isDarkMode
              ? 'bg-blue-500/30 border border-blue-400/50 text-white shadow-input-dark'
              : 'bg-blue-100/90 border border-blue-200 text-blue-900 shadow-input'
            : isDarkMode
              ? 'bg-white/12 border border-white/2 text-white/90 shadow-input-dark'
              : 'bg-white/25 border border-white text-black shadow-input',
          className
        )}
        style={style}
      >
        {finalDisplay}
      </kbd>
    )
  }
  return (
    <div
      onClick={onClick}
      className={cx(
        'rounded-lg backdrop-blur-sm transition-all duration-200 flex items-center justify-center',
        isPressed
          ? isDarkMode
            ? 'bg-blue-500/30 border border-blue-400/50 shadow-input-dark'
            : 'bg-blue-100/90 border border-blue-200 shadow-input'
          : isDarkMode
            ? 'bg-white/10 border border-white/2 shadow-input-dark'
            : 'bg-white/25 border border-white shadow-input',
        className
      )}
      style={style}
    >
      <KeyToRender
        keyboardKey={keyboardKey}
        platform={platform}
        isDarkMode={isDarkMode}
        hideModifierSide={hideModifierSide}
      />
    </div>
  )
}

export interface KeyTileProps {
  label: string
  sublabel?: string
  className?: string
  isDarkMode?: boolean
}

/**
 * Backwards-compatible tile used by the settings tabs. Delegates to the
 * VoiceOS `KeyboardKey` tile variant so both share one visual primitive.
 */
export function KeyTile({
  label,
  sublabel,
  className = '',
  isDarkMode: propIsDarkMode
}: KeyTileProps): JSX.Element {
  const { isDarkMode: contextIsDarkMode } = useSystemTheme()
  const isDarkMode = propIsDarkMode ?? contextIsDarkMode
  return (
    <KeyboardKey
      keyboardKey={sublabel ?? label}
      isDarkMode={isDarkMode}
      hideModifierSide
      className={className}
      style={{ width: '35px', height: '35px' }}
    />
  )
}
