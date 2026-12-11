// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

// K4 (ACCOUNT-CONTRACT §7.1) for the held sources: every candidate source skips a recognised earlier upload.
// - FX7 (Rev-ACCT-FCPR-L -02): a legacy row goes through the recogniser's rungs; recognised, it is identified against
//   the account item the rung names under D24 W-Q1 (equal or no evidence of newer work: dropped; evidence: kept, W-3).
// - FX8 (Rev-ACCT-FCPR-L -03; K4 stands, §19 2026-12-11): a held unsent change equal in content to its own account item
//   is a recognised earlier upload: not offered, not counted, never opens the offer; its hold is removed as identified.
// The same cases on the Firestore emulator: `emu/k4.emu.test.ts`.
import { describe, it, expect, beforeEach, vi } from 'vitest'

vi.mock('firebase/firestore', async () => (await import('./acctFake')).firestoreMock())
vi.mock('@/shared/firebase/config', async () => (await import('./acctFake')).configMock())

import type { Project, Sprint } from '@/shared/types'
import { projectToFirestoreDoc } from '@/shared/firebase/firestore-converters'
import { PROJECTS, fake, lsEntries, project, sprint } from './acctFake'
import { listCandidates, runPerAccountPhase } from '../lib/perAccount'
import { closeResult, moveItems } from '../lib/upload'
import { holdOnPage, releaseFromPage } from '../lib/onResultScreen'
import { probablyTheirs } from '../hooks/useUploadOffer'
import { setPersistTarget } from '../lib/persistTarget'

const UID = 'uid-alice'
const ORIGIN = 'origin-L'
const CREATED = '2026-10-01T10:00:00.000Z'

/** A v0.55.1 cloud-mode store of Alice's, moved aside for her (a legacy record), holding `projects`. */
function holdLegacy(projects: Project[], sprints: Sprint[]): void {
  localStorage.setItem(`spert_acct:legacy:${UID}:1`, JSON.stringify({
    origin: 'boot', at: 1,
    raw: JSON.stringify({ state: { projects, sprints, _originRef: ORIGIN, _changeLog: [], cloudAccountId: '' }, version: 0 }),
  }))
}
/** An account document under `id` with the project's content, as v0.55.1's upload (or a move) wrote it. */
function accountCopy(id: string, p: Project, sprints: Sprint[], extra: Record<string, unknown> = {}): void {
  const doc = projectToFirestoreDoc({ ...p, id }, sprints.map((s) => ({ ...s, projectId: id })), UID, undefined, ORIGIN, [])
  fake.docs.set(`${PROJECTS}/${id}`, { ...doc, ...extra })
}
const legacyIds = () => lsEntries(`spert_acct:legacy:${UID}:`).flatMap(([, v]) =>
  (JSON.parse((v as { raw: string }).raw) as { state: { projects: { id: string }[] } }).state.projects.map((p) => p.id))
const listed = async () => (await listCandidates(UID, fake.rows())).candidates.map((c) => [c.src, c.id, c.label ?? null, c.counted])

const LOCAL = project('LOCAL-1', 'Class project', { createdAt: CREATED, updatedAt: '2026-10-02T10:00:00.000Z' })
const S1 = sprint('s1', 'LOCAL-1')

beforeEach(() => {
  localStorage.clear()
  fake.reset()
  setPersistTarget('account')
})

describe('FX7: legacy rows go through the recogniser (K4)', () => {
  it('the re-id\'d v0.55.1 upload (rung (c): createdAt, _originRef, name; equal): identified, dropped, never offered', async () => {
    holdLegacy([LOCAL], [S1])
    accountCopy('NEW-1', LOCAL, [S1])
    const l = await listCandidates(UID, fake.rows())
    expect([l.candidates, l.counted]).toEqual([[], 0])
    expect(lsEntries(`spert_acct:legacy:${UID}:`)).toEqual([])
  })

  it('rung (b): `spert-migration-ids` names the owned row; equal: dropped', async () => {
    holdLegacy([LOCAL], [S1])
    accountCopy('NEW-2', LOCAL, [S1], { createdAt: '2026-12-01T00:00:00.000Z' }) // (c) would not find it
    localStorage.setItem('spert-migration-ids', JSON.stringify({ [UID]: { 'LOCAL-1': 'NEW-2' } }))
    expect(await listed()).toEqual([])
  })

  it('recognised, differs, WITH evidence of newer work (a sprint the account item lacks): kept, W-3, counted', async () => {
    holdLegacy([LOCAL], [S1, sprint('s2', 'LOCAL-1', { sprintNumber: 2 })])
    accountCopy('NEW-1', LOCAL, [S1])
    expect(await listed()).toEqual([['legacy', 'LOCAL-1', 'differs', true]])
  })

  it('recognised, differs, NO evidence (the account item has more, edited later): dropped, as W-Q1 says', async () => {
    holdLegacy([LOCAL], [S1])
    accountCopy('NEW-1', LOCAL, [S1, sprint('s2', 'NEW-1', { sprintNumber: 2 })], { updatedAt: '2026-11-20T10:00:00.000Z' })
    expect(await listed()).toEqual([])
    expect(legacyIds()).toEqual([])
  })

  it('control: no rung names a row (another name): kept, "Saved here while you were signed in", counted', async () => {
    holdLegacy([LOCAL], [S1])
    accountCopy('NEW-1', { ...LOCAL, name: 'Another project' }, [S1])
    expect(await listed()).toEqual([['legacy', 'LOCAL-1', 'absent', true]])
  })

  it('moved with "Keep a copy": the rungs would find the new document, but its record decides (it stays, unlisted)', async () => {
    holdLegacy([LOCAL], []) // no sprints: the move mints new sprint ids, which would be evidence of newer work
    const results = await moveItems(UID, [{ src: 'legacy', id: 'LOCAL-1' }], { shownOrder: () => [] })
    expect(results.map((r) => r.status)).toEqual(['moved'])
    expect(await closeResult(UID, results, true)).toEqual({ removed: 0, kept: 1, stayed: 0 })
    expect(await listed()).toEqual([])
    await runPerAccountPhase({ uid: UID, rows: fake.rows(), settledByRestoreWithHint: false, inviteTokenPresent: false })
    expect(legacyIds()).toEqual(['LOCAL-1'])
  })

  it('on this page\'s result screen (FX2): a later listing leaves it; the per-account phase identifies it', async () => {
    holdLegacy([LOCAL], [S1])
    accountCopy('NEW-1', LOCAL, [S1])
    holdOnPage(UID, [{ src: 'legacy', id: 'LOCAL-1' }])
    await listCandidates(UID, fake.rows())
    expect(legacyIds()).toEqual(['LOCAL-1'])
    await runPerAccountPhase({ uid: UID, rows: fake.rows(), settledByRestoreWithHint: false, inviteTokenPresent: false })
    expect(legacyIds()).toEqual([])
    releaseFromPage(UID, [{ src: 'legacy', id: 'LOCAL-1' }])
  })
})

describe('FX8: a held unsent change equal to its own account item is a recognised earlier upload (K4)', () => {
  const A1 = project('A1', 'Landed anyway')
  const holdUnsent = (heldId: string, p: Project, sprints: Sprint[], shared = false) =>
    localStorage.setItem(`spert_acct:unsent:${UID}:${heldId}`, JSON.stringify({ sourceId: p.id, name: p.name, shared, heldAt: 1, project: p, sprints }))
  const holds = () => lsEntries(`spert_acct:unsent:${UID}:`).map(([k]) => k.split(':').at(-1))

  it('not offered, not counted, does not open the offer; the hold is removed as identified', async () => {
    holdUnsent('held-1', A1, [sprint('s1', 'A1')])
    accountCopy('A1', A1, [sprint('s1', 'A1')])
    const l = await listCandidates(UID, fake.rows())
    expect([l.candidates, l.counted, probablyTheirs(l, new Set())]).toEqual([[], 0, false])
    expect(holds()).toEqual([])
  })

  it('a project shared with the person (a member row) counts as its own item too', async () => {
    holdUnsent('held-1', A1, [], true)
    fake.docs.set(`${PROJECTS}/A1`, { ...projectToFirestoreDoc(A1, [], 'uid-owner'), members: { [UID]: 'editor' } })
    expect(await listed()).toEqual([])
    expect(holds()).toEqual([])
  })

  it('control: a hold that differs from its account item is offered, counted, and opens the offer', async () => {
    holdUnsent('held-1', { ...A1, name: 'Renamed here' }, [])
    accountCopy('A1', A1, [])
    const l = await listCandidates(UID, fake.rows())
    expect(l.candidates.map((c) => [c.src, c.id, c.counted])).toEqual([['unsent', 'held-1', true]])
    expect(probablyTheirs(l, new Set())).toBe(true)
  })

  it('on this page\'s result screen (FX2): a later listing neither lists nor removes it; the phase removes it', async () => {
    holdUnsent('held-1', A1, [])
    accountCopy('A1', A1, [])
    holdOnPage(UID, [{ src: 'unsent', id: 'held-1' }])
    expect(await listed()).toEqual([])
    expect(holds()).toEqual(['held-1'])
    await runPerAccountPhase({ uid: UID, rows: fake.rows(), settledByRestoreWithHint: false, inviteTokenPresent: false })
    expect(holds()).toEqual([])
    releaseFromPage(UID, [{ src: 'unsent', id: 'held-1' }])
  })

  it('a hold with an upload record of this account is left to its record', async () => {
    holdUnsent('held-1', A1, [])
    accountCopy('A1', A1, [])
    localStorage.setItem(`spert_acct:upload:${UID}:unsent:held-1`, JSON.stringify({ accountId: 'N1', at: 1, fp: 'f0', state: 'pending', name: 'x' }))
    await listCandidates(UID, fake.rows())
    expect(holds()).toEqual(['held-1'])
  })
})
