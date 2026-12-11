// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

'use client'

import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import { onAuthStateChanged, signOut as firebaseSignOut, type User } from 'firebase/auth'
import { auth } from '@/shared/firebase/config'
import { signInWithGoogle, signInWithMicrosoft } from '@/shared/firebase/auth'
import { claimPendingInvitationsAndNotify } from '@/shared/firebase/claimPendingInvitations'
import { writeUserProfile } from '@/shared/firebase/profileWrites'
import { syncBus } from '@/shared/firebase/sync-bus'
import { clearTosCache } from '@/features/auth/lib/tos'
import type { Provider } from '@/shared/lib/spert-account'
import { awaitsLegacyDecision, hasHint, readOldMode } from '@/features/account/lib/keys'
import { goHome } from '@/features/account/lib/navigation'
import { clearInviteToken, noteInviteTokenAtSettle } from '@/features/account/lib/inviteToken'
import { sessionGeneration } from '@/features/account/lib/sessionEnd'
import { markTouched } from '@/features/account/lib/touched'
import { setPersistTarget } from '@/features/account/lib/persistTarget'
import {
  envFirebaseConfigured, setSession, useAccountStatus, useSessionStore, type AccountStatus,
} from '@/features/account/lib/session-store'
import {
  blurAndCommit, endConnectAi, isPendingCurrentFor, setTosPending, termsCheck, writeAcceptanceRecord,
} from '@/features/account/lib/authSteps'
import { resetInMemory, runSharedSteps, showBrowserStore, unsentNow, writeHint } from '@/features/account/lib/sessionSteps'
import { beginSessionLog } from '@/features/account/lib/sessionLog'
import { useLegacyDecision } from '@/features/account/hooks/useLegacyDecision'
import { useSignedOutSettle } from '@/features/account/hooks/useSignedOutSettle'
import { useSignOutByChoice } from '@/features/account/hooks/useSignOutByChoice'

/*
 * Signing in and out (ACCT26, v0.56.0: ACCOUNT-CONTRACT §6, §8, §9; BUILD-SPEC §8). Signing in means the account (D1):
 * there is no storage mode. The status (`restoring | signedOut | signedIn`) lives in `session-store.ts`; this provider
 * is its only writer. Sign-outs (§8): by choice (flush up to 5 s, then I9's question), started by the app (a changed
 * Terms; a change of person, §6.2), and not started by this page (§8.3). The reason this page signs out is recorded
 * only just before Firebase is told, so a null event before then is a sign-out from elsewhere. Firebase calls the
 * listener with `null` before `signOut` resolves (§8 step 5): every sign-out resets memory before telling it, and the
 * null of a sign-out by choice, which runs outside the chain, is ignored while its shared steps run (`ownSignOutRef`).
 */

export type SignInResult = { ok: true } | { ok: false; code: string; error: unknown }
export interface AccountNotice { kind: 'terms' | 'elsewhere'; held: boolean; lost: boolean }
export interface UnsentQuestion { canKeep: boolean; lost: boolean }

export interface AuthContextValue {
  /** The settled signed-in user; null while restoring and signed out. */
  user: User | null
  status: AccountStatus
  /** `status === 'restoring'`. */
  isLoading: boolean
  isFirebaseAvailable: boolean
  restoreTimedOut: boolean
  retryRestore: () => void
  continueWithoutSigningIn: () => Promise<void>
  /** The popup (the Terms gate is the caller's). D22: a popup that closes or fails forgets the stored acceptance. */
  signIn: (provider: Provider) => Promise<SignInResult>
  signingIn: Provider | null
  setupFailed: boolean
  clearSetupFailed: () => void
  signOutByChoice: () => Promise<'done' | 'unsent'>
  unsent: UnsentQuestion | null
  resolveUnsent: (choice: 'stay' | 'keep' | 'anyway') => Promise<void>
  signingOut: boolean
  notice: AccountNotice | null
  dismissNotice: () => void
  /** §8.1's polite announcement after a sign-out by choice, for the UI's live region. */
  announcement: string | null
  interactiveSignIns: number
  settledByRestoreWithHint: boolean
}

const noop = async () => {}
const AuthContext = createContext<AuthContextValue>({
  user: null, status: 'signedOut', isLoading: false, isFirebaseAvailable: false, restoreTimedOut: false,
  retryRestore: () => {}, continueWithoutSigningIn: noop, signIn: async () => ({ ok: true }), signingIn: null,
  setupFailed: false, clearSetupFailed: () => {}, signOutByChoice: async () => 'done', unsent: null, resolveUnsent: noop,
  signingOut: false, notice: null, dismissNotice: () => {}, announcement: null, interactiveSignIns: 0,
  settledByRestoreWithHint: false,
})

/** The restore wait's bound (§9.1). */
export const RESTORE_TIMEOUT_MS = 8000

const errCode = (err: unknown): string => {
  const c = (err as { code?: unknown } | null)?.code
  return typeof c === 'string' ? c : 'unknown'
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const status = useAccountStatus()
  const [user, setUser] = useState<User | null>(null)
  const [restoreTimedOut, setRestoreTimedOut] = useState(false)
  const [restoreAttempt, setRestoreAttempt] = useState(0)
  const [signingIn, setSigningIn] = useState<Provider | null>(null)
  const [setupFailed, setSetupFailed] = useState(false)
  const [signingOut, setSigningOut] = useState(false)
  const [unsent, setUnsent] = useState<UnsentQuestion | null>(null)
  const [notice, setNotice] = useState<AccountNotice | null>(null)
  const [announcement, setAnnouncement] = useState<string | null>(null)
  const [interactiveSignIns, setInteractiveSignIns] = useState(0)
  const [settledByRestoreWithHint, setSettledByRestoreWithHint] = useState(false)

  /** The last SETTLED user: null before the first settle and after every sign-out. */
  const lastUserRef = useRef<User | null>(null)
  /** Why THIS page ended the session, recorded just before Firebase is told; cleared at the next signed-in settle. */
  const reasonRef = useRef<'choice' | 'terms' | 'elsewhere' | null>(null)
  const popupRef = useRef<Provider | null>(null)
  const popupConsumedRef = useRef(false)
  const pendingInteractiveUidRef = useRef<string | null>(null)
  const continuedWithoutRef = useRef(false)
  /** A sign-out by choice is between its shared steps' start and its own settle: a null event then is its echo. */
  const ownSignOutRef = useRef(false)
  const chainRef = useRef<Promise<void>>(Promise.resolve())
  const hintAtLoadRef = useRef<boolean | null>(null)
  const c16DoneRef = useRef(false)

  const { settleSignedOut, onNullEventBase } = useSignedOutSettle({ lastUserRef, reasonRef, continuedWithoutRef, setUser, setRestoreTimedOut })
  const { runDecision, decideAtContinue } = useLegacyDecision({ reasonRef, continuedWithoutRef })

  const closeQuestion = useCallback(() => {
    setUnsent(null)
    setSigningOut(false)
  }, [])

  /** §8.3: a signed-in → null transition this page did not start. No flush: the session is gone. */
  const signedOutElsewhere = useCallback(async (uid: string): Promise<void> => {
    reasonRef.current = 'elsewhere'
    const held = await runSharedSteps({ uid, hold: unsentNow(), removeHint: true, byChoice: false, signOut: false })
    await settleSignedOut()
    setNotice({ kind: 'elsewhere', held: held.held > 0, lost: held.lost })
    goHome()
  }, [settleSignedOut])

  const onNullEvent = useCallback(async (): Promise<void> => {
    // §8 step 5: the null of this page's own sign-out by choice, while its shared steps still run. The caller settles.
    if (ownSignOutRef.current) return
    closeQuestion()
    const prev = lastUserRef.current
    if (prev && reasonRef.current === null) return signedOutElsewhere(prev.uid)
    await onNullEventBase()
  }, [closeQuestion, signedOutElsewhere, onNullEventBase])

  /**
   * §6.2, a change of person (A → B with no null): A's unsettled writes are held for A, then the shared steps 1–3 and
   * the instance replacement, BEFORE B's first read; the in-memory state is reset (the target stays `'account'`); the
   * Projects tab; the loading state; no notice; A's invite token is dropped. Never step 4 or 5 (they are B's now).
   */
  const changeOfPerson = useCallback(async (prevUid: string): Promise<void> => {
    closeQuestion()
    const hold = unsentNow()
    clearInviteToken()
    await runSharedSteps({ uid: prevUid, hold, removeHint: false, byChoice: false, signOut: false })
    goHome()
    lastUserRef.current = null
    setUser(null)
    setSession('restoring', null)
  }, [closeQuestion])

  /** §8.2: the Terms changed (or the record is missing, with no pending write for this uid). */
  const termsSignOut = useCallback(async (u: User): Promise<void> => {
    const held = await runSharedSteps({
      uid: u.uid, hold: unsentNow(), removeHint: true, byChoice: false, signOut: true,
      beforeSignOut: () => { reasonRef.current = 'terms' },
    })
    await settleSignedOut()
    setNotice({ kind: 'terms', held: held.held > 0, lost: held.lost })
    goHome()
  }, [settleSignedOut])

  /**
   * §6.2, becoming signed in while this page shows this browser's projects (an interactive sign-in, or a late settle
   * with no hint): a focused field commits to the BROWSER store (I12), the Connect AI pairing ends, the target becomes
   * `'account'` (first, so the reset is never persisted over the browser's store), the in-memory state resets, and the
   * Projects tab shows the loading state until the account's list. A restore with the hint runs none of these.
   */
  const becomeSignedInFromBrowser = useCallback(async (): Promise<void> => {
    await blurAndCommit()
    endConnectAi()
    setPersistTarget('account')
    resetInMemory()
    goHome()
  }, [])

  const settleSignedIn = useCallback(async (u: User, interactive: boolean, gen: number): Promise<void> => {
    const previous = useSessionStore.getState().status
    if (previous === 'signedOut') {
      await becomeSignedInFromBrowser()
      if (sessionGeneration() !== gen) return
    } else if (previous === 'restoring' && !interactive && !c16DoneRef.current && readOldMode() === 'local-signed-in') {
      // C-16: a release-day restore of a v0.55.1 "local, signed in" session: its pairing was with this browser's
      // projects, which the account does not show. End it at the first settle.
      c16DoneRef.current = true
      endConnectAi()
    }
    writeHint()
    reasonRef.current = null
    lastUserRef.current = u
    if (interactive) setTosPending(u.uid)
    noteInviteTokenAtSettle()
    claimPendingInvitationsAndNotify(u)
    setUser(u)
    setSession('signedIn', u.uid)
    beginSessionLog(u.uid)
    setRestoreTimedOut(false)
    setNotice(null)
    // §8.1's announcement has been read by now: cleared, so the next sign-out by choice changes the live region again.
    setAnnouncement(null)
    setSettledByRestoreWithHint(!interactive && previous === 'restoring' && hintAtLoadRef.current === true)
    if (interactive) setInteractiveSignIns((n) => n + 1)
    if (isPendingCurrentFor(u.uid)) writeAcceptanceRecord(u, () => setSetupFailed(true))
    void writeUserProfile(u)
  }, [becomeSignedInFromBrowser])

  const handleAuth = useCallback(async (u: User | null, interactive: boolean): Promise<void> => {
    runDecision(u)
    if (!u) return onNullEvent()
    if (continuedWithoutRef.current && !interactive) {
      // "Continue without signing in" (§9.1): a restore that completes afterwards is ended, not shown.
      if (auth) await firebaseSignOut(auth)
      return
    }
    continuedWithoutRef.current = false
    const prev = lastUserRef.current
    if (prev?.uid === u.uid && useSessionStore.getState().status === 'signedIn') return
    if (prev && prev.uid !== u.uid) await changeOfPerson(prev.uid)
    // C1: taken AFTER the change of person, whose shared steps end the previous session.
    const gen = sessionGeneration()
    const terms = await termsCheck(u, interactive, gen)
    if (sessionGeneration() !== gen) return
    if (terms === 'not-current') return termsSignOut(u)
    await settleSignedIn(u, interactive, gen)
  }, [runDecision, onNullEvent, changeOfPerson, termsSignOut, settleSignedIn])

  useEffect(() => {
    if (hintAtLoadRef.current === null) hintAtLoadRef.current = hasHint()
    if (!auth) {
      // No Firebase in the build: this is auth's first report (no user). The stores hydrated before it, while the store
      // awaited the decision (shown empty, unwritten), so the decided store is read again before it is shown (FX4).
      const awaited = awaitsLegacyDecision()
      runDecision(null)
      if (awaited) void showBrowserStore()
      return
    }
    return onAuthStateChanged(auth, (u) => {
      const interactive = u !== null && (popupRef.current !== null || pendingInteractiveUidRef.current === u.uid)
      if (u && popupRef.current !== null) popupConsumedRef.current = true
      pendingInteractiveUidRef.current = null
      chainRef.current = chainRef.current.then(() => handleAuth(u, interactive)).catch((err: unknown) => {
        console.error('[spert-account] auth handling failed:', errCode(err))
      })
      return chainRef.current
    })
  }, [handleAuth, runDecision])

  // §7.2: the projects created or edited in this page while signed out.
  useEffect(() => syncBus.subscribe((e) => {
    if (useSessionStore.getState().status !== 'signedOut') return
    if (e.type === 'project:save') markTouched(e.projectId)
    else if (e.type === 'project:import') e.savedIds.forEach(markTouched)
  }), [])

  // §9.1: the wait with the hint is bounded.
  useEffect(() => {
    if (status !== 'restoring') return
    const t = setTimeout(() => setRestoreTimedOut(true), RESTORE_TIMEOUT_MS)
    return () => clearTimeout(t)
  }, [status, restoreAttempt])

  const retryRestore = useCallback(() => {
    setRestoreTimedOut(false)
    setRestoreAttempt((n) => n + 1)
  }, [])

  const signIn = useCallback(async (provider: Provider): Promise<SignInResult> => {
    setSetupFailed(false)
    popupRef.current = provider
    popupConsumedRef.current = false
    setSigningIn(provider)
    try {
      const signedIn = provider === 'google' ? await signInWithGoogle() : await signInWithMicrosoft()
      if (!popupConsumedRef.current) pendingInteractiveUidRef.current = signedIn.uid
      return { ok: true }
    } catch (error) {
      // D22 (§6.1): a popup that closed or failed forgets the tick, so the next sign-in shows the Terms.
      clearTosCache()
      const code = errCode(error)
      console.info(`[spert-account] sign-in failed: ${code} (${provider})`)
      return { ok: false, code, error }
    } finally {
      popupRef.current = null
      setSigningIn(null)
    }
  }, [])

  const { signOutByChoice, resolveUnsent, continueWithoutSigningIn } = useSignOutByChoice({
    lastUserRef, reasonRef, ownSignOutRef, continuedWithoutRef, decideAtContinue, settleSignedOut, setUnsent, setSigningOut, setAnnouncement,
  })

  return (
    <AuthContext.Provider value={{
      user, status, isLoading: status === 'restoring', isFirebaseAvailable: envFirebaseConfigured(),
      restoreTimedOut, retryRestore, continueWithoutSigningIn, signIn, signingIn, setupFailed,
      clearSetupFailed: () => setSetupFailed(false), signOutByChoice, unsent, resolveUnsent, signingOut, notice,
      dismissNotice: () => setNotice(null), announcement, interactiveSignIns, settledByRestoreWithHint,
    }}>
      {children}
    </AuthContext.Provider>
  )
}

export function useAuth(): AuthContextValue {
  return useContext(AuthContext)
}
