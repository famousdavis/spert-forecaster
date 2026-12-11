// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

'use client'

import { useEffect } from 'react'
import { useAccountHeld } from '../lib/accountHeld'
import { readAccountSettings } from '../lib/accountSettingsRead'
import { currentSessionEnd } from '../lib/sessionEnd'

/** Waits between attempts at the account's settings read after a failure; the last value repeats. */
export const SETTINGS_READ_RETRY_MS = [2000, 4000, 8000, 16000, 30000] as const

/**
 * The account's settings read, in its own effect (ACCT26 BUILD-SPEC §7): once per account per session, from the
 * server. A failure is retried on a timer with no click, and clears nothing; until a read succeeds the account-held
 * settings stay at their defaults and read-only (`accountHeld.ts`). `uid` is the settled signed-in uid, else null.
 */
export function useAccountSettingsRead(uid: string | null): void {
  useEffect(() => {
    if (!uid || useAccountHeld.getState().readFor === uid) return
    let cancelled = false
    let timer: ReturnType<typeof setTimeout> | undefined
    const end = currentSessionEnd()
    const attempt = async (failures: number): Promise<void> => {
      try {
        await readAccountSettings(uid, end)
        return
      } catch (err) {
        console.warn('[spert-account] the account settings could not be read yet:', (err as { code?: string } | null)?.code ?? 'unknown')
      }
      if (cancelled) return
      timer = setTimeout(() => { void attempt(failures + 1) }, SETTINGS_READ_RETRY_MS[Math.min(failures, SETTINGS_READ_RETRY_MS.length - 1)])
    }
    void attempt(0)
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [uid])
}
