// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

'use client'

import { useCallback } from 'react'
import { useAccountStatus } from '@/features/account/lib/session-store'
import { useProjectStore } from '@/shared/state/project-store'
import { resolveAccess, type ProjectAccess } from '@/shared/state/project-access'

/**
 * The signed-in user's access to any project, as a function (Brief 39). It
 * re-renders its caller when the session status (ACCT26), the first-load state or any
 * role changes — a role change made by the owner while this tab is open
 * included.
 */
export function useProjectAccessOf(): (projectId: string) => ProjectAccess {
  const status = useAccountStatus()
  const cloudDataLoaded = useProjectStore((s) => s.cloudDataLoaded)
  const projectRoles = useProjectStore((s) => s.projectRoles)
  return useCallback(
    (projectId: string) => resolveAccess({ signedIn: status === 'signedIn', cloudDataLoaded, entry: projectRoles[projectId] }),
    [status, cloudDataLoaded, projectRoles],
  )
}

/** The access to one project; `owner` (no restriction) when there is none. */
export function useProjectAccess(projectId: string | undefined): ProjectAccess {
  const accessOf = useProjectAccessOf()
  return projectId === undefined ? 'owner' : accessOf(projectId)
}
