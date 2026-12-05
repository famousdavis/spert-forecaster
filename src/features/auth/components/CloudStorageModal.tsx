// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

'use client'

import { syncBus } from '@/shared/firebase/sync-bus'
import { useEffect, useCallback, useRef, useState } from 'react'
import { useAuth } from '@/shared/providers/AuthProvider'
import { useStorageMode } from '@/shared/hooks/useStorageMode'
import { useProjectStore } from '@/shared/state/project-store'
import { ConfirmDialog } from '@/shared/components/ConfirmDialog'
import { normalizeDisplayName } from '@/features/auth/lib/display-name'
import { exportWorkspaceBackup } from '@/features/projects/lib/export-backup'
import { useFirstCloudLoadWindow } from '../hooks/useFirstCloudLoadWindow'
import { EXPORT_BACKUP_LABEL, SIGN_OUT_WARNING, SWITCH_TO_LOCAL_WARNING } from '../lib/first-load-warnings'
import { reassignedNotice } from '../lib/migration-notice'
import type { MigrationResult } from '@/shared/firebase/firestore-migration'
import { SignInButtons } from './SignInButtons'
import { UploadConfirmPanel } from './UploadConfirmPanel'
import { modalSurfaceProps } from '@/shared/lib/modal-surface'
import { useDialogFocus } from '@/shared/hooks/useDialogFocus'
import { useScrollLock } from '@/shared/hooks/useScrollLock'

interface CloudStorageModalProps {
  isOpen: boolean
  onClose: () => void
  /**
   * Where focus goes when the window closes (v0.50.4), read at close time. AppShell passes the
   * header's account button AS IT IS THEN: signing in or out here swaps that button for another
   * element, so the one that opened the window can be gone. Without it, focus goes back to what
   * opened the window, if that is still on the page.
   */
  returnFocusTo?: () => HTMLElement | null
}

const sectionHeadingClass = 'text-sm font-semibold text-spert-text dark:text-gray-100 mb-2'
const descriptionClass = 'text-xs text-spert-text-muted dark:text-gray-400'

function CloseIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path
        d="M6 6L18 18M6 18L18 6"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
      />
    </svg>
  )
}

export function CloudStorageModal({ isOpen, onClose, returnFocusTo }: CloudStorageModalProps) {
  const { user, isFirebaseAvailable, signOut } = useAuth()
  const { mode, setMode } = useStorageMode()
  const projects = useProjectStore((s) => s.projects)

  const [showUploadConfirm, setShowUploadConfirm] = useState(false)
  const [showSwitchToLocalConfirm, setShowSwitchToLocalConfirm] = useState(false)
  const [showSignOutConfirm, setShowSignOutConfirm] = useState(false)
  // The agreement shown before a first sign-in, as SignInButtons reports it (v0.50.6).
  const [signInAgreementOpen, setSignInAgreementOpen] = useState(false)
  // v0.54.9 (F1): the projects an upload from this window saved under a new id, named here, where
  // the user started it. Cleared when the window closes.
  const [uploadNotice, setUploadNotice] = useState<string | null>(null)
  // Brief 40: until the first cloud load succeeds, this browser's copy may be
  // the only copy of some work, and both exits here remove it — so they warn
  // first and offer a backup. Outside the window both behave as they always have.
  const beforeFirstCloudLoad = useFirstCloudLoadWindow()
  // v0.50.4 (F6): open, focus goes to the window itself, so its title is read; closed, it goes
  // back to the header's account button (`returnFocusTo`). Before, focus never moved: it stayed
  // behind the window on the button that opened it, and was lost when a sign-out removed that.
  const dialogRef = useRef<HTMLDivElement>(null)
  useDialogFocus(isOpen, () => dialogRef.current, returnFocusTo)

  const isSignedIn = !!user
  const isSignedInLocal = isSignedIn && mode === 'local'
  const isSignedInCloud = isSignedIn && mode === 'cloud'

  // Close handler — also resets transient confirm panels so reopening the
  // modal starts in a clean state. (Avoids a setState-in-effect reset hook.)
  const handleClose = useCallback(() => {
    setShowUploadConfirm(false)
    setShowSwitchToLocalConfirm(false)
    setShowSignOutConfirm(false)
    setUploadNotice(null)
    onClose()
  }, [onClose])

  // A dialog opened over this window owns Escape: a confirmation (switch to local, the sign-out
  // warning) or the sign-in agreement.
  const innerDialogOpen = showSwitchToLocalConfirm || showSignOutConfirm || signInAgreementOpen

  // Escape to close; body scroll lock when open.
  //
  // ⚠️ While a dialog over this window is open, one Escape closes only it: a confirmation since
  // v0.50.2, the sign-in agreement since v0.50.6. Before, this listener closed the window too, in
  // either order with the inner dialog's own document listener. The flag is read from this
  // render's closure, never from a ref: in a browser React re-renders between the two listeners,
  // so a ref would already read "closed" when this one runs second. The closure re-registers this
  // listener on that render, and a listener removed during dispatch is skipped.
  // Skipping an Escape already handled (`defaultPrevented`) is not enough on its own: this
  // listener usually runs FIRST, because the window opens before the dialog over it does, and
  // then nothing has handled the Escape yet.
  const handleKeyDown = useCallback(
    (e: KeyboardEvent) => {
      if (!isOpen || innerDialogOpen) return
      if (e.key === 'Escape') {
        e.preventDefault()
        handleClose()
      }
    },
    [isOpen, innerDialogOpen, handleClose]
  )

  useEffect(() => {
    document.addEventListener('keydown', handleKeyDown)
    return () => document.removeEventListener('keydown', handleKeyDown)
  }, [handleKeyDown])

  // The page does not scroll behind the modal while it is open (the shared counted lock, v0.54.0)
  useScrollLock(isOpen)

  const handleRadioCloud = useCallback(() => {
    if (!user) return
    if (mode === 'cloud') return
    if (projects.length === 0) {
      setMode('cloud')
      return
    }
    setShowUploadConfirm(true)
  }, [user, mode, projects.length, setMode])

  const handleRadioLocal = useCallback(() => {
    if (mode === 'local') return
    setShowSwitchToLocalConfirm(true)
  }, [mode])

  const handleUploadSuccess = useCallback((result: MigrationResult) => {
    setUploadNotice(reassignedNotice(result.reassigned))
    setMode('cloud')
    setShowUploadConfirm(false)
  }, [setMode])

  const handleConfirmSwitchToLocal = useCallback(() => {
    useProjectStore.getState().clearProjectsOnSignOut()
    // Mode switch, not sign-out: the AI pairing and its session survive, and
    // only the uploaded snapshot is removed.
    syncBus.emit({ type: 'ai:session-teardown', reason: 'mode-switch' })
    setMode('local')
    setShowSwitchToLocalConfirm(false)
  }, [setMode])

  const handleSignOut = useCallback(async () => {
    await signOut()
    // AuthProvider cascade handles: cancelPendingSaves, clearProjects,
    // setMode('local'), setUser(null). There is no page reload; the modal
    // must close itself explicitly.
    handleClose()
  }, [signOut, handleClose])

  // The cloud-mode identity card's Sign out: inside the first-load window it
  // warns first (the local-mode card is never inside the window).
  const handleCloudSignOutClick = useCallback(async () => {
    if (beforeFirstCloudLoad) {
      setShowSignOutConfirm(true)
      return
    }
    await handleSignOut()
  }, [beforeFirstCloudLoad, handleSignOut])

  const handleConfirmSignOut = useCallback(() => {
    setShowSignOutConfirm(false)
    void handleSignOut()
  }, [handleSignOut])

  if (!isOpen) return null

  const displayName = normalizeDisplayName(user?.displayName) || user?.email || 'Signed in'

  return (
    <div {...modalSurfaceProps} className="fixed inset-0 z-50 flex items-center justify-center" role="presentation">
      {/* Backdrop */}
      <div
        className="absolute inset-0 bg-black/50"
        onClick={handleClose}
        aria-hidden="true"
      />

      {/* Dialog */}
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="cloud-storage-dialog-title"
        tabIndex={-1}
        className="relative z-10 w-full max-w-[460px] rounded-lg bg-white dark:bg-gray-800 shadow-xl mx-4 max-h-[90vh] overflow-y-auto focus:outline-none"
      >
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-4 border-b border-spert-border dark:border-gray-700">
          <h2
            id="cloud-storage-dialog-title"
            className="text-lg font-semibold text-spert-text dark:text-gray-100"
          >
            Cloud Storage
          </h2>
          <button
            onClick={handleClose}
            aria-label="Close"
            className="text-gray-500 dark:text-gray-400 hover:text-spert-text dark:hover:text-gray-200 cursor-pointer p-1 -mr-1 rounded hover:bg-gray-100 dark:hover:bg-gray-700 transition-colors"
          >
            <CloseIcon />
          </button>
        </div>

        {/* Body */}
        <div className="p-5 space-y-6">
          {!isFirebaseAvailable ? (
            <p className="text-sm text-spert-text-muted dark:text-gray-400">
              Cloud Storage is not available in this environment.
            </p>
          ) : (
            <>
              {/* Storage section */}
              <section>
                <h3 className={sectionHeadingClass}>Storage</h3>
                <div role="radiogroup" aria-label="Storage mode" className="space-y-2">
                  <label
                    className={`flex items-center gap-2 ${isSignedInCloud ? 'cursor-pointer' : ''}`}
                  >
                    <input
                      type="radio"
                      name="cloudModalStorageMode"
                      checked={mode === 'local'}
                      onChange={handleRadioLocal}
                      className="cursor-pointer"
                    />
                    <span className="text-sm text-spert-text dark:text-gray-200">
                      Local (browser only)
                    </span>
                  </label>
                  <label
                    className={`flex items-center gap-2 ${
                      isSignedIn ? 'cursor-pointer' : 'opacity-50 cursor-not-allowed'
                    }`}
                  >
                    <input
                      type="radio"
                      name="cloudModalStorageMode"
                      checked={mode === 'cloud'}
                      onChange={handleRadioCloud}
                      disabled={!isSignedIn}
                      className={isSignedIn ? 'cursor-pointer' : 'cursor-not-allowed'}
                    />
                    <span className="text-sm text-spert-text dark:text-gray-200">
                      Cloud (sync across devices)
                    </span>
                  </label>
                </div>

                {!isSignedIn && (
                  <>
                    <p className={`${descriptionClass} mt-3 mb-3`}>
                      Sign in to enable cloud storage and sharing.
                    </p>
                    <SignInButtons fullLabel onAgreementOpenChange={setSignInAgreementOpen} />
                  </>
                )}

                {isSignedInLocal && user && (
                  <div className="mt-3 space-y-3">
                    <IdentityCard
                      displayName={displayName}
                      email={user.email ?? ''}
                      onSignOut={handleSignOut}
                    />
                    {showUploadConfirm ? (
                      <UploadConfirmPanel
                        uid={user.uid}
                        displayName={user.displayName ?? ''}
                        email={user.email ?? ''}
                        photoURL={user.photoURL ?? null}
                        projectCount={projects.length}
                        onSuccess={handleUploadSuccess}
                        onCancel={() => setShowUploadConfirm(false)}
                      />
                    ) : (
                      <button
                        onClick={handleClose}
                        className="w-full px-3 py-2 text-sm font-medium rounded border border-spert-border dark:border-gray-600 bg-white dark:bg-gray-700 text-spert-text dark:text-gray-100 hover:bg-gray-50 dark:hover:bg-gray-600 transition-colors cursor-pointer"
                      >
                        Keep using local storage
                      </button>
                    )}
                  </div>
                )}

                {isSignedInCloud && user && (
                  <div className="mt-3 space-y-3">
                    <IdentityCard
                      displayName={displayName}
                      email={user.email ?? ''}
                      onSignOut={handleCloudSignOutClick}
                    />
                    {uploadNotice && (
                      <p role="status" className="text-xs text-spert-text dark:text-gray-200">
                        {uploadNotice}
                      </p>
                    )}
                  </div>
                )}
              </section>
            </>
          )}
        </div>
      </div>

      {/* Switch-to-local confirm (dialog-over-dialog) */}
      {beforeFirstCloudLoad ? (
        <ConfirmDialog
          isOpen={showSwitchToLocalConfirm}
          {...SWITCH_TO_LOCAL_WARNING}
          extraAction={{ label: EXPORT_BACKUP_LABEL, onClick: exportWorkspaceBackup }}
          onConfirm={handleConfirmSwitchToLocal}
          onCancel={() => setShowSwitchToLocalConfirm(false)}
          variant="danger"
        />
      ) : (
        <ConfirmDialog
          isOpen={showSwitchToLocalConfirm}
          title="Switch to local storage?"
          message="Any projects created only in cloud mode won't be accessible in local storage. Your cloud data will remain in Firebase but won't sync until you switch back."
          confirmLabel="Switch to Local"
          cancelLabel="Stay in Cloud"
          onConfirm={handleConfirmSwitchToLocal}
          onCancel={() => setShowSwitchToLocalConfirm(false)}
          variant="default"
        />
      )}

      {/* Sign-out warning, inside the first-load window only (dialog-over-dialog) */}
      <ConfirmDialog
        isOpen={showSignOutConfirm}
        {...SIGN_OUT_WARNING}
        extraAction={{ label: EXPORT_BACKUP_LABEL, onClick: exportWorkspaceBackup }}
        onConfirm={handleConfirmSignOut}
        onCancel={() => setShowSignOutConfirm(false)}
        variant="danger"
      />
    </div>
  )
}

interface IdentityCardProps {
  displayName: string
  email: string
  onSignOut: () => void | Promise<void>
}

function IdentityCard({ displayName, email, onSignOut }: IdentityCardProps) {
  const [signingOut, setSigningOut] = useState(false)

  const handleClick = async () => {
    if (signingOut) return
    setSigningOut(true)
    try {
      await onSignOut()
    } finally {
      setSigningOut(false)
    }
  }

  return (
    <div className="flex items-start justify-between gap-3 p-3 rounded-lg bg-gray-50 dark:bg-gray-700/40 border border-spert-border dark:border-gray-700">
      <div className="min-w-0">
        <p className="text-sm font-medium text-spert-text dark:text-gray-100 truncate">
          {displayName}
        </p>
        {email && (
          <p className="text-xs text-spert-text-muted dark:text-gray-400 truncate">{email}</p>
        )}
      </div>
      <button
        onClick={handleClick}
        disabled={signingOut}
        className="shrink-0 text-sm font-medium text-red-600 dark:text-red-400 hover:text-red-700 dark:hover:text-red-300 disabled:opacity-60 disabled:cursor-not-allowed cursor-pointer transition-colors"
      >
        {signingOut ? 'Signing out…' : 'Sign out'}
      </button>
    </div>
  )
}
