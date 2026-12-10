// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

'use client'

import type { TabId } from './TabNavigation'
import { RestoreTimeoutBody, UnreachableBody, WAIT_BOX } from '@/features/account/components/AccountBody'

// The tabs that show or edit project data. Settings and About stay usable while the account restores or loads.
export const PROJECT_DATA_TABS: ReadonlySet<TabId> = new Set<TabId>(['projects', 'sprint-history', 'forecast'])

// When the tabs wait is `awaitsAccount` (src/features/account/lib/session-store.ts), keyed by the session.

// Owner-approved wording (Brief 40). Change it only with the owner.
export const PANEL_TEXT = {
  loading: 'Loading your projects from the cloud…',
} as const

/** What the waiting body shows: the loading line, §9.1's restore timeout, or §9.4's unreachable account. */
export type AccountWait = 'loading' | 'timeout' | 'unreachable'

interface CloudLoadingPanelProps {
  wait: AccountWait
  /** §9.4's "Try again": wakes the account's first-load retry at once (it also retries by itself). */
  onRetryLoad: () => void
  /** §9.1's "Try again": the restore's wait starts again. */
  onRetryRestore: () => void
  /** §9.1's "Continue without signing in". */
  onContinue: () => void
}

/**
 * The project tabs' body while the account restores (§9.1, I10) or, signed in, until its first load succeeds (§9.4,
 * I11): the frame's loading state (FRAME §7, "Loading"), never this browser's projects and never an empty list.
 */
export function CloudLoadingPanel({ wait, onRetryLoad, onRetryRestore, onContinue }: CloudLoadingPanelProps) {
  if (wait === 'timeout') return <RestoreTimeoutBody onTryAgain={onRetryRestore} onContinue={onContinue} />
  if (wait === 'unreachable') return <UnreachableBody onTryAgain={onRetryLoad} />
  return (
    <div role="status" aria-live="polite" className={WAIT_BOX}>
      <p data-testid="cloud-load-message">{PANEL_TEXT.loading}</p>
    </div>
  )
}
