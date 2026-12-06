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
        <Card isDarkMode={isDarkMode} className="voiceos-account-card">
          <div className="voiceos-account-row">
            <div className="voiceos-account-left">
              <span className="voiceos-account-icon" aria-hidden="true">
                <MailIcon size={20} />
              </span>
              <div className="voiceos-account-labels">
                <h3 className="voiceos-account-title">Email</h3>
                <p className="voiceos-account-desc">Your account email address</p>
              </div>
            </div>
            <div className="voiceos-account-right">
              <div className="voiceos-account-val">{userEmail}</div>
            </div>
          </div>
        </Card>

        {/* 3. Version Card */}
        <Card isDarkMode={isDarkMode} className="voiceos-account-card">
          {/* Row 1: Version Info */}
          <div className="voiceos-account-row">
            <div className="voiceos-account-left">
              <span className="voiceos-account-icon" aria-hidden="true">
                <VoOutlineIcon size={20} />
              </span>
              <div className="voiceos-account-labels">
                <h3 className="voiceos-account-title">Version</h3>
                <p className="voiceos-account-desc">Current app version</p>
              </div>
            </div>
            <div className="voiceos-account-right">
              <div className="voiceos-account-val">0.1.40</div>
              <button
                type="button"
                onClick={() => window.open('https://voiceos.com/changelog', '_blank')}
                className="voiceos-account-btn"
              >
                <span>What's New</span>
                <ExternalLinkIcon size={12} style={{ opacity: 0.7 }} />
              </button>
            </div>
          </div>

          {/* Row 2: Update Control */}
          <div className="voiceos-account-update-row">
            <p className="voiceos-account-update-desc">
              Check for a new version. Downloads start only when you click Update.
            </p>
            <button
              type="button"
              onClick={handleCheckUpdate}
              disabled={isCheckingUpdate}
              className="voiceos-account-update-btn"
            >
              {isCheckingUpdate ? 'Checking…' : 'Check updates'}
            </button>
          </div>
        </Card>

        {/* 4. Bottom action buttons */}
        <div className="voiceos-account-footer">
          <button
            type="button"
            onClick={() => {
              setDeleteError(null)
              setShowDeleteModal(true)
            }}
            className="voiceos-account-delete-btn"
          >
            <TrashIcon size={14} />
            <span>Delete account</span>
          </button>
          <button
            type="button"
            onClick={() => {
              onSignOut?.()
              onClose?.()
            }}
            className="voiceos-account-signout-btn"
          >
            <LogOutIcon size={14} />
            <span>Sign out</span>
          </button>
        </div>
      </div>

      {/* Delete Confirmation Modal */}
      {showDeleteModal && (
        <div
          className="voiceos-delete-dialog-overlay"
          onClick={() => !isDeleting && setShowDeleteModal(false)}
          role="dialog"
          aria-modal="true"
          aria-labelledby="delete-account-title"
        >
          <div
            className="voiceos-delete-dialog"
            onClick={(e) => e.stopPropagation()}
          >
            <h3 id="delete-account-title" className="voiceos-delete-dialog-title">
              Delete Account
            </h3>
            <p className="voiceos-delete-dialog-warning">
              This action cannot be undone. All your data will be permanently deleted.
            </p>
            <p className="voiceos-delete-dialog-prompt">
              Type <strong>delete account</strong> to confirm
            </p>
            <input
              type="text"
              value={deleteConfirmation}
              onChange={(e) => setDeleteConfirmation(e.target.value)}
              placeholder="delete account"
              className="voiceos-delete-dialog-input"
              autoFocus
            />
            {deleteError && (
              <p
                className="voiceos-delete-dialog-warning"
                style={{ color: '#f87171' }}
                role="alert"
              >
                {deleteError}
              </p>
            )}
            <div className="voiceos-delete-dialog-actions">
              <button
                type="button"
                onClick={() => {
                  setShowDeleteModal(false)
                  setDeleteConfirmation('')
                  setDeleteError(null)
                }}
                disabled={isDeleting}
                className="voiceos-account-btn"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleDeleteAccount}
                disabled={!isDeleteConfirmed || isDeleting}
                className="voiceos-delete-confirm-btn"
              >
                {isDeleting ? 'Deleting…' : 'Delete Everything'}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  )
}
