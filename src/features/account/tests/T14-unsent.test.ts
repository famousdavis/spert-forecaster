// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

// T14 (ACCOUNT-CONTRACT §8.1, D12, I7): held unsent changes come back as candidates, are never written until ticked,
// then move as a NEW project; a held shared project says so; the move's own create is never held.
import { describe, it, expect, beforeEach, vi } from 'vitest'

vi.mock('firebase/firestore', async () => (await import('./acctFake')).firestoreMock())
vi.mock('@/shared/firebase/config', async () => (await import('./acctFake')).configMock())

import { PROJECTS, fake, lsEntries, project, sprint } from './acctFake'
import { useProjectStore } from '@/shared/state/project-store'
import { holdForAccount, unsentNow } from '../lib/sessionSteps'
import { listCandidates } from '../lib/perAccount'
import { settleAccount } from '../lib/settle'
import { closeResult, moveItems } from '../lib/upload'
import { endSession } from '../lib/sessionEnd'
import { reset as resetRegistry } from '../lib/writeRegistry'
import { markers } from '../components/UploadDialog'
import { setPersistTarget } from '../lib/persistTarget'
import { unsentChangesTo } from '@/shared/lib/spert-account'

const UID = 'uid-alice'
const SRC = project('acct-1', 'Kiln Plan')

function holdOne(role: 'editor' | 'viewer' | undefined): string {
  useProjectStore.setState({
    projects: [SRC], sprints: [sprint('s-a', 'acct-1')], projectRoles: role ? { 'acct-1': role } : {},
  } as never)
  expect(holdForAccount(UID, ['acct-1']).held).toBe(1)
  return lsEntries(`spert_acct:unsent:${UID}:`)[0][0].split(':').at(-1)!
}

beforeEach(() => {
  setPersistTarget('account') // signed in: the project store persists nowhere, as in a session
  localStorage.clear()
  fake.reset()
  resetRegistry()
  fake.docs.set(`${PROJECTS}/acct-1`, { owner: UID, members: {}, name: 'Kiln Plan (account)', sprints: [] })
})

describe('held unsent changes', () => {
  it('come back as "Unsent changes to ‹name›", counted, and nothing is written at the settle', async () => {
    const heldId = holdOne(undefined)
    const { result } = await settleAccount({ uid: UID, rows: fake.rows(), settledByRestoreWithHint: false, inviteTokenPresent: false })
    expect(result.candidates.map((c) => [c.src, c.id, c.counted])).toEqual([['unsent', heldId, true]])
    expect(unsentChangesTo(result.candidates[0].name)).toBe('Unsent changes to Kiln Plan')
    expect(markers(result.candidates[0])).toEqual([])
    expect([fake.state.creates, fake.state.updates]).toEqual([[], []])
  })

  it('a held SHARED project adds "From a project shared with you" (its role, recorded at the hold)', async () => {
    holdOne('editor')
    const l = await listCandidates(UID, fake.rows())
    expect(markers(l.candidates[0])).toEqual(['From a project shared with you'])
  })

  it('ticked, it moves as a NEW project; the account project it came from is never written; Close removes the hold', async () => {
    const heldId = holdOne(undefined)
    const results = await moveItems(UID, [{ src: 'unsent', id: heldId }])
    const accountId = (results[0] as { accountId: string }).accountId
    expect(accountId).not.toBe('acct-1')
    expect(fake.state.creates).toEqual([`${PROJECTS}/${accountId}`])
    expect(fake.state.updates).toEqual([])
    expect(fake.docs.get(`${PROJECTS}/acct-1`)).toMatchObject({ name: 'Kiln Plan (account)' })
    await closeResult(UID, results, false)
    expect(lsEntries(`spert_acct:unsent:${UID}:`)).toEqual([])
  })

  it('held for one account only: another account never lists it', async () => {
    holdOne(undefined)
    expect((await listCandidates('uid-bob', new Map())).candidates).toEqual([])
  })
})

describe('I7: the move\'s own create is never held', () => {
  it('a move whose create has not settled is not among the projects a sign-out would hold', async () => {
    useProjectStore.setState({ projects: [project('p-local', 'Harbor')], sprints: [] } as never)
    localStorage.setItem('spert-data', JSON.stringify({ state: { projects: [project('p-local', 'Harbor')], sprints: [], _originRef: 'o', _changeLog: [], cloudAccountId: '' }, version: 0 }))
    fake.state.hangWrites = true
    const moving = moveItems(UID, [{ src: 'local', id: 'p-local' }])
    await new Promise((r) => setTimeout(r, 10))
    expect(unsentNow()).toEqual({ ids: [], lost: false })
    endSession()
    await moving
  })
})
