import { useCallback, useEffect, useMemo, useState } from 'react'
import type { JSX } from 'react'
import { DEFAULT_DICTATION_HOTKEY, DEFAULT_HOTKEY } from '../../../../shared/types'
import { PlusIcon } from '../../components/dashboard-icons'
import { DashboardButton } from '../../components/ui/DashboardButton'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle
} from '../../components/ui/dialog'
import { useSystemTheme } from '../../context/ThemeContext'
import { KeyboardKey } from './KeyTile'
import { TrashIcon } from './icons'
import {
  MAX_SHORTCUTS_PER_MODE,
  MAX_SHORTCUT_KEYS,
  type ShortcutMode,
  acceleratorToDisplayKeys,
  detectShortcutPlatform,
  ipcErrorMessage,
  sortDisplayKeys,
  validateShortcutKeys
} from './shortcut-keys'
import { useShortcutKeyCapture } from './useShortcutKeyCapture'

export interface TriggerKeyModalProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  mode: ShortcutMode
  title: string
  description: string
  shortcuts: string[]
  otherModeShortcuts?: string[]
  handsFreeHotkey?: string
  onSaveShortcuts: (shortcuts: string[]) => Promise<void>
  isDarkMode?: boolean
}

export function TriggerKeyModal({
  open,
  onOpenChange,
  mode,
  title,
  description,
  shortcuts,
  otherModeShortcuts = [],
  handsFreeHotkey,
  onSaveShortcuts,
  isDarkMode: isDarkModeProp
}: TriggerKeyModalProps): JSX.Element {
  const { isDarkMode: systemIsDarkMode } = useSystemTheme()
  const isDarkMode = isDarkModeProp ?? systemIsDarkMode
  const platform = useMemo(() => detectShortcutPlatform(), [])
  const editorKey = useMemo(() => `trigger-key-modal:${mode}`, [mode])

  const [editingIndex, setEditingIndex] = useState<number | null>(null)
  const [isNewShortcut, setIsNewShortcut] = useState(false)
  const [modalError, setModalError] = useState('')
  const [saving, setSaving] = useState(false)

  const {
    draftKeys,
    pressedKeys,
    error,
    setError,
    temporaryError,
    startCaptureSession,
    stopCaptureSession
  } = useShortcutKeyCapture({
    editorKey,
    active: editingIndex !== null,
    platform
  })

  const stopEdit = useCallback((): void => {
    setEditingIndex(null)
    setIsNewShortcut(false)
    stopCaptureSession()
  }, [stopCaptureSession])

  const beginEdit = useCallback(
    (index: number, isNew = false): void => {
      if (!startCaptureSession()) return
      setEditingIndex(index)
      setIsNewShortcut(isNew)
      setModalError('')
    },
    [startCaptureSession]
  )

  useEffect(() => {
    if (!open && editingIndex !== null) {
      stopEdit()
    }
  }, [open, editingIndex, stopEdit])

  useEffect(() => {
    if (!open) {
      setModalError('')
    }
  }, [open])

  const saveEdit = async (): Promise<void> => {
    if (editingIndex === null || draftKeys.length === 0 || Boolean(error) || saving) return

    const validation = validateShortcutKeys(draftKeys, {
      mode,
      sameModeHotkeys: shortcuts,
      otherModeHotkeys: otherModeShortcuts,
      handsFreeHotkey,
      editingIndex: isNewShortcut ? undefined : editingIndex,
      platform
    })
    if (!validation.ok) {
      setError(validation.error)
      return
    }

    const nextShortcuts = isNewShortcut
      ? [...shortcuts, validation.accelerator]
      : shortcuts.map((item, idx) => (idx === editingIndex ? validation.accelerator : item))

    setSaving(true)
    setError('')
    try {
      await onSaveShortcuts(nextShortcuts)
      stopEdit()
    } catch (saveError) {
      setError(ipcErrorMessage(saveError))
    } finally {
      setSaving(false)
    }
  }

  const handleAddNew = (): void => {
    if (editingIndex !== null || saving || shortcuts.length >= MAX_SHORTCUTS_PER_MODE) return
    beginEdit(shortcuts.length, true)
  }

  const handleDelete = async (index: number): Promise<void> => {
    if (editingIndex !== null || saving || shortcuts.length <= 1) return
    const nextShortcuts = shortcuts.filter((_, idx) => idx !== index)
    setSaving(true)
    setModalError('')
    try {
      await onSaveShortcuts(nextShortcuts)
    } catch (deleteError) {
      setModalError(ipcErrorMessage(deleteError))
    } finally {
      setSaving(false)
    }
  }

  const handleResetToDefault = async (): Promise<void> => {
    if (editingIndex !== null || saving) return
    const defaultHotkey = mode === 'agent' ? DEFAULT_HOTKEY : DEFAULT_DICTATION_HOTKEY
    const validation = validateShortcutKeys(acceleratorToDisplayKeys(defaultHotkey), {
      mode,
      otherModeHotkeys: otherModeShortcuts,
      handsFreeHotkey,
      platform
    })
    if (!validation.ok) {
      setModalError(validation.error)
      return
    }

    setSaving(true)
    setModalError('')
    try {
      await onSaveShortcuts([defaultHotkey])
    } catch (resetError) {
      setModalError(ipcErrorMessage(resetError))
    } finally {
      setSaving(false)
    }
  }

  const handleOpenChange = (newOpen: boolean): void => {
    if (!newOpen) {
      if (editingIndex !== null) {
        stopEdit()
      }
      setModalError('')
    }
    onOpenChange(newOpen)
  }

  const rows = useMemo(() => {
    const base = shortcuts.map((accelerator, index) => ({
      key: `${index}-${accelerator}`,
      index,
      accelerator,
      isNew: false
    }))
    if (isNewShortcut && editingIndex !== null) {
      base.push({
        key: `new-${editingIndex}`,
        index: editingIndex,
        accelerator: '',
        isNew: true
      })
    }
    return base
  }, [shortcuts, isNewShortcut, editingIndex])

  const isAtLimit = rows.length >= MAX_SHORTCUTS_PER_MODE

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="sm:max-w-[480px]" isDarkMode={isDarkMode}>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription className={isDarkMode ? 'text-gray-400' : 'text-gray-500'}>
            {description}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-3">
          {rows.map((row) => {
            const isEditing = editingIndex === row.index
            const displayKeys = isEditing ? draftKeys : acceleratorToDisplayKeys(row.accelerator)
            const sorted = sortDisplayKeys(displayKeys)

            return (
              <div
                key={row.key}
                className="rounded-lg p-3"
                style={{
                  backgroundColor: isDarkMode
                    ? 'var(--dark-modal-elevated)'
                    : 'rgba(0, 0, 0, 0.03)',
                  border: isEditing
                    ? isDarkMode
                      ? '1px solid rgba(115, 160, 220, 0.24)'
                      : '1px solid rgba(59, 130, 246, 0.3)'
                    : isDarkMode
                      ? '1px solid var(--dark-modal-control-border)'
                      : '1px solid rgba(0, 0, 0, 0.06)'
                }}
              >
                <div className="flex items-center justify-between gap-3">
                  <div className="flex items-center gap-2 flex-1 min-h-[35px]">
                    {sorted.length > 0 ? (
                      sorted.map((keyName, idx) => (
                        <KeyboardKey
                          key={`${keyName}-${idx}`}
                          keyboardKey={keyName}
                          isDarkMode={isDarkMode}
                          isPressed={isEditing && pressedKeys.includes(keyName)}
                          style={{ width: '35px', height: '35px' }}
                        />
                      ))
                    ) : (
                      <span
                        className={`text-xs ${isDarkMode ? 'text-gray-400' : 'text-gray-500'}`}
                      >
                        {isEditing
                          ? `Press keys to add (max ${MAX_SHORTCUT_KEYS})`
                          : 'No keys set'}
                      </span>
                    )}
                  </div>

                  <div className="flex items-center gap-2">
                    {isEditing ? (
                      <>
                        <DashboardButton
                          type="button"
                          onClick={stopEdit}
                          disabled={saving}
                          variant="ghost"
                          size="sm"
                          isDarkMode={isDarkMode}
                        >
                          Cancel
                        </DashboardButton>
                        <DashboardButton
                          type="button"
                          onClick={() => void saveEdit()}
                          disabled={draftKeys.length === 0 || Boolean(error) || saving}
                          variant="primary"
                          size="sm"
                          isDarkMode={isDarkMode}
                        >
                          Save
                        </DashboardButton>
                      </>
                    ) : (
                      <>
                        <DashboardButton
                          type="button"
                          onClick={() => beginEdit(row.index)}
                          disabled={editingIndex !== null || saving}
                          variant="ghost"
                          size="sm"
                          isDarkMode={isDarkMode}
                        >
                          Edit
                        </DashboardButton>
                        {shortcuts.length > 1 && (
                          <DashboardButton
                            type="button"
                            onClick={() => void handleDelete(row.index)}
                            disabled={editingIndex !== null || saving}
                            variant="ghost"
                            size="sm"
                            isDarkMode={isDarkMode}
                            className="p-1.5"
                            aria-label={`Delete shortcut ${row.index + 1}`}
                          >
                            <TrashIcon className="w-3.5 h-3.5" />
                          </DashboardButton>
                        )}
                      </>
                    )}
                  </div>
                </div>

                {isEditing && (error || temporaryError) && (
                  <div role="alert" className="text-red-500 text-xs mt-2 font-medium">
                    {temporaryError || error}
                  </div>
                )}
              </div>
            )
          })}
        </div>

        {modalError && (
          <div role="alert" className="text-red-500 text-xs font-medium">
            {modalError}
          </div>
        )}

        <div className="flex items-center justify-between">
          {!isAtLimit ? (
            <DashboardButton
              type="button"
              onClick={handleAddNew}
              disabled={editingIndex !== null || saving}
              variant="ghost"
              size="sm"
              isDarkMode={isDarkMode}
              className="w-fit"
            >
              <PlusIcon className="w-3.5 h-3.5" />
              Add shortcut
            </DashboardButton>
          ) : (
            <span />
          )}

          <DashboardButton
            type="button"
            onClick={() => void handleResetToDefault()}
            disabled={editingIndex !== null || saving}
            variant="ghost"
            size="sm"
            isDarkMode={isDarkMode}
            className="w-fit"
          >
            Reset to default
          </DashboardButton>
        </div>
      </DialogContent>
    </Dialog>
  )
}
