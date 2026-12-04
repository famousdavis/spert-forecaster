// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

'use client'

import type { ProjectMember, ProjectRole } from '@/shared/firebase/types'

/**
 * A held project's owner row (v0.54.2), William's words (2026-11-29, approved as
 * written). Shown when the project's owner account is gone and the project is
 * held until a new owner is chosen: its collaborators keep their access.
 */
export const HELD_OWNER_TEXT =
  'No owner right now. This project is held until a new owner is chosen. You can keep working on it.'

interface SharingMemberListProps {
  members: ProjectMember[]
  currentUid: string
  /** The caller owns the project: each member gets a role select and Remove. */
  isOwner: boolean
  onRoleChange: (targetUid: string, newRole: ProjectRole) => void
  onRemove: (targetUid: string) => void
}

/**
 * A member as the role select and Remove name them: "Name (email)" when both
 * exist, else whichever one does, else ''. E2 (v0.54.7): since landing v2.15.13
 * a profile's email is the signed-in account's own, so it can be trusted; a
 * name never can, and a name alone could pass for anyone.
 */
function memberLabel(member: ProjectMember): string {
  return member.displayName && member.email
    ? `${member.displayName} (${member.email})`
    : member.displayName || member.email
}

/** The sharing panel's member list: the owner first, then each member. */
export function SharingMemberList({ members, currentUid, isOwner, onRoleChange, onRemove }: SharingMemberListProps) {
  return (
    <div className="space-y-1">
      {members.map((member) =>
        member.held ? (
          <div key="held-owner" className="flex items-center gap-2 text-sm py-1">
            <span className="text-spert-text-muted dark:text-gray-400 italic flex-1">{HELD_OWNER_TEXT}</span>
          </div>
        ) : (
          <div key={member.uid} className="flex items-center gap-2 text-sm py-1">
            <div className="flex-1 min-w-0">
              <span className="block text-spert-text dark:text-gray-200 truncate">
                {member.displayName || member.email}
                {member.uid === currentUid && <span className="text-xs text-spert-text-muted"> (you)</span>}
              </span>
              {/* The email wraps, never truncates: cut short at the end,
                  `alice@company.com.evil.example` would read as `alice@company.com…`. */}
              {member.displayName && member.email && (
                <span className="block text-xs text-spert-text-muted dark:text-gray-400 break-all">{member.email}</span>
              )}
            </div>
            {member.role === 'owner' ? (
              <span className="text-xs text-spert-text-muted dark:text-gray-400 px-2">Owner</span>
            ) : isOwner ? (
              <>
                <select
                  name="memberRole"
                  aria-label={`Role for ${memberLabel(member)}`}
                  value={member.role}
                  onChange={(e) => onRoleChange(member.uid, e.target.value as ProjectRole)}
                  className="text-xs border border-spert-border dark:border-gray-600 rounded px-1 py-0.5 bg-white dark:bg-gray-700 text-spert-text dark:text-gray-200 cursor-pointer"
                >
                  <option value="editor">Editor</option>
                  <option value="viewer">Viewer</option>
                </select>
                <button
                  onClick={() => onRemove(member.uid)}
                  aria-label={`Remove ${memberLabel(member)}`}
                  className="text-xs text-red-500 hover:text-red-700 cursor-pointer px-1"
                  title="Remove member"
                >
                  Remove
                </button>
              </>
            ) : (
              <span className="text-xs text-spert-text-muted dark:text-gray-400 px-2 capitalize">{member.role}</span>
            )}
          </div>
        )
      )}
    </div>
  )
}
