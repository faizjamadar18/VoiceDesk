import type { JSX } from 'react'
import { DashboardButton } from '../../components/ui/DashboardButton'
import { KeyboardKey } from './KeyTile'
import { ToggleSwitch } from './ToggleSwitch'
import { sortDisplayKeys } from './shortcut-keys'

export interface HandsFreeShortcutOptionsProps {
  shortcuts: ReadonlyArray<readonly string[]>
  handsFreeKeys?: readonly string[]
  doubleTapLabel?: string
  usesShortcutLabel: string
  doubleTapEnabled: boolean
  doubleTapToggleLabel: string
  onDoubleTapChange: (enabled: boolean) => void
  pressOnceLabel?: string
  changeLabel?: string
  pressedKeys?: readonly string[]
  isDarkMode?: boolean
  onChangeHandsFree?: () => void
}

function ShortcutKeys({
  keys,
  pressedKeys = [],
  isDarkMode
}: {
  keys: readonly string[]
  pressedKeys?: readonly string[]
  isDarkMode: boolean
}): JSX.Element {
  return (
    <div className="flex items-center gap-2">
      {sortDisplayKeys(keys).map((keyboardKey, index) => (
        <KeyboardKey
          key={`${keyboardKey}-${index}`}
          keyboardKey={keyboardKey}
          isDarkMode={isDarkMode}
          isPressed={pressedKeys.some(
            (pressedKey) => pressedKey.toLowerCase() === String(keyboardKey).toLowerCase()
          )}
          style={{ width: '35px', height: '35px' }}
        />
      ))}
    </div>
  )
}

/**
 * Renders the VoiceOS Hands-Free configuration column: a Double tap toggle row
 * mirroring the mode's shortcuts and an optional Press once dedicated shortcut row.
 */
export function HandsFreeShortcutOptions({
  shortcuts,
  handsFreeKeys,
  doubleTapLabel = 'Double tap',
  usesShortcutLabel,
  doubleTapEnabled,
  doubleTapToggleLabel,
  onDoubleTapChange,
  pressOnceLabel = 'Press once',
  changeLabel = 'Change',
  pressedKeys = [],
  isDarkMode = true,
  onChangeHandsFree
}: HandsFreeShortcutOptionsProps): JSX.Element {
  const optionClasses = `flex min-h-[51px] items-center justify-between gap-3 rounded-xl border px-3 py-2 ${
    isDarkMode ? 'border-white/[0.06] bg-white/[0.025]' : 'border-black/[0.06] bg-white/50'
  }`

  return (
    <div className="flex w-[320px] max-w-full shrink-0 flex-col gap-2">
      {shortcuts.length > 0 && (
        <div className={optionClasses} data-hands-free-option="double-tap">
          <span className="flex min-w-0 flex-1 flex-col">
            <span
              className={`text-xs font-medium ${isDarkMode ? 'text-gray-300' : 'text-gray-600'}`}
            >
              {doubleTapLabel}
            </span>
            <span
              className={`mt-0.5 text-[10px] ${isDarkMode ? 'text-gray-500' : 'text-gray-400'}`}
            >
              {usesShortcutLabel}
            </span>
          </span>
          <div className="ml-auto flex items-center gap-3">
            <div
              className={`flex flex-col items-end gap-2 ${doubleTapEnabled ? '' : 'opacity-50'}`}
            >
              {shortcuts.map((keys, index) => (
                <div key={`${keys.join('+')}-${index}`} data-shortcut-keys={keys.join('+')}>
                  <ShortcutKeys
                    keys={keys}
                    pressedKeys={doubleTapEnabled ? pressedKeys : []}
                    isDarkMode={isDarkMode}
                  />
                </div>
              ))}
            </div>
            <ToggleSwitch
              role="switch"
              aria-label={doubleTapToggleLabel}
              aria-checked={doubleTapEnabled}
              checked={doubleTapEnabled}
              onCheckedChange={onDoubleTapChange}
              isDarkMode={isDarkMode}
            />
          </div>
        </div>
      )}

      {handsFreeKeys && handsFreeKeys.length > 0 && onChangeHandsFree && (
        <div
          className={optionClasses}
          data-hands-free-option="dedicated-shortcut"
          data-shortcut-keys={handsFreeKeys.join('+')}
        >
          <span
            className={`shrink-0 text-xs font-medium ${
              isDarkMode ? 'text-gray-300' : 'text-gray-600'
            }`}
          >
            {pressOnceLabel}
          </span>
          <div className="ml-auto flex items-center gap-2">
            <ShortcutKeys keys={handsFreeKeys} pressedKeys={pressedKeys} isDarkMode={isDarkMode} />
            <DashboardButton
              onClick={onChangeHandsFree}
              variant="ghost"
              size="sm"
              isDarkMode={isDarkMode}
              type="button"
            >
              {changeLabel}
            </DashboardButton>
          </div>
        </div>
      )}
    </div>
  )
}
