// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

'use client'

import { useAuth } from '@/shared/providers/AuthProvider'

/**
 * §8.1's polite live region: after a sign-out by choice it says "Signed out. Showing the projects saved in this
 * browser." Always mounted (a live region must be on the page before its text changes), and empty otherwise.
 */
export function AccountAnnouncer() {
  const { announcement } = useAuth()
  return (
    <div className="sf-sr" role="status" aria-live="polite" data-account-announcer="">
      {announcement ?? ''}
    </div>
  )
}
