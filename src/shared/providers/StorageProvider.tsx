// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

'use client'

import { type ReactNode } from 'react'
import { useAuth } from './AuthProvider'
import { useCloudSync } from '@/shared/hooks/useCloudSync'

/**
 * StorageProvider runs the account's sync while a session is SETTLED signed in (ACCT26: no storage mode). `user` is
 * the provider's settled user, null while restoring and signed out, so signed out this is a passthrough.
 */
export function StorageProvider({ children }: { children: ReactNode }) {
  const { user, status } = useAuth()

  // This hook handles all Firestore subscription/sync logic
  useCloudSync(status === 'signedIn' ? user : null)

  return <>{children}</>
}
