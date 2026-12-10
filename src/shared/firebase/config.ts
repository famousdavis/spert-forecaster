// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

// Conditional Firebase initialization — only when env vars are present.
// Without env vars, the app operates in local-only mode with zero Firebase code executed.

import { type FirebaseApp, getApps, initializeApp } from 'firebase/app'
import { type Auth, getAuth } from 'firebase/auth'
import { type Firestore, initializeFirestore, memoryLocalCache, terminate } from 'firebase/firestore'
import { type Functions, getFunctions } from 'firebase/functions'

const firebaseConfig = {
  apiKey: process.env.NEXT_PUBLIC_FIREBASE_API_KEY,
  authDomain: process.env.NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN,
  projectId: process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID,
  storageBucket: process.env.NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET,
  messagingSenderId: process.env.NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID,
  appId: process.env.NEXT_PUBLIC_FIREBASE_APP_ID,
}

export const isFirebaseAvailable =
  typeof window !== 'undefined' && !!firebaseConfig.apiKey && !!firebaseConfig.projectId

let app: FirebaseApp | null = null
let db: Firestore | null = null
let auth: Auth | null = null
// Module-level Functions instance. Consumed by `callables.ts` via
// `requireFunctions()` (Lesson 61) — do not call `httpsCallable(functions, ...)`
// directly with a non-null assertion at consumer sites; route through a named
// wrapper in `callables.ts` instead.
let functionsInstance: Functions | null = null

if (isFirebaseAvailable) {
  app = getApps().length === 0 ? initializeApp(firebaseConfig) : getApps()[0]!
  // memoryLocalCache avoids stale IndexedDB cache across security rule deployments
  db = initializeFirestore(app, { localCache: memoryLocalCache() })
  auth = getAuth(app)
  // Region must match the deployed Cloud Function region (us-central1 — see
  // spert-landing-page/functions/src/invitationMailer.tsx).
  functionsInstance = getFunctions(app, 'us-central1')
}

/**
 * Replace the Firestore instance with a new one, then terminate the old (ACCOUNT-CONTRACT §8 step 2, P2; L-21).
 *
 * Why: the web SDK keeps a signed-out person's unsent writes in the instance and would SEND them if that person signed
 * in again in this page (D12; Story Map's R7 M3, measured on the emulator). A terminated instance never sends them.
 *
 * ⚠️ NO GETTER (L-21): `db` is a `let` exported as an ES live binding, so every importer reads the CURRENT instance at
 * the moment of use. Never copy it into a variable held across an `await`.
 *
 * The swap is synchronous: `terminate()` unregisters the old instance from the app before its first await, so the
 * `initializeFirestore` right after it builds a NEW instance. Only then is the old one's shutdown awaited. A write
 * promise of the old instance never settles once it is terminated: nothing may await one after this call (§8.1's
 * bounded flush runs before it). A read in flight rejects (`aborted`).
 */
export async function replaceFirestore(): Promise<void> {
  const old = db
  if (!app || !old) return
  const terminating = terminate(old)
  db = initializeFirestore(app, { localCache: memoryLocalCache() })
  try {
    await terminating
  } catch (e) {
    console.error('[spert-account] ending the Firestore instance failed', e instanceof Error ? e.message : 'unknown')
  }
}

export { app, db, auth, functionsInstance }
