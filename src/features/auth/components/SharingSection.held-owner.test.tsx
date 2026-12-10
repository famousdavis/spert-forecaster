// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

// A held project (v0.54.2, F1). When the SPERT admin tool deletes the account
// that owns a shared project, it can hold the project, `owner: ''`, until a new
// owner is chosen; collaborators keep their access. The panel must show the
// member list under a held owner row, never its load error. The real
// getProjectMembers runs here, over a `doc` that throws as the SDK's does
// (calibrated in firestore-sharing.test.ts): a fake that never throws made this
// pass on the broken code.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, cleanup, act } from '@testing-library/react'

const H = vi.hoisted(() => ({
  // One object: a new user on every render would reload the members on every render.
  user: { uid: 'mem-a', email: 'a@x.com', displayName: 'A Member' },
  docs: new Map<string, Record<string, unknown>>(),
}))

vi.mock('@/shared/providers/AuthProvider', () => ({ useAuth: () => ({ user: H.user }) }))
vi.mock('@/features/account/lib/session-store', async (orig) => ({ ...(await orig<object>()), useAccountStatus: () => 'signedIn' }))
vi.mock('@/shared/firebase/config', () => ({ db: {} as unknown }))
vi.mock('firebase/firestore', async () => {
  const actual = await vi.importActual<typeof import('firebase/firestore')>('firebase/firestore')
  return {
    ...actual,
    doc: (_db: unknown, col: string, id: string) => {
      const segments = [col, id].join('/').split('/').filter((s) => s.length > 0)
      if (segments.length % 2 !== 0) throw Object.assign(new Error('Invalid document reference.'), { code: 'invalid-argument' })
      return { path: segments.join('/') }
    },
    getDoc: async (ref: { path: string }) => {
      const data = H.docs.get(ref.path)
      return { exists: () => data !== undefined, data: () => data }
    },
  }
})
vi.mock('@/shared/firebase/firestore-invitations', () => ({
  listPendingInvites: async () => [],
  revokeInviteToken: vi.fn(),
  resendInviteToken: vi.fn(),
  parseBulkEmails: vi.fn(),
  mapInvitationError: () => '',
}))
vi.mock('@/shared/firebase/callables', () => ({ callSendInvitationEmail: vi.fn() }))

import { SharingSection } from './SharingSection'

const HELD_WORDS = 'No owner right now. This project is held until a new owner is chosen. You can keep working on it.'
const ERROR_WORDS = "Couldn't load sharing details. Refresh the page to try again."

beforeEach(() => {
  H.docs = new Map<string, Record<string, unknown>>([
    ['spertforecaster_profiles/mem-a', { displayName: 'A Member', email: 'a@x.com' }],
    ['spertforecaster_profiles/mem-b', { displayName: 'B Member', email: 'b@x.com' }],
    ['spertforecaster_profiles/owner-uid', { displayName: 'Owner Name', email: 'o@x.com' }],
  ])
  vi.spyOn(console, 'warn').mockImplementation(() => {})
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

async function mount(project: Record<string, unknown>) {
  H.docs.set('spertforecaster_projects/p', project)
  render(<SharingSection projectId="p" projectName="P" />)
  await act(async () => {})
}

describe('SharingSection — a held project (v0.54.2, F1)', () => {
  it('shows the held owner row and every member, not the load error (known-bad: "Couldn\'t load sharing details" for as long as the project is held)', async () => {
    await mount({ owner: '', members: { 'mem-a': 'editor', 'mem-b': 'viewer' } })
    expect(screen.queryByText(ERROR_WORDS)).toBeNull()
    expect(screen.getByText(HELD_WORDS)).toBeTruthy()
    expect(screen.getByText('A Member')).toBeTruthy()
    expect(screen.getByText('B Member')).toBeTruthy()
    // No one is the owner: the role labels are read-only and there is no invite form.
    expect(screen.queryByRole('combobox')).toBeNull()
    expect(screen.queryByText('Owner')).toBeNull()
  })

  it('an owned project shows its owner by name, never the held words (control)', async () => {
    await mount({ owner: 'owner-uid', members: { 'mem-a': 'editor', 'mem-b': 'viewer' } })
    expect(screen.getByText('Owner Name')).toBeTruthy()
    expect(screen.getByText('Owner')).toBeTruthy()
    expect(screen.queryByText(HELD_WORDS)).toBeNull()
    expect(screen.queryByText(ERROR_WORDS)).toBeNull()
  })
})
