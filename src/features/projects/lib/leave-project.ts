// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

// Leave project (A-01): a member who is not the owner takes a shared project off their own list.
// Scheduler's handleLeave, Forecaster's way: the write, then the project leaves this browser
// without the cloud delete, a toast, and the selection moves off it.

import { toast } from 'sonner'
import { leaveProject, LEAVE_REASON_TEXT, type LeaveRefusal } from '@/shared/firebase/firestore-sharing'
import { cancelPendingProjectSaves, flushProjectSave } from '@/shared/firebase/firestore-driver'
import { useProjectStore } from '@/shared/state/project-store'

export const leftProjectText = (name: string) => `You left “${name}”.`

export const leaveRefusedText = (name: string, reason: LeaveRefusal) =>
  `You couldn’t leave “${name}”: ${LEAVE_REASON_TEXT[reason]}. Nothing was changed.`

/**
 * Leave one project. True when the user left it.
 *
 * Pending writes, FLUSH-FIRST (A-01 ruling): the project's save still in its timer is sent and
 * settled first, while the user is still a member, so a refused Leave loses no edit. After a Leave
 * that succeeds, a save queued while it was in flight is cancelled (the user is no longer a member,
 * and the write would be refused), and nothing more is written for the project: it has left the
 * store, and every later save of it finds no project. A create timer or a save chained behind a
 * create cannot be pending for a shared project: useCloudSync makes those only for a project with
 * no cloud document, and a member's project is in the cloud view.
 *
 * A refusal is always shown, never swallowed: it is also what makes a rules rollback visible.
 * It changes nothing in this browser.
 *
 * ⚠️ The local removal is removeProjectLocally, NEVER deleteProject: that one would send the cloud
 * delete, which the rules refuse to anyone but the owner, and it refuses a non-owner locally.
 */
export async function leaveSharedProject(uid: string, projectId: string, projectName: string): Promise<boolean> {
  await flushProjectSave(projectId)
  const result = await leaveProject(uid, projectId)
  if (!result.success) {
    toast.error(leaveRefusedText(projectName, result.reason))
    return false
  }
  cancelPendingProjectSaves([projectId])
  useProjectStore.getState().removeProjectLocally(projectId)
  toast.success(leftProjectText(projectName))
  return true
}
