import type { JSX, MouseEvent, ReactNode } from 'react'
import { useSystemTheme } from '../../context/ThemeContext'

export interface CardProps {
  children: ReactNode
  className?: string
  borderRadius?: 'lg' | 'xl' | '2xl'
  isDarkMode?: boolean
  onClick?: (e: MouseEvent<HTMLDivElement>) => void
  style?: React.CSSProperties
}

export function Card({
  children,
  className = '',
  borderRadius = '2xl',
  isDarkMode: propIsDarkMode,
  onClick,
  style = {}
}: CardProps): JSX.Element {
  const { isDarkMode: contextIsDarkMode } = useSystemTheme()
  const isDarkMode = propIsDarkMode ?? contextIsDarkMode

  const borderRadiusClasses: Record<'lg' | 'xl' | '2xl', string> = {
    lg: 'rounded-lg',
    xl: 'rounded-xl',
    '2xl': 'rounded-xl'
  }

  const borderRadiusStyles: Record<'lg' | 'xl' | '2xl', string> = {
    lg: '12px',
    xl: '16px',
    '2xl': '18px'
  }

  return (
    <div
      className={`squircle-card backdrop-blur-sm ${borderRadiusClasses[borderRadius]} ${className}`}
      onClick={onClick}
      style={{
        background: 'var(--vowen-card)',
        borderRadius: borderRadiusStyles[borderRadius],
        border: 'none',
        boxShadow: isDarkMode
          ? '0 0 0 1px var(--vowen-line), 0 1px 2px rgba(0, 0, 0, 0.35), inset 0 1px 0 rgba(255, 255, 255, 0.03)'
          : '0 0 0 1px var(--vowen-line), 0 1px 2px rgba(0, 0, 0, 0.04)',
        ...style
      }}
    >
      {children}
    </div>
  )
}
