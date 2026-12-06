import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { JSX } from 'react'
import { DashboardButton } from '../../components/ui/DashboardButton'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle
} from '../../components/ui/dialog'
import { KeyboardKey } from './KeyTile'
import { PencilIcon } from './icons'
import {
  MAX_SHORTCUT_KEYS,
  detectShortcutPlatform,
  ipcErrorMessage,
  sortDisplayKeys
} from './shortcut-keys'
import { useShortcutKeyCapture } from './useShortcutKeyCapture'

export interface SingleShortcutModalProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  editorId: string
  title: string
  description: string
  currentKeys: string[]
  onSave: (keys: string[]) => Promise<{ success: boolean; errorMessage?: string }>
  registrationError?: string | null
  hideModifierSides?: boolean
  isDarkMode?: boolean
}

/**
 * Single-shortcut capture and edit dialog matching VoiceOS's `SingleShortcutModal`.
 */
export function SingleShortcutModal({
  open,
  onOpenChange,
  editorId,
  title,
  description,
  currentKeys,
  onSave,
  registrationError,
  hideModifierSides = false,
  isDarkMode = true
}: SingleShortcutModalProps): JSX.Element {
  const platform = useMemo(() => detectShortcutPlatform(), [])
  const editorKey = useMemo(() => `single-shortcut-modal:${editorId}`, [editorId])

  const [isEditing, setIsEditing] = useState(false)
  const [saving, setSaving] = useState(false)
  const onOpenChangeRef = useRef(onOpenChange)
  useEffect(() => {
    onOpenChangeRef.current = onOpenChange
  }, [onOpenChange])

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
    active: isEditing,
    platform
  })

  const stopEdit = useCallback((): void => {
    setIsEditing(false)
    stopCaptureSession()
  }, [stopCaptureSession])

  const beginEdit = useCallback((): void => {
    if (!startCaptureSession()) return
    setIsEditing(true)
  }, [startCaptureSession])

  useEffect(() => {
    if (!open && isEditing) {
      stopEdit()
    }
  }, [open, isEditing, stopEdit])

  const handleOpenChange = useCallback(
    (nextOpen: boolean): void => {
      if (!nextOpen) {
        stopEdit()
      }
      onOpenChangeRef.current(nextOpen)
    },
    [stopEdit]
  )

  const save = async (): Promise<void> => {
    if (draftKeys.length === 0 || Boolean(error) || saving) return
    setSaving(true)
    try {
      const result = await onSave(draftKeys)
      if (!result.success) {
        setError(result.errorMessage || 'This key combination is not allowed')
        return
      }
      stopEdit()
    } catch (saveError) {
      setError(ipcErrorMessage(saveError))
    } finally {
      setSaving(false)
    }
  }

  const displayKeys = isEditing ? draftKeys : currentKeys
  const sortedKeys = sortDisplayKeys(displayKeys)

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="sm:max-w-[480px]" isDarkMode={isDarkMode}>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription className={isDarkMode ? 'text-gray-400' : 'text-gray-500'}>
            {description}
          </DialogDescription>
        </DialogHeader>

        <div
          className="rounded-lg p-3"
          style={{
            backgroundColor: isDarkMode ? 'var(--dark-modal-elevated)' : 'rgba(0, 0, 0, 0.03)',
            border: isDarkMode
              ? '1px solid rgba(115, 160, 220, 0.24)'
              : '1px solid rgba(59, 130, 246, 0.3)'
          }}
        >
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2 flex-1 min-h-[35px]">
              {sortedKeys.length > 0 ? (
                sortedKeys.map((keyName, index) => (
                  <KeyboardKey
                    key={`${keyName}-${index}`}
                    keyboardKey={keyName}
                    isDarkMode={isDarkMode}
                    isPressed={isEditing && pressedKeys.includes(keyName)}
                    hideModifierSide={hideModifierSides}
                    style={{ width: '35px', height: '35px' }}
                  />
                ))
              ) : (
                <span className={`text-xs ${isDarkMode ? 'text-gray-400' : 'text-gray-500'}`}>
                  {isEditing ? `Press keys to add (max ${MAX_SHORTCUT_KEYS})` : 'No keys set'}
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
                    onClick={() => void save()}
                    disabled={draftKeys.length === 0 || Boolean(error) || saving}
                    variant="primary"
                    size="sm"
                    isDarkMode={isDarkMode}
                  >
                    Save
                  </DashboardButton>
                </>
              ) : (
                <DashboardButton
                  type="button"
                  onClick={beginEdit}
                  variant="ghost"
                  size="sm"
                  isDarkMode={isDarkMode}
                >
                  <PencilIcon className="w-3.5 h-3.5" />
                  Edit
                </DashboardButton>
              )}
            </div>
          </div>

          {isEditing && (error || temporaryError) && (
            <div role="alert" className="text-red-500 text-xs mt-2 font-medium">
              {temporaryError || error}
            </div>
          )}
          {!isEditing && registrationError ? (
            <div role="alert" className="text-red-500 text-xs mt-2 font-medium">
              {registrationError}
            </div>
          ) : null}
        </div>
      </DialogContent>
    </Dialog>
  )
}
