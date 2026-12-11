// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

/**
 * The collection screen (ACCOUNT-CONTRACT §6.2 step 3, §8 step 6): the Projects tab on `/`. The app shell holds the
 * active tab in state, so it registers how to get there; the account's steps call `goHome()` outside React. One slot.
 */
let goHomeFn: (() => void) | null = null

export function setGoHome(fn: (() => void) | null): void {
  goHomeFn = fn
}

export function goHome(): void {
  try {
    goHomeFn?.()
  } catch (e) {
    console.error('[spert-account] going to the Projects tab failed', e)
  }
}
