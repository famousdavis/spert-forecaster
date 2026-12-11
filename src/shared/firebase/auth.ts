// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

// Firebase Authentication helpers — Google and Microsoft OAuth.
//
// Popup only. There is deliberately no signInWithRedirect fallback (removed in
// v0.50.10): the redirect flow reads its result through a hidden iframe on the
// authDomain (spert-suite.firebaseapp.com), a different site from the app, and
// browsers that partition third-party storage give that iframe an empty storage
// area. The user came back signed out, with no error. Every popup error reaches the caller,
// which shows the account module's `signInErrorMessage` for it (ACCOUNT-CONTRACT §6.3,
// `features/account/hooks/useSignIn.ts`).
//
// No sign-out here (FX1, v0.56.0): Firebase `signOut` is called only by the account module's shared steps
// (`features/account/lib/sessionSteps.ts`, ACCOUNT-CONTRACT §8 step 5, after the in-memory reset) and by the provider
// when it ends a restore after "Continue without signing in".

import {
  GoogleAuthProvider,
  OAuthProvider,
  signInWithPopup,
  type User,
} from 'firebase/auth'
import { auth } from './config'

export async function signInWithGoogle(): Promise<User> {
  if (!auth) throw new Error('Firebase not available')
  const provider = new GoogleAuthProvider()
  provider.addScope('openid')
  provider.addScope('profile')
  provider.addScope('email')
  // ACCT26 §6.2: both providers show the account chooser, so a browser still signed in to someone else asks.
  provider.setCustomParameters({ prompt: 'select_account' })
  const result = await signInWithPopup(auth, provider)
  return result.user
}

export async function signInWithMicrosoft(): Promise<User> {
  if (!auth) throw new Error('Firebase not available')
  const provider = new OAuthProvider('microsoft.com')
  provider.setCustomParameters({ prompt: 'select_account' })
  const result = await signInWithPopup(auth, provider)
  return result.user
}

