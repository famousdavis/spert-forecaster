// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

/**
 * The account's sync, stopped EXPLICITLY by the shared steps (ACCOUNT-CONTRACT §8 step 1). `useCloudSync`'s effect
 * registers its teardown here while it runs; the shared steps call `stopSync()` before any React state changes, so the
 * listeners and the sync bus subscription are gone before the Firestore instance is replaced. The teardown it
 * registers is idempotent: React runs it again when the effect unmounts. One slot.
 */
let stopFn: (() => void) | null = null

export function registerSyncStop(fn: (() => void) | null): void {
  stopFn = fn
}

export function stopSync(): void {
  const fn = stopFn
  stopFn = null
  try {
    fn?.()
  } catch (e) {
    console.error('[spert-account] stopping the sync failed', e)
  }
}
