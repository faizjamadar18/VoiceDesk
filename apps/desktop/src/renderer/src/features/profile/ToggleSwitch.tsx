import { useId, useState } from 'react'
import type { AriaRole, JSX } from 'react'
import { cn } from '../../lib/utils'

export interface ToggleSwitchProps {
  className?: string
  checked?: boolean
  onCheckedChange?: (checked: boolean) => void
  isDarkMode?: boolean
  disabled?: boolean
  id?: string
  defaultChecked?: boolean
  role?: AriaRole
  'aria-label'?: string
  'aria-checked'?: boolean
}

export function ToggleSwitch({
  className,
  checked,
  onCheckedChange,
  isDarkMode = false,
  disabled,
  id,
  defaultChecked,
  ...props
}: ToggleSwitchProps): JSX.Element {
  const generatedId = useId()
  const inputId = id ?? generatedId
  const [internalChecked, setInternalChecked] = useState(Boolean(defaultChecked))
  const isChecked = checked ?? internalChecked
  const checkedBg = isDarkMode ? 'data-[state=checked]:bg-white' : 'data-[state=checked]:bg-[#2D2D2D]'
  const uncheckedBg = isDarkMode
    ? 'data-[state=unchecked]:bg-[#4B4B4B]'
    : 'data-[state=unchecked]:bg-[#D1D1D1]'
  const thumbBg = 'bg-white'
  return (
    <label
      htmlFor={inputId}
      data-slot="toggle-switch"
      data-state={isChecked ? 'checked' : 'unchecked'}
      aria-disabled={disabled || undefined}
      className={cn(
        'peer inline-flex h-[1.15rem] w-8 shrink-0 items-center rounded-full border border-transparent shadow-xs transition-all outline-none focus-within:ring-[3px] focus-within:ring-gray-500/50',
        // Theme-aware background colors
        checkedBg,
        uncheckedBg,
        disabled ? 'cursor-not-allowed opacity-50' : 'cursor-pointer',
        className
      )}
    >
      <input
        id={inputId}
        type="checkbox"
        role="switch"
        aria-checked={isChecked}
        checked={isChecked}
        disabled={disabled}
        onChange={(event) => {
          if (disabled) return
          setInternalChecked(event.target.checked)
          onCheckedChange?.(event.target.checked)
        }}
        className="sr-only"
        {...props}
      />
      <span
        data-slot="toggle-switch-thumb"
        data-state={isChecked ? 'checked' : 'unchecked'}
        className={cn(
          'pointer-events-none block size-4 rounded-full ring-0 transition-transform',
          // Theme-aware thumb background
          thumbBg,
          // In dark mode, when checked (white bg), thumb should be dark gray for contrast
          isDarkMode && 'data-[state=checked]:bg-[#2D2D2D]',
          // Position based on state
          'data-[state=checked]:translate-x-[calc(100%-2px)] data-[state=unchecked]:translate-x-0'
        )}
      />
    </label>
  )
}
