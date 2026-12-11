// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

// FX23 (Orch-ACCT-3): step 1 of the per-account phase and every listing (`perAccount.ts` `recordRecognised`) writes a
// `kept` record for a browser project only on a SERVER-CONFIRMED row, FX13's basis (`accountRows.ts` `isConfirmedRow`).
// A browser project equal only to a row carrying this client's unsent write is "May already be in your account"
// (listed, uncounted) and gets no record: never classed as kept on an unsent write's evidence. Confirmed, it is kept;
// if the write is lost, it is offered. Synthetic data only.
import { describe, it, expect, beforeEach, vi } from 'vitest'

vi.mock('firebase/firestore', async () => (await import('./acctFake')).firestoreMock())
vi.mock('@/shared/firebase/config', async () => (await import('./acctFake')).configMock())

import type { Project, Sprint } from '@/shared/types'
import { projectToFirestoreDoc } from '@/shared/firebase/firestore-converters'
import { project, serverRows, sprint, withPending } from './acctFake'
import { listCandidates, runPerAccountPhase, type Listing } from '../lib/perAccount'
import { getRecord } from '../lib/records'
import { setPersistTarget } from '../lib/persistTarget'

const UID = 'uid-alice'
const P = project('p-mine', 'Harbor')
const S = [sprint('s-1', 'p-mine', { doneValue: 13 })]
const accountDoc = (p: Project, sprints: Sprint[]) =>
  projectToFirestoreDoc(p, sprints, UID, undefined, 'o-1', []) as unknown as Record<string, unknown>
const phase = (rows: ReturnType<typeof serverRows>) =>
  runPerAccountPhase({ uid: UID, rows, settledByRestoreWithHint: false, inviteTokenPresent: false })
const listed = (l: Listing) => l.candidates.map((c) => [c.name, c.counted, c.mayAlready])

/** The account as the server holds it: an older version of the project (8 done, not 13). */
const server = () => serverRows([['p-mine', accountDoc(P, [sprint('s-1', 'p-mine', { doneValue: 8 })])]])
/** A snapshot carrying this client's unsent write, equal to the browser's project. */
const pendingEqual = () => withPending(server(), 'p-mine', accountDoc(P, S))

beforeEach(() => {
  localStorage.clear()
  setPersistTarget('account')
  // This browser's own store (signed out it showed it), holding the project.
  localStorage.setItem('spert-data', JSON.stringify({
    state: { projects: [P], sprints: S, _originRef: 'o-1', _changeLog: [], cloudAccountId: '' }, version: 0,
  }))
})

describe('FX23: a kept record only on a server-confirmed row', () => {
  it('a listing over a pending row equal to the browser project: no kept record; listed as "may", uncounted', async () => {
    const l = await listCandidates(UID, pendingEqual())
    expect([getRecord(UID, 'local', 'p-mine'), listed(l)]).toEqual([null, [['Harbor', false, true]]])
  })

  it('the same at the per-account phase', async () => {
    const r = await phase(pendingEqual())
    expect([getRecord(UID, 'local', 'p-mine'), listed(r)]).toEqual([null, [['Harbor', false, true]]])
  })

  it('then the write is confirmed: kept, no longer listed (nothing waits for ever)', async () => {
    await listCandidates(UID, pendingEqual())
    const l = await listCandidates(UID, serverRows([['p-mine', accountDoc(P, S)]]))
    expect([getRecord(UID, 'local', 'p-mine'), listed(l)]).toEqual([expect.objectContaining({ state: 'kept', accountId: 'p-mine' }), []])
  })

  it('or the write is lost (the server keeps its older version): offered, no record', async () => {
    await listCandidates(UID, pendingEqual())
    const l = await listCandidates(UID, server())
    expect([getRecord(UID, 'local', 'p-mine'), listed(l)]).toEqual([null, [['Harbor', false, true]]])
  })

  it('rung (c) too: an owned row of another id, equal only while pending, gives no record', async () => {
    const rows = withPending(serverRows(), 'p-acct', accountDoc({ ...P, id: 'p-acct' }, S.map((s) => ({ ...s, projectId: 'p-acct' }))))
    const l = await listCandidates(UID, rows)
    expect([getRecord(UID, 'local', 'p-mine'), listed(l)]).toEqual([null, [['Harbor', false, true]]])
  })

  it('control: the same row CONFIRMED: recognised, kept, not listed (a listing and the phase)', async () => {
    const l = await listCandidates(UID, serverRows([['p-mine', accountDoc(P, S)]]))
    expect([getRecord(UID, 'local', 'p-mine'), listed(l)]).toEqual([expect.objectContaining({ state: 'kept', accountId: 'p-mine' }), []])
    localStorage.removeItem(`spert_acct:upload:${UID}:local:p-mine`)
    const r = await phase(serverRows([['p-mine', accountDoc(P, S)]]))
    expect([getRecord(UID, 'local', 'p-mine'), listed(r)]).toEqual([expect.objectContaining({ state: 'kept' }), []])
  })
})
