// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

// FX13 (Rev-ACCT-FCPR-C-10; Orch: BLOCKS MERGE): a held unsent change, or a legacy row, is identified, and so removed,
// only against a SERVER-CONFIRMED row: one the SDK read with `metadata.hasPendingWrites === false`
// (`accountRows.ts`). A snapshot carries this client's own unsent writes (measured on the emulator: an offline
// snapshot read `doneValue 13, hasPendingWrites true` while the server held 8); if that write is then lost, a hold
// removed on its evidence exists nowhere.
// The hold cases are Rev-ACCT-FCPR-C's `probes/PROBE-C10-unsent-identified.test.ts` (shape and control), made a test.
// The same on the Firestore emulator: `emu/pending.emu.test.ts`.
import { describe, it, expect, beforeEach, vi } from 'vitest'

vi.mock('firebase/firestore', async () => (await import('./acctFake')).firestoreMock())
vi.mock('@/shared/firebase/config', async () => (await import('./acctFake')).configMock())

import type { Project, Sprint } from '@/shared/types'
import { projectToFirestoreDoc } from '@/shared/firebase/firestore-converters'
import { PROJECTS, fake, lsEntries, project, sprint, withPending } from './acctFake'
import { listCandidates, runPerAccountPhase } from '../lib/perAccount'
import { forgetAccountRows, latestAccountRows, makeAccountRows, publishAccountRows } from '../lib/accountRows'
import { setPersistTarget } from '../lib/persistTarget'

const UID = 'uid-alice'
const phase = (rows: ReturnType<typeof fake.rows>) =>
  runPerAccountPhase({ uid: UID, rows, settledByRestoreWithHint: false, inviteTokenPresent: false })
const accountDoc = (p: Project, sprints: Sprint[], originRef?: string) =>
  projectToFirestoreDoc(p, sprints, UID, undefined, originRef, []) as unknown as Record<string, unknown>
const serverDoneValue = (id: string) => (fake.docs.get(`${PROJECTS}/${id}`) as { sprints: { doneValue: number }[] }).sprints[0].doneValue

beforeEach(() => {
  localStorage.clear()
  fake.reset()
  forgetAccountRows()
  setPersistTarget('account')
})

describe('FX13, held unsent changes (C-10)', () => {
  const P0 = project('p-acct', 'Harbor')
  const S0 = [sprint('s-1', 'p-acct', { doneValue: 8 })]
  const S1 = [sprint('s-1', 'p-acct', { doneValue: 13, updatedAt: '2026-12-01T10:00:00.000Z' })] // the held change
  const heldKey = `spert_acct:unsent:${UID}:held-1`
  beforeEach(() => {
    // The server: the account's project WITHOUT the change (the flush never reached it).
    fake.docs.set(`${PROJECTS}/p-acct`, accountDoc(P0, S0))
    // The hold, written at an earlier sign-out (§8.1 "Keep them in this browser"), with the change.
    localStorage.setItem(heldKey, JSON.stringify({ sourceId: 'p-acct', name: 'Harbor', shared: false, heldAt: 1, project: P0, sprints: S1 }))
  })
  /** The person re-enters the same value offline: the snapshot carries it, pending; the server never has it. */
  const pendingRows = () => withPending(fake.rows(), 'p-acct', accountDoc(P0, S1))
  const offered = (l: { candidates: { src: string; name: string; counted: boolean }[] }) =>
    l.candidates.map((c) => [c.src, c.name, c.counted])

  it('control (C-10\'s): rows from the server, no change there: the hold stays and is offered', async () => {
    const l = await listCandidates(UID, fake.rows())
    expect([localStorage.getItem(heldKey) !== null, offered(l)]).toEqual([true, [['unsent', 'Harbor', true]]])
  })

  it('C-10\'s probe: snapshot rows carrying the pending value: the hold stays and is offered (a listing)', async () => {
    const l = await listCandidates(UID, pendingRows())
    expect([localStorage.getItem(heldKey) !== null, offered(l), serverDoneValue('p-acct')])
      .toEqual([true, [['unsent', 'Harbor', true]], 8])
  })

  it('the same at the per-account phase: the hold stays and is offered', async () => {
    const r = await phase(pendingRows())
    expect([localStorage.getItem(heldKey) !== null, offered(r)]).toEqual([true, [['unsent', 'Harbor', true]]])
  })

  it('control: the same rows CONFIRMED (the server has the change): the hold is identified and removed, at a listing', async () => {
    fake.docs.set(`${PROJECTS}/p-acct`, accountDoc(P0, S1))
    const l = await listCandidates(UID, fake.rows())
    expect([localStorage.getItem(heldKey), offered(l)]).toEqual([null, []])
  })

  it('control: the same at the phase', async () => {
    fake.docs.set(`${PROJECTS}/p-acct`, accountDoc(P0, S1))
    const r = await phase(fake.rows())
    expect([localStorage.getItem(heldKey), offered(r)]).toEqual([null, []])
  })

  it('once the write is confirmed, a later listing identifies the hold (nothing is held forever)', async () => {
    await listCandidates(UID, pendingRows())
    expect(localStorage.getItem(heldKey)).not.toBeNull()
    fake.docs.set(`${PROJECTS}/p-acct`, accountDoc(P0, S1)) // the write reached the server; a snapshot confirms it
    await listCandidates(UID, fake.rows())
    expect(localStorage.getItem(heldKey)).toBeNull()
  })
})

describe('FX13, legacy rows (C-10: "the same applies to legacy rows")', () => {
  const ORIGIN = 'origin-L'
  const T_OLD = '2026-10-02T10:00:00.000Z'
  const T_NEW = '2026-10-20T10:00:00.000Z'
  const LP = project('LEG-1', 'Class project', { createdAt: '2026-10-01T10:00:00.000Z', updatedAt: T_OLD })
  const L_OLD = [sprint('s1', 'LEG-1', { doneValue: 8, updatedAt: T_OLD })]
  const L_NEW = [sprint('s1', 'LEG-1', { doneValue: 13, updatedAt: T_NEW })]
  /** A v0.55.1 cloud-mode store of Alice's, moved aside for her, holding LEG-1 with `sprints`. */
  function holdLegacy(sprints: Sprint[]): void {
    localStorage.setItem(`spert_acct:legacy:${UID}:1`, JSON.stringify({
      origin: 'boot', at: 1,
      raw: JSON.stringify({ state: { projects: [LP], sprints, _originRef: ORIGIN, _changeLog: [], cloudAccountId: '' }, version: 0 }),
    }))
  }
  const legacyIds = () => lsEntries(`spert_acct:legacy:${UID}:`).flatMap(([, v]) =>
    (JSON.parse((v as { raw: string }).raw) as { state: { projects: { id: string }[] } }).state.projects.map((p) => p.id))
  const listed = (l: { candidates: { src: string; id: string; label?: string; counted: boolean }[] }) =>
    l.candidates.map((c) => [c.src, c.id, c.label ?? null, c.counted])

  it('equal content, but only in a row with this client\'s pending write: kept, offered (W-3), not dropped', async () => {
    holdLegacy(L_NEW) // newer work than the server's row
    fake.docs.set(`${PROJECTS}/LEG-1`, accountDoc(LP, L_OLD, ORIGIN))
    const rows = withPending(fake.rows(), 'LEG-1', accountDoc(LP, L_NEW, ORIGIN)) // re-typed offline: equal, pending
    const l = await listCandidates(UID, rows)
    expect([listed(l), legacyIds()]).toEqual([[['legacy', 'LEG-1', 'differs', true]], ['LEG-1']])
  })

  it('the same at the phase', async () => {
    holdLegacy(L_NEW)
    fake.docs.set(`${PROJECTS}/LEG-1`, accountDoc(LP, L_OLD, ORIGIN))
    const r = await phase(withPending(fake.rows(), 'LEG-1', accountDoc(LP, L_NEW, ORIGIN)))
    expect([listed(r), legacyIds()]).toEqual([[['legacy', 'LEG-1', 'differs', true]], ['LEG-1']])
  })

  it('control: the same row confirmed (equal content on the server): dropped as identified', async () => {
    holdLegacy(L_NEW)
    fake.docs.set(`${PROJECTS}/LEG-1`, accountDoc(LP, L_NEW, ORIGIN))
    const l = await listCandidates(UID, fake.rows())
    expect([listed(l), legacyIds()]).toEqual([[], []])
  })

  it('"no evidence of newer work" against a pending row only (its later updatedAt is this client\'s write): kept', async () => {
    holdLegacy(L_OLD)
    // The server's row is older than the legacy copy (evidence of newer work in it: kept, W-3) ...
    fake.docs.set(`${PROJECTS}/LEG-1`, accountDoc(LP, [sprint('s1', 'LEG-1', { doneValue: 5, updatedAt: '2026-10-01T12:00:00.000Z' })], ORIGIN))
    // ... and this client's pending write is later: confirmed, it would drop the legacy copy; pending, it must not.
    const pendingNewer = accountDoc({ ...LP, updatedAt: T_NEW }, [sprint('s1', 'LEG-1', { doneValue: 21, updatedAt: T_NEW })], ORIGIN)
    const l = await listCandidates(UID, withPending(fake.rows(), 'LEG-1', pendingNewer))
    expect([listed(l), legacyIds()]).toEqual([[['legacy', 'LEG-1', 'differs', true]], ['LEG-1']])
  })

  it('control: that row confirmed: dropped (no evidence of newer work, as v0.55.1 does)', async () => {
    holdLegacy(L_OLD)
    fake.docs.set(`${PROJECTS}/LEG-1`, accountDoc({ ...LP, updatedAt: T_NEW }, [sprint('s1', 'LEG-1', { doneValue: 21, updatedAt: T_NEW })], ORIGIN))
    const l = await listCandidates(UID, fake.rows())
    expect([listed(l), legacyIds()]).toEqual([[], []])
  })

  it('rungs (b)/(c): a re-id\'d row with a pending write never drops the legacy row; confirmed, it does', async () => {
    holdLegacy(L_NEW)
    const reid = accountDoc({ ...LP, id: 'NEW-1' }, L_NEW.map((s) => ({ ...s, projectId: 'NEW-1' })), ORIGIN)
    const l = await listCandidates(UID, withPending(fake.rows(), 'NEW-1', reid))
    expect([listed(l), legacyIds()]).toEqual([[['legacy', 'LEG-1', 'differs', true]], ['LEG-1']])
    fake.docs.set(`${PROJECTS}/NEW-1`, reid)
    const again = await listCandidates(UID, fake.rows())
    expect([listed(again), legacyIds()]).toEqual([[], []])
  })
})

describe('FX13, the rows carry their confirmation', () => {
  it('confirmed is restricted to the rows present; a published event keeps it', () => {
    const rows = makeAccountRows(new Map<string, unknown>([['a', { name: 'A' }], ['b', { name: 'B' }], ['c', null]]), new Set(['a', 'c', 'zz']))
    expect([[...rows.keys()], [...rows.confirmed]]).toEqual([['a', 'b'], ['a']])
    publishAccountRows(UID, new Map([['a', { name: 'A' }], ['b', { name: 'B' }]]), 'snapshot', new Set(['b']))
    expect([...(latestAccountRows(UID)?.confirmed ?? [])]).toEqual(['b'])
  })
})
