import { useEffect, useMemo, useRef, useState } from 'react'
import type { CSSProperties, JSX } from 'react'
import { createPortal } from 'react-dom'

interface LanguageOption {
  code: string
  name: string
  nativeName: string
}

// VoiceOS localizes against a large bundled language catalog. That catalog is
// not available in this repo (the extracted reference is truncated), so this
// control ships a representative subset. Selection is local state only.
const SUPPORTED_LANGUAGES: LanguageOption[] = [
  { code: 'en', name: 'English', nativeName: 'English' },
  { code: 'es', name: 'Spanish', nativeName: 'Español' },
  { code: 'fr', name: 'French', nativeName: 'Français' },
  { code: 'de', name: 'German', nativeName: 'Deutsch' },
  { code: 'it', name: 'Italian', nativeName: 'Italiano' },
  { code: 'pt', name: 'Portuguese', nativeName: 'Português' },
  { code: 'nl', name: 'Dutch', nativeName: 'Nederlands' },
  { code: 'ru', name: 'Russian', nativeName: 'Русский' },
  { code: 'ja', name: 'Japanese', nativeName: '日本語' },
  { code: 'ko', name: 'Korean', nativeName: '한국어' },
  { code: 'zh', name: 'Chinese', nativeName: '中文' },
  { code: 'hi', name: 'Hindi', nativeName: 'हिन्दी' },
  { code: 'ar', name: 'Arabic', nativeName: 'العربية' },
  { code: 'tr', name: 'Turkish', nativeName: 'Türkçe' },
  { code: 'pl', name: 'Polish', nativeName: 'Polski' },
  { code: 'sv', name: 'Swedish', nativeName: 'Svenska' },
  { code: 'da', name: 'Danish', nativeName: 'Dansk' },
  { code: 'fi', name: 'Finnish', nativeName: 'Suomi' },
  { code: 'no', name: 'Norwegian', nativeName: 'Norsk' },
  { code: 'cs', name: 'Czech', nativeName: 'Čeština' },
  { code: 'el', name: 'Greek', nativeName: 'Ελληνικά' },
  { code: 'he', name: 'Hebrew', nativeName: 'עברית' },
  { code: 'th', name: 'Thai', nativeName: 'ไทย' },
  { code: 'vi', name: 'Vietnamese', nativeName: 'Tiếng Việt' },
  { code: 'id', name: 'Indonesian', nativeName: 'Bahasa Indonesia' },
  { code: 'uk', name: 'Ukrainian', nativeName: 'Українська' }
]

export interface LanguageSelectorProps {
  selectedLanguages?: string[]
  onSelectionChange?: (languages: string[]) => void
  isDarkMode?: boolean
  useSettingsStyle?: boolean
}

function ChevronsUpDownIcon({ className }: { className?: string }): JSX.Element {
  return (
    <svg
      className={className}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="m7 15 5 5 5-5" />
      <path d="m7 9 5-5 5 5" />
    </svg>
  )
}

function SearchIcon({ className }: { className?: string }): JSX.Element {
  return (
    <svg
      className={className}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <circle cx="11" cy="11" r="8" />
      <path d="m21 21-4.3-4.3" />
    </svg>
  )
}

function CheckIcon({ className }: { className?: string }): JSX.Element {
  return (
    <svg
      className={className}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M20 6 9 17l-5-5" />
    </svg>
  )
}

export function LanguageSelector({
  selectedLanguages = [],
  onSelectionChange,
  isDarkMode = false
}: LanguageSelectorProps): JSX.Element {
  const [isOpen, setIsOpen] = useState(false)
  const [searchQuery, setSearchQuery] = useState('')
  const [defaultLanguage, setDefaultLanguage] = useState('en')
  const searchInputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (isOpen) {
      setSearchQuery('')
      const timeout = setTimeout(() => searchInputRef.current?.focus(), 100)
      return () => clearTimeout(timeout)
    }
    return undefined
  }, [isOpen])

  const filteredLanguages = useMemo(() => {
    const query = searchQuery.trim().toLowerCase()
    const matchesSearch = (language: LanguageOption): boolean => {
      if (!query) return false
      return (
        language.name.toLowerCase().startsWith(query) ||
        language.nativeName.toLowerCase().startsWith(query) ||
        language.code.toLowerCase().startsWith(query)
      )
    }
    return [...SUPPORTED_LANGUAGES].sort((a, b) => {
      const aMatchesSearch = matchesSearch(a)
      const bMatchesSearch = matchesSearch(b)
      const aSelected = selectedLanguages.includes(a.code)
      const bSelected = selectedLanguages.includes(b.code)
      if (aMatchesSearch && !bMatchesSearch) return -1
      if (!aMatchesSearch && bMatchesSearch) return 1
      if (aSelected && !bSelected) return -1
      if (!aSelected && bSelected) return 1
      return 0
    })
  }, [searchQuery, selectedLanguages])

  const handleLanguageToggle = (languageCode: string): void => {
    if (selectedLanguages.includes(languageCode)) {
      if (selectedLanguages.length === 1) return
      const newList = selectedLanguages.filter((code) => code !== languageCode)
      if (languageCode === defaultLanguage && newList.length > 0) {
        setDefaultLanguage(newList[0])
      }
      onSelectionChange?.(newList)
    } else {
      onSelectionChange?.([...selectedLanguages, languageCode])
    }
  }

  const handleSetPrimary = (languageCode: string): void => {
    if (!selectedLanguages.includes(languageCode)) {
      onSelectionChange?.([...selectedLanguages, languageCode])
    }
    setDefaultLanguage(languageCode)
  }

  const getDisplayText = (): string => {
    if (selectedLanguages.length === 0) return 'Select languages'
    const primaryLang = SUPPORTED_LANGUAGES.find((l) => l.code === defaultLanguage)
    const primaryName = primaryLang?.name ?? 'English'
    if (selectedLanguages.length === 1) return primaryName
    return `${primaryName} + ${selectedLanguages.length - 1} more`
  }

  return (
    <>
      <button
        type="button"
        onClick={() => setIsOpen(true)}
        className={`px-4 py-1.5 rounded-lg flex items-center gap-2 text-xs font-medium transition-all duration-200 focus:outline-none ${
          isDarkMode
            ? 'text-gray-200 border border-white/[0.04] bg-clip-padding bg-gradient-to-b from-white/[0.08] to-white/[0.01] hover:text-white hover:border-white/[0.08]'
            : 'text-gray-700 border border-black/[0.04] bg-clip-padding bg-gradient-to-b from-white to-black/[0.02] hover:text-gray-900 hover:border-black/[0.08]'
        }`}
      >
        <span className="truncate">{getDisplayText()}</span>
        <ChevronsUpDownIcon
          className={`h-3.5 w-3.5 flex-shrink-0 ${isDarkMode ? 'text-gray-200' : 'text-gray-700'}`}
        />
      </button>

      {isOpen && (() => {
        const selectorModal = (
          <div
            className="fixed inset-0 z-[120] flex items-center justify-center p-4"
            style={{ WebkitAppRegion: 'no-drag' } as CSSProperties}
          >
          <button
            type="button"
            aria-label="Close languages"
            className="absolute inset-0 cursor-default"
            style={{ background: isDarkMode ? 'rgba(0, 0, 0, 0.6)' : 'rgba(0, 0, 0, 0.4)' }}
            onClick={() => setIsOpen(false)}
          />
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Languages"
            className="relative z-10 flex max-h-[70vh] w-full max-w-[340px] flex-col overflow-hidden rounded-2xl border shadow-lg"
            style={{
              backgroundColor: isDarkMode ? 'var(--dark-modal-background)' : '#ffffff',
              borderColor: isDarkMode ? 'var(--dark-modal-border)' : 'rgba(0, 0, 0, 0.06)'
            }}
          >
            <div className="flex-shrink-0 px-5 pt-5 pb-4">
              <div className="mb-3">
                <div className={`text-sm font-semibold ${isDarkMode ? 'text-gray-100' : 'text-gray-900'}`}>
                  Languages
                </div>
                <p className={`text-xs mt-0.5 ${isDarkMode ? 'text-gray-400' : 'text-gray-500'}`}>
                  Auto-detects when speaking
                </p>
              </div>
              <div className="relative">
                <SearchIcon
                  className={`absolute left-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 ${
                    isDarkMode ? 'text-gray-500' : 'text-gray-400'
                  }`}
                />
                <label htmlFor="language-search" className="sr-only">
                  Search languages
                </label>
                <input
                  id="language-search"
                  ref={searchInputRef}
                  type="text"
                  placeholder="Search languages..."
                  value={searchQuery}
                  onChange={(event) => setSearchQuery(event.target.value)}
                  className={`w-full pl-9 pr-3 py-2 text-xs rounded-lg outline-none transition-colors ${
                    isDarkMode
                      ? 'bg-[var(--dark-modal-elevated)] text-gray-100 placeholder-gray-500 focus:bg-[var(--vowen-chip)] border border-[var(--dark-modal-control-border)] focus:border-[var(--dark-modal-control-hover-border)]'
                      : 'bg-gray-50 text-gray-900 placeholder-gray-400 focus:bg-gray-100 border border-gray-200'
                  }`}
                />
              </div>
            </div>

            <div
              className={`flex-shrink-0 px-5 py-1 text-[10px] uppercase tracking-wider font-medium ${
                isDarkMode ? 'text-gray-500' : 'text-gray-400'
              }`}
            >
              {selectedLanguages.length} selected
            </div>

            <div className="flex-1 overflow-y-auto scrollbar-transparent-track px-3 py-2">
              {filteredLanguages.length === 0 ? (
                <div
                  className={`text-center py-8 text-xs ${
                    isDarkMode ? 'text-gray-500' : 'text-gray-400'
                  }`}
                >
                  No languages found
                </div>
              ) : (
                <div className="space-y-0.5" role="listbox" aria-multiselectable="true">
                  {filteredLanguages.map((language) => {
                    const isSelected = selectedLanguages.includes(language.code)
                    const isPrimary = defaultLanguage === language.code
                    return (
                      <div
                        key={language.code}
                        role="option"
                        aria-selected={isSelected}
                        className={`px-3 py-2.5 rounded-lg cursor-pointer transition-all duration-150 flex items-center gap-3 group ${
                          isSelected
                            ? isPrimary
                              ? 'backdrop-blur-sm'
                              : isDarkMode
                                ? 'bg-white/10'
                                : 'bg-gray-100'
                            : isDarkMode
                              ? 'hover:bg-white/5'
                              : 'hover:bg-gray-50'
                        }`}
                        onClick={() => handleLanguageToggle(language.code)}
                      >
                        <div
                          className={`w-4 h-4 rounded flex items-center justify-center flex-shrink-0 transition-all duration-150 ${
                            isSelected
                              ? isDarkMode
                                ? 'bg-white/20 border border-white/30'
                                : 'bg-black/10 border border-black/20'
                              : isDarkMode
                                ? 'border border-white/20 group-hover:border-white/30'
                                : 'border border-gray-300 group-hover:border-gray-400'
                          }`}
                        >
                          {isSelected && (
                            <CheckIcon className={`w-2.5 h-2.5 ${isDarkMode ? 'text-white' : 'text-gray-700'}`} />
                          )}
                        </div>
                        <div className="flex-1 min-w-0">
                          <div className={`text-xs font-medium ${isDarkMode ? 'text-gray-100' : 'text-gray-900'}`}>
                            {language.name}
                          </div>
                          <div className={`text-[10px] ${isDarkMode ? 'text-gray-500' : 'text-gray-400'}`}>
                            {language.nativeName}
                          </div>
                        </div>
                        {isSelected && !isPrimary && (
                          <button
                            type="button"
                            onClick={(event) => {
                              event.stopPropagation()
                              handleSetPrimary(language.code)
                            }}
                            className={`text-[10px] px-2 py-1 rounded-md transition-all duration-150 opacity-0 group-hover:opacity-100 font-medium ${
                              isDarkMode
                                ? 'bg-white/10 hover:bg-white/15 text-gray-400'
                                : 'bg-gray-100 hover:bg-gray-200 text-gray-500'
                            }`}
                          >
                            Primary
                          </button>
                        )}
                        {isSelected && isPrimary && (
                          <span
                            className={`text-[10px] px-2 py-1 rounded-md font-medium backdrop-blur-sm ${
                              isDarkMode ? 'text-gray-200' : 'text-gray-700'
                            }`}
                            style={
                              isDarkMode
                                ? {
                                    background:
                                      'linear-gradient(-75deg, rgba(140, 150, 170, 0.08), rgba(255, 255, 255, 0.12), rgba(140, 150, 170, 0.08))',
                                    boxShadow:
                                      'inset 0 1px 2px 0 rgba(0, 0, 0, 0.5), inset 0 -1px 1px 0 rgba(255, 255, 255, 0.25)'
                                  }
                                : {
                                    background:
                                      'linear-gradient(-75deg, rgba(230, 245, 255, 0.15), rgba(255, 255, 255, 0.3), rgba(230, 245, 255, 0.15))',
                                    boxShadow:
                                      'inset 0 1px 2px 0 rgba(0, 0, 0, 0.08), inset 0 -1px 1px 0 rgba(255, 255, 255, 0.5)'
                                  }
                            }
                          >
                            Primary
                          </span>
                        )}
                      </div>
                    )
                  })}
                </div>
              )}
            </div>
          </div>
          </div>
        )
        return typeof document !== 'undefined' && document.body
          ? createPortal(selectorModal, document.body)
          : selectorModal
      })()}
    </>
  )
}
