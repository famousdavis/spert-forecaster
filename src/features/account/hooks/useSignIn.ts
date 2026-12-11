// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

'use client'

import { useCallback, useState } from 'react'
import { useAuth } from '@/shared/providers/AuthProvider'
import { cacheTos, isTosCached } from '@/features/auth/lib/tos'
import { signInErrorMessage, type Provider, type Segments } from '@/shared/lib/spert-account'
import { FC_WORDS } from '../lib/words'

export interface SignInControl {
  /** §6.3's words for the last failure, or null. The next attempt clears it. */
  error: Segments | null
  /** The provider whose popup is open (anywhere in this page), or null. */
  busy: Provider | null
  /** Firebase is configured in this build; without it both buttons are disabled (§5). */
  available: boolean
  /** Starts a sign-in: the Terms dialog first when this browser has no current acceptance (§6.1), else the popup. */
  signIn: (provider: Provider) => void
  /** The Terms dialog is open, for this provider. */
  termsOpen: boolean
  acceptTerms: () => void
  cancelTerms: () => void
}

/**
 * The ONE way to start a sign-in (ACCOUNT-CONTRACT §6.1, §6.3, T11). The Account dialog and the invitation banner both
 * use it, so both gate on the Terms the same way and both show `signInErrorMessage` for every failure code, never the
 * raw code. Accepting the Terms stores the acceptance, then opens the popup; Cancel, × and Escape show nothing. A popup
 * that closes or fails forgets the stored acceptance (D22): the AuthProvider's `signIn` does that, so it holds for
 * every caller.
 */
export function useSignIn(): SignInControl {
  const { signIn: popup, signingIn, isFirebaseAvailable } = useAuth()
  const [error, setError] = useState<Segments | null>(null)
  const [termsFor, setTermsFor] = useState<Provider | null>(null)

  const start = useCallback(async (provider: Provider) => {
    setError(null)
    const r = await popup(provider)
    if (!r.ok) setError(signInErrorMessage(r.code, provider, FC_WORDS))
  }, [popup])

  const signIn = useCallback((provider: Provider) => {
    setError(null)
    if (isTosCached()) void start(provider)
    else setTermsFor(provider)
  }, [start])

  const acceptTerms = useCallback(() => {
    const provider = termsFor
    setTermsFor(null)
    if (provider === null) return
    cacheTos()
    void start(provider)
  }, [termsFor, start])

  const cancelTerms = useCallback(() => setTermsFor(null), [])

  return {
    error, busy: signingIn ?? null, available: isFirebaseAvailable, signIn, termsOpen: termsFor !== null, acceptTerms,
    cancelTerms,
  }
}
