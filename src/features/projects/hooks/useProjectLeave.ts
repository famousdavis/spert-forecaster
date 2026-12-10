// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

'use client'

import { useCallback, useEffect, useRef, useState, type RefObject } from 'react'
import type { Project } from '@/shared/types'
import { useProjectStore } from '@/shared/state/project-store'
import { canLeaveProject } from '@/shared/state/project-access'
import { useAccountStatus } from '@/features/account/lib/session-store'
import { focusAfterTileLeaves, resolveFocusTarget, type TileFocusTarget } from '../lib/tile-focus'
import { leaveSharedProject } from '../lib/leave-project'

interface UseProjectLeaveArgs {
  /** The signed-in user's uid; null signed out (nothing is offered then). */
  uid: string | null
  /** The tiles on screen, in order: the neighbour that takes focus comes from this list. */
  shown: Project[]
  rootRef: RefObject<HTMLElement | null>
  newProjectRef: RefObject<HTMLButtonElement | null>
}

/**
 * A tile's Leave project (A-01), through the "Leave this project?" confirmation.
 *
 * Focus after it, as after a Delete (useProjectDelete): when the user has left, the next shown
 * tile's name button, else the previous one's, else New Project; after Cancel, or a refused
 * Leave, that tile's Leave. One Leave at a time: a second confirm while one is in flight does
 * nothing.
 *
 * `canLeave` is the gate: a member who is not the owner (projectRoles, whose role comes from the
 * `owner` field), signed in (ACCT26: settled), once the account's first load has succeeded.
 */
export function useProjectLeave({ uid, shown, rootRef, newProjectRef }: UseProjectLeaveArgs) {
  const [pending, setPending] = useState<{ projectId: string; projectName: string } | null>(null)
  const [focusRequest, setFocusRequest] = useState<{ target: TileFocusTarget } | null>(null)
  const inFlight = useRef(false)
  const status = useAccountStatus()
  const cloudDataLoaded = useProjectStore((state) => state.cloudDataLoaded)
  const projectRoles = useProjectStore((state) => state.projectRoles)

  const canLeave = useCallback(
    (projectId: string) => !!uid && status === 'signedIn' && cloudDataLoaded && canLeaveProject(projectRoles[projectId]),
    [uid, status, cloudDataLoaded, projectRoles],
  )

  const request = useCallback(
    (projectId: string) => {
      const project = shown.find((p) => p.id === projectId)
      setPending({ projectId, projectName: project?.name ?? 'Unknown' })
    },
    [shown],
  )

  const confirm = useCallback(async () => {
    if (!pending || !uid || inFlight.current) return
    inFlight.current = true
    const { projectId, projectName } = pending
    const afterLeft = focusAfterTileLeaves(shown, projectId)
    setPending(null)
    try {
      const left = await leaveSharedProject(uid, projectId, projectName)
      setFocusRequest({ target: left ? afterLeft : { kind: 'leave', projectId } })
    } finally {
      inFlight.current = false
    }
  }, [pending, uid, shown])

  const cancel = useCallback(() => {
    if (pending) setFocusRequest({ target: { kind: 'leave', projectId: pending.projectId } })
    setPending(null)
  }, [pending])

  useEffect(() => {
    if (!focusRequest) return
    resolveFocusTarget(rootRef.current, focusRequest.target, newProjectRef.current)?.focus()
  }, [focusRequest, rootRef, newProjectRef])

  return { canLeave, pending, request, confirm, cancel }
}
