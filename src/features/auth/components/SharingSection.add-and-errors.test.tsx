// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

// v0.54.9: the sharing panel's owner controls under each value of INVITATIONS_ENABLED.
//   - With the flag on (as it is live), a failed Remove or role change shows its error. Before,
//     the error line rendered only with the flag off, so both failures said nothing.
//   - With the flag off, the owner sees no add form at all: the legacy single-email path
//     (shareProject → findUserByEmail, a profile query the rules refuse) is gone.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, cleanup, act, fireEvent } from '@testing-library/react'

const H = vi.hoisted(() => ({
  // One object: a new user on every render would reload the members on every render.
  user: { uid: 'u1', email: 'owner@example.com', displayName: 'Owner' },
  flag: true,
  remove: vi.fn(),
  role: vi.fn(),
}))

vi.mock('@/lib/feature-flags', () => ({
  get INVITATIONS_ENABLED() {
    return H.flag
  },
}))
vi.mock('@/shared/providers/AuthProvider', () => ({ useAuth: () => ({ user: H.user }) }))
vi.mock('@/features/account/lib/session-store', async (orig) => ({ ...(await orig<object>()), useAccountStatus: () => 'signedIn' }))
vi.mock('@/shared/firebase/firestore-sharing', () => ({
  getProjectMembers: async () => [
    { uid: 'u1', email: 'owner@example.com', displayName: 'Owner', role: 'owner' },
    { uid: 'u2', email: 'bea@example.com', displayName: 'Bea', role: 'editor' },
  ],
  removeProjectMember: (...args: unknown[]) => H.remove(...args),
  updateMemberRole: (...args: unknown[]) => H.role(...args),
}))
vi.mock('@/shared/firebase/firestore-invitations', () => ({
  listPendingInvites: async () => [],
  revokeInviteToken: vi.fn(),
  resendInviteToken: vi.fn(),
  parseBulkEmails: vi.fn(),
  mapInvitationError: () => '',
}))
vi.mock('@/shared/firebase/callables', () => ({ callSendInvitationEmail: vi.fn() }))

import { SharingSection } from './SharingSection'

const mount = async () => {
  render(<SharingSection projectId="p" projectName="P" />)
  await act(async () => {})
}

beforeEach(() => {
  H.flag = true
  H.remove.mockReset()
  H.role.mockReset()
})
afterEach(() => cleanup())

describe('with the flag on', () => {
  it('a refused Remove shows its error', async () => {
    H.remove.mockResolvedValue({ success: false, error: 'Only the project owner can remove members.' })
    await mount()
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Remove Bea (bea@example.com)' })) })
    expect(screen.getByRole('alert').textContent).toBe('Only the project owner can remove members.')
  })

  it('a refused role change shows its error, and the next success clears it', async () => {
    H.role.mockResolvedValueOnce({ success: false, error: 'Failed to update role: offline' })
    H.role.mockResolvedValueOnce({ success: true })
    await mount()
    const select = screen.getByRole('combobox', { name: 'Role for Bea (bea@example.com)' })
    await act(async () => { fireEvent.change(select, { target: { value: 'viewer' } }) })
    expect(screen.getByRole('alert').textContent).toBe('Failed to update role: offline')
    await act(async () => { fireEvent.change(select, { target: { value: 'viewer' } }) })
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('CONTROL: the owner sees the invite form', async () => {
    await mount()
    expect(screen.getByRole('textbox', { name: 'Invite email addresses' })).toBeTruthy()
  })
})

describe('with the flag off', () => {
  it('the owner sees the members and no add form', async () => {
    H.flag = false
    await mount()
    expect(screen.getByRole('button', { name: 'Remove Bea (bea@example.com)' })).toBeTruthy()
    expect(screen.queryAllByRole('textbox')).toEqual([])
    expect(screen.queryByRole('button', { name: /^(Share|Invite)$/ })).toBeNull()
    expect(screen.queryByRole('combobox', { name: 'Invitee role' })).toBeNull()
  })
})
