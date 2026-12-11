// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

import { useSyncExternalStore } from 'react'
import { create } from 'zustand'
import { browserSettingsHeld, subscribeBrowserSettingsHeld } from './persistTarget'
import { useSessionStore } from './session-store'

/**
 * The settings the account holds while signed in (ACCOUNT-CONTRACT §3.1; BUILD-SPEC §7; D24 W-Q2, F6): the seven
 * simulation and chart settings, the tile colours and archive (`projectPrefs`), Export Attribution and the project
 * order. Signed out, all of them are this browser's own.
 *
 * Signed in, they are read once per account from the server (`accountSettingsRead.ts`), in their own effect. Until that
 * read succeeds every one of them is shown at its default and is READ-ONLY: each control is disabled, each store setter
 * refuses, and nothing is sent (I12, and the AHP lesson: "empty and read-only from the settle until read"). A failed
 * read is retried on a timer and never clears what is shown.
 *
 * `projectOrder` lives here, in page memory only, never in `spert-settings`: signed out the order is the browser
 * store's own array order (F6).
 */

interface AccountHeldState {
  /** The account whose settings have been read in this session, or null. */
  readFor: string | null
  /** The account's stored project order (F6), or null when it has none (the server's order is shown). */
  projectOrder: string[] | null
}

export const useAccountHeld = create<AccountHeldState>()(() => ({ readFor: null, projectOrder: null }))

function editable(status: string, uid: string | null, readFor: string | null): boolean {
  return status === 'signedOut' || (status === 'signedIn' && uid !== null && readFor === uid)
}

/**
 * True when the account-held settings may be changed: settled signed out (they are this browser's), or signed in once
 * this account's settings have been read. False while restoring, and signed in until the read succeeds.
 */
export function accountHeldEditable(): boolean {
  const s = useSessionStore.getState()
  return editable(s.status, s.uid, useAccountHeld.getState().readFor)
}

/**
 * FX17: settled signed out, but this browser's settings are held (`browserSettingsHeld`, persistTarget.ts): the record
 * awaits its decision, or the store has not read it since. The router would keep only the per-device fields, so the
 * account-held ones wait (the Settings tab shows the waiting body in their place) and their setters refuse.
 */
export function browserSettingsWait(status: string, held: boolean): boolean {
  return status === 'signedOut' && held
}

/** `browserSettingsWait` outside React: the settings store's setters. */
export function browserSettingsWaitNow(): boolean {
  return browserSettingsWait(useSessionStore.getState().status, browserSettingsHeld())
}

/** `browserSettingsWait` for a component, re-rendered by the session and by the held signal. The server renders false. */
export function useBrowserSettingsHeld(): boolean {
  const status = useSessionStore((s) => s.status)
  const held = useSyncExternalStore(subscribeBrowserSettingsHeld, browserSettingsHeld, () => false)
  return browserSettingsWait(status, held)
}

/** `accountHeldEditable()` for a component. */
export function useAccountHeldEditable(): boolean {
  const status = useSessionStore((s) => s.status)
  const uid = useSessionStore((s) => s.uid)
  const readFor = useAccountHeld((s) => s.readFor)
  return editable(status, uid, readFor)
}

/** The stored order of the account signed in now, once read; else null (nothing to apply). */
export function currentAccountOrder(): string[] | null {
  const s = useSessionStore.getState()
  const held = useAccountHeld.getState()
  if (s.status !== 'signedIn' || s.uid === null || held.readFor !== s.uid) return null
  return held.projectOrder
}

export function setAccountOrder(order: string[]): void {
  useAccountHeld.setState({ projectOrder: order })
}

/** Every session end and every new session (`resetInMemory`): nothing read for any account. */
export function forgetAccountHeld(): void {
  useAccountHeld.setState({ readFor: null, projectOrder: null })
}
