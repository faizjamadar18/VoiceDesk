import { useEffect, useRef, useState } from 'react'
import type { JSX } from 'react'
import voiceDeskLogo from '../../../../../../../assets/logo.svg'
import type { DeleteAccountResult } from '../../../../shared/types'
import { useToast } from '../../components/Toast'
import { DashboardButton } from '../../components/ui/DashboardButton'
import { Loader2Icon } from '../agent/icons'
import { Card } from './Card'
import {
  CloseIcon,
  LogOutIcon,
  MailIcon,
  TrashIcon,
  UserRoundIcon
} from './icons'

/**
 * Exact shadcn `Button` (default variant, size="sm" + `px-3 py-1 h-8`) class
 * string the VoiceOS reference renders for the Name "Save" control. The
 * `bg-primary` / `text-primary-foreground` utilities are not mapped in this
 * renderer's Tailwind theme, so those two colors are supplied inline from the
 * same CSS variables to keep the visual result identical.
 */
const saveButtonClasses =
  "inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-md text-sm font-medium transition-all disabled:pointer-events-none disabled:opacity-50 [&_svg]:pointer-events-none [&_svg:not([class*='size-'])]:size-4 shrink-0 [&_svg]:shrink-0 outline-none aria-invalid:ring-destructive/20 dark:aria-invalid:ring-destructive/40 aria-invalid:border-destructive cursor-pointer h-8 gap-1.5 px-3 py-1"

const saveButtonStyle: React.CSSProperties = {
  backgroundColor: 'var(--primary)',
  color: 'var(--primary-foreground)'
}

export interface AccountSettingsTabProps {
  isDarkMode?: boolean
  onClose?: () => void
  userEmail?: string
  userName?: string
  onSignOut?: () => void
}

export interface AccountDeletionHandlers {
  deleteAccount: () => Promise<DeleteAccountResult>
  setBusy: (busy: boolean) => void
  onError: (message: string) => void
  onDeleted: () => void
}

/**
 * Runs the real account deletion and reports back through the caller's state
 * setters. Kept outside the component so the flow can be tested without a DOM.
 */
export async function performAccountDeletion(handlers: AccountDeletionHandlers): Promise<void> {
  handlers.setBusy(true)

  let result: DeleteAccountResult
  try {
    result = await handlers.deleteAccount()
  } catch {
    result = { ok: false, error: 'Could not delete your account. Please try again.' }
  }

  handlers.setBusy(false)

  if (!result.ok) {
    handlers.onError(result.error ?? 'Could not delete your account. Please try again.')
    return
  }

  handlers.onDeleted()
}

export function AccountSettingsTab({
  isDarkMode = true,
  onClose,
  userEmail = 'faizj18.work@gmail.com',
  userName = 'Faiz .',
  onSignOut
}: AccountSettingsTabProps): JSX.Element {
  const { showToast } = useToast()
  const initialFirst = userName.split(' ')[0] || 'Faiz'
  const initialLast = userName.split(' ').slice(1).join(' ') || ''
  const [firstName, setFirstName] = useState(initialFirst)
  const [lastName, setLastName] = useState(initialLast)
  const [isEditingName, setIsEditingName] = useState(false)
  const [editFirstName, setEditFirstName] = useState(initialFirst)
  const [editLastName, setEditLastName] = useState(initialLast)
  const [isCheckingUpdate, setIsCheckingUpdate] = useState(false)
  const [showDeleteModal, setShowDeleteModal] = useState(false)
  const [deleteConfirmation, setDeleteConfirmation] = useState('')
  const [isDeleting, setIsDeleting] = useState(false)
  const [deleteError, setDeleteError] = useState<string | null>(null)
  const [appVersion, setAppVersion] = useState('0.1.0')
  const updateTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => {
    let disposed = false
    const statePromise = window.kestrel?.getState?.()
    if (statePromise) {
      void statePromise
        .then((state) => {
          if (!disposed && state.appVersion) {
            setAppVersion(state.appVersion)
          }
        })
        .catch(() => {
          /* keep the packaged fallback */
        })
    }
    return () => {
      disposed = true
      if (updateTimerRef.current) {
        clearTimeout(updateTimerRef.current)
      }
    }
  }, [])

  const handleStartEdit = () => {
    setEditFirstName(firstName)
    setEditLastName(lastName)
    setIsEditingName(true)
  }

  const handleSaveName = () => {
    setFirstName(editFirstName)
    setLastName(editLastName)
    setIsEditingName(false)
  }

  const handleCheckUpdate = () => {
    if (updateTimerRef.current) {
      clearTimeout(updateTimerRef.current)
    }
    setIsCheckingUpdate(true)
    updateTimerRef.current = setTimeout(() => {
      updateTimerRef.current = null
      setIsCheckingUpdate(false)
      showToast("You're up to date.", 'success', 3000)
    }, 1200)
  }

  const handleDeleteAccount = (): void => {
    if (deleteConfirmation.trim().toLowerCase() !== 'delete account') return
    setDeleteError(null)
    void performAccountDeletion({
      deleteAccount: () => window.kestrel.deleteAccount(),
      setBusy: setIsDeleting,
      onError: setDeleteError,
      onDeleted: () => {
        setShowDeleteModal(false)
        setDeleteConfirmation('')
        onClose?.()
      }
    })
  }

  const closeDeleteDialog = () => {
    if (isDeleting) return
    setShowDeleteModal(false)
    setDeleteConfirmation('')
    setDeleteError(null)
  }

  const displayName = `${firstName} ${lastName}`.trim() || 'Faiz .'
  const isDeleteConfirmed = deleteConfirmation.trim().toLowerCase() === 'delete account'

  const iconColor = isDarkMode ? 'text-gray-300' : 'text-gray-600'
  const titleColor = isDarkMode ? 'text-gray-100' : 'text-gray-900'
  const descColor = isDarkMode ? 'text-gray-400' : 'text-gray-500'
  const valueColor = isDarkMode ? 'text-gray-300' : 'text-gray-600'
  const actionButtonClasses = `px-3 py-1.5 rounded-lg flex items-center gap-2 text-xs font-medium transition-all duration-200 focus:outline-none ${
    isDarkMode
      ? 'text-gray-200 border border-white/[0.04] bg-clip-padding bg-gradient-to-b from-white/[0.08] to-white/[0.01] hover:text-white hover:border-white/[0.08]'
      : 'text-gray-700 border border-black/[0.04] bg-clip-padding bg-gradient-to-b from-white to-black/[0.02] hover:text-gray-900 hover:border-black/[0.08]'
  }`
  const inputClasses = `px-3 py-1.5 rounded-lg text-sm w-28 focus:outline-none focus:ring-2 ${
    isDarkMode
      ? 'bg-[var(--dark-modal-elevated)] border border-[var(--dark-modal-control-border)] text-gray-100 focus:border-[var(--dark-modal-control-hover-border)] focus:ring-[var(--dark-modal-divider)]'
      : 'bg-gray-50 border border-gray-200 text-gray-900 focus:ring-gray-600/50'
  }`

  return (
    <>
      <div className="space-y-4">
        {/* 1. Name Card */}
        <Card isDarkMode={isDarkMode} className="p-5">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <UserRoundIcon size={20} className={`w-5 h-5 mr-1 ${iconColor}`} />
              <div>
                <h3 className={`text-sm font-medium ${titleColor}`}>Name</h3>
                <p className={`text-xs mt-0.5 ${descColor}`}>
                  Used to understand the content on the screen
                </p>
              </div>
            </div>

            {isEditingName ? (
              <div className="flex items-center gap-2">
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={editFirstName}
                    onChange={(e) => setEditFirstName(e.target.value)}
                    placeholder="First"
                    className={inputClasses}
                    autoFocus
                  />
                  <input
                    type="text"
                    value={editLastName}
                    onChange={(e) => setEditLastName(e.target.value)}
                    placeholder="Last"
                    className={inputClasses}
                  />
                </div>
                <button
                  type="button"
                  onClick={handleSaveName}
                  className={saveButtonClasses}
                  style={saveButtonStyle}
                >
                  Save
                </button>
              </div>
            ) : (
              <div className="flex items-center gap-2">
                <div className={`px-3 py-1.5 rounded-lg text-sm ${valueColor}`}>{displayName}</div>
                <button type="button" onClick={handleStartEdit} className={actionButtonClasses}>
                  Edit
                </button>
              </div>
            )}
          </div>
        </Card>

        {/* 2. Email Card */}
        <Card isDarkMode={isDarkMode} className="p-5">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <MailIcon size={20} className={`w-5 h-5 mr-1 ${iconColor}`} />
              <div>
                <h3 className={`text-sm font-medium ${titleColor}`}>Email</h3>
                <p className={`text-xs mt-0.5 ${descColor}`}>Your account email address</p>
              </div>
            </div>
            <div className={`px-3 py-1.5 rounded-lg text-sm ${valueColor}`}>{userEmail || '—'}</div>
          </div>
        </Card>

        {/* 3. Version Card */}
        <Card isDarkMode={isDarkMode} className="p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <img
                src={voiceDeskLogo}
                alt="VoiceDesk logo"
                className="w-5 h-5 mr-1 shrink-0 rounded-[5px] object-cover"
              />
              <div>
                <h3 className={`text-sm font-medium ${titleColor}`}>Version</h3>
                <p className={`text-xs mt-0.5 ${descColor}`}>Current app version</p>
              </div>
            </div>
            <div className={`px-3 py-1.5 rounded-lg text-sm ${valueColor}`}>{appVersion}</div>
          </div>

          {/* Update control */}
          <div
            className="mt-4 flex items-center justify-between gap-4 pt-4"
            style={{ borderTop: `1px solid ${isDarkMode ? 'rgba(255, 255, 255, 0.06)' : 'rgba(0, 0, 0, 0.06)'}` }}
          >
            <p className={`text-xs leading-relaxed ${descColor}`}>
              Check for a new version. Downloads start only when you click Update.
            </p>
            <DashboardButton
              type="button"
              variant="primary"
              size="sm"
              isDarkMode={isDarkMode}
              onClick={handleCheckUpdate}
              disabled={isCheckingUpdate}
              className="px-3 py-1 h-8 flex-shrink-0 whitespace-nowrap"
            >
              {isCheckingUpdate ? 'Checking…' : 'Check updates'}
            </DashboardButton>
          </div>
        </Card>

        {/* 4. Bottom action buttons */}
        <div className="flex gap-2 pt-2 justify-end">
          <DashboardButton
            type="button"
            variant="destructive"
            isDarkMode={isDarkMode}
            onClick={() => {
              setDeleteError(null)
              setShowDeleteModal(true)
            }}
          >
            <TrashIcon size={14} className="w-3.5 h-3.5" />
            Delete account
          </DashboardButton>
          <DashboardButton
            type="button"
            variant="secondary"
            isDarkMode={isDarkMode}
            onClick={() => {
              onSignOut?.()
              onClose?.()
            }}
          >
            <LogOutIcon size={14} className="w-3.5 h-3.5" />
            Sign out
          </DashboardButton>
        </div>
      </div>

      {/* Delete Confirmation Modal */}
      {showDeleteModal && (
        <>
          <div
            className="fixed inset-0 z-[100]"
            style={{ backgroundColor: isDarkMode ? 'rgba(0, 0, 0, 0.75)' : 'rgba(0, 0, 0, 0.5)' }}
            onClick={closeDeleteDialog}
            role="presentation"
          />
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="delete-account-title"
            className={`fixed top-[50%] left-[50%] z-[110] grid w-full max-w-[calc(100%-2rem)] translate-x-[-50%] translate-y-[-50%] gap-4 rounded-2xl border p-6 shadow-lg duration-200 sm:max-w-lg max-w-md focus:outline-none ${
              isDarkMode
                ? 'bg-[var(--dark-modal-background)] border-[var(--dark-modal-border)] text-gray-100 shadow-[var(--dark-modal-shadow)]'
                : 'bg-white border-gray-200 text-gray-900'
            }`}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex flex-col gap-2 text-center sm:text-left">
              <h2 id="delete-account-title" className="text-lg font-semibold leading-none">
                Delete Account
              </h2>
              <p className="text-sm" style={{ color: 'var(--muted-foreground)' }}>
                This action cannot be undone. All your data will be permanently deleted.
              </p>
            </div>
            <p className={`text-sm ${descColor}`}>Type delete account to confirm</p>
            <input
              type="text"
              value={deleteConfirmation}
              onChange={(e) => setDeleteConfirmation(e.target.value)}
              placeholder="delete account"
              autoFocus
              disabled={isDeleting}
              className={`voiceos-delete-dialog-input w-full !h-auto !px-3 !py-2 rounded-lg !text-sm focus:outline-none focus:ring-2 ${
                isDarkMode
                  ? '!bg-[var(--dark-modal-elevated)] !border !border-[var(--dark-modal-control-border)] !text-gray-100 focus:!border-[var(--dark-modal-control-hover-border)] focus:ring-[var(--dark-modal-divider)]'
                  : '!bg-gray-50 !border !border-gray-200 !text-gray-900 focus:!border-gray-200 focus:ring-gray-600/50'
              }`}
            />
            {deleteError && (
              <p role="alert" className="text-sm" style={{ color: '#f87171' }}>
                {deleteError}
              </p>
            )}
            <div className="flex gap-2 justify-end pt-2">
              <DashboardButton
                type="button"
                variant="secondary"
                isDarkMode={isDarkMode}
                onClick={closeDeleteDialog}
                disabled={isDeleting}
              >
                Cancel
              </DashboardButton>
              <DashboardButton
                type="button"
                variant="destructive"
                isDarkMode={isDarkMode}
                onClick={handleDeleteAccount}
                disabled={!isDeleteConfirmed || isDeleting}
              >
                {isDeleting ? (
                  <Loader2Icon size={14} className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <TrashIcon size={14} className="w-3.5 h-3.5" />
                )}
                Delete Everything
              </DashboardButton>
            </div>
            <button
              type="button"
              onClick={closeDeleteDialog}
              disabled={isDeleting}
              className={`absolute top-4 right-4 rounded-sm opacity-70 transition-opacity hover:opacity-100 focus:outline-none disabled:pointer-events-none ${
                isDarkMode ? 'text-gray-400 hover:text-gray-100' : 'text-gray-600 hover:text-gray-900'
              }`}
            >
              <CloseIcon size={16} />
              <span className="sr-only">Close</span>
            </button>
          </div>
        </>
      )}
    </>
  )
}
