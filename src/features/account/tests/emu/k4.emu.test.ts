// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.
// @vitest-environment node

// FX7 and FX8 on the Firestore EMULATOR (Rev-ACCT-FCPR-L's `probes/k4.emu.test.ts` and `k4.emu.log`, made a test):
// K4, every candidate source skips a recognised earlier upload. The account's rows come from the real driver's server
// load, under the deployed rules; the settle is the real one (W-Q2's fill, the per-account phase, the retry).
//
// Skipped unless the emulator is up. To run (ports 9500–9509; `firebase.json` names the deployed rules in place):
//   firebase emulators:start --only firestore --project demo-acct-fx7 --config <evidence>/fx2/firebase.json
//   FX_EMULATOR_PORT=9500 FX_EMULATOR_PROJECT=demo-acct-fx7 npx vitest run src/features/account/tests/emu/k4.emu.test.ts
import { describe, it, expect, beforeAll, beforeEach, vi } from 'vitest'
import { makeAccountRows } from '@/features/account/lib/accountRows'
import { EMULATOR_PORT, MemStorage, asUser, clearEmulator, rawSet, setEmulatorProject } from './emu'

vi.mock('@/shared/firebase/config', async () => (await import('./emu')).config)
vi.mock('sonner', () => ({ toast: Object.assign(() => {}, { error: () => {}, warning: () => {}, success: () => {}, info: () => {} }) }))

setEmulatorProject('k4') // its own project id: `keep.emu.test.ts` may run at the same time

const P = 'spertforecaster_projects'
const T0 = '2026-10-02T10:00:00.000Z'
const mem = new MemStorage()
const proj = (id: string, name: string) => ({ id, name, unitOfMeasure: 'points', createdAt: '2026-10-01T10:00:00.000Z', updatedAt: T0 })
const spr = (id: string, projectId: string) => ({
  id, projectId, sprintNumber: 1, sprintStartDate: '2026-10-05', sprintFinishDate: '2026-10-16', doneValue: 8,
  includedInForecast: true, createdAt: '2026-10-16T10:00:00.000Z', updatedAt: '2026-10-16T10:00:00.000Z',
})
const doc = (owner: string, p: ReturnType<typeof proj>, sprints: unknown[], extra: Record<string, unknown> = {}) => {
  const { id: _id, ...rest } = p
  return { ...rest, owner, members: {}, sprints, productivityAdjustments: [], milestones: [], schemaVersion: 1, ...extra }
}
const store = (projects: unknown[], sprints: unknown[]) =>
  JSON.stringify({ state: { projects, sprints, _originRef: 'origin-L', _changeLog: [], cloudAccountId: '' }, version: 0 })
const legacyKeys = (uid: string) => Array.from({ length: mem.length }, (_, i) => mem.key(i)!).filter((k) => k.startsWith(`spert_acct:legacy:${uid}:`))

async function signedIn(uid: string) {
  asUser(uid)
  ;(await import('@/features/account/lib/session-store')).setSession('signedIn', uid)
  const confirmed = new Set<string>()
  const docs = await (await import('@/shared/firebase/firestore-driver')).loadProjects(uid, confirmed)
  // Raw documents by id with the driver's server confirmation (FX13), as the sync publishes them.
  return makeAccountRows(docs, confirmed)
}

describe.skipIf(!EMULATOR_PORT)('K4 on the emulator: held items skip a recognised earlier upload', () => {
  beforeAll(() => {
    ;(globalThis as { localStorage?: Storage }).localStorage = mem
  })
  beforeEach(async () => {
    mem.clear()
    await clearEmulator()
  })

  it('FX7: a v0.55.1 first-load-pending cloud store whose upload re-id\'d a project: the legacy row is identified', async () => {
    const UID = 'alice-reid'
    // v0.55.1 uploaded LOCAL-1 as NEW-1 (its id was another account's), then the mode went cloud and the first load
    // never landed: the store still holds LOCAL-1 (cloudAccountId empty), the map cleared.
    await rawSet(P, 'NEW-1', doc(UID, proj('NEW-1', 'Class project'), [spr('s1', 'NEW-1')], { _originRef: 'origin-L' }))
    await rawSet(P, 'LOCAL-1', doc('instructor', proj('LOCAL-1', 'Class project'), []))
    mem.setItem('spert-storage-mode', 'cloud')
    mem.setItem('spert_tos_accepted_version', '10-26-2026')
    mem.setItem('spert-data', store([proj('LOCAL-1', 'Class project')], [spr('s1', 'LOCAL-1')]))
    ;(await import('@/features/account/lib/boot')).runBootPhase()
    expect((await import('@/features/account/lib/decide')).decideLegacyStore({ uid: UID })).toBe('held')
    expect(legacyKeys(UID)).toHaveLength(1)
    const rows = await signedIn(UID)
    // The rules apply to this project id: the instructor's LOCAL-1 is refused to Alice.
    const fs = await import('firebase/firestore')
    const refused = await fs.getDocFromServer(fs.doc(asUser(UID), P, 'LOCAL-1')).then(() => 'read', (e: { code?: string }) => e.code)
    expect(refused).toBe('permission-denied')
    const { result } = await (await import('@/features/account/lib/settle')).settleAccount({ uid: UID, rows, settledByRestoreWithHint: true, inviteTokenPresent: false })
    console.log('[FX7 emu] REID candidates', JSON.stringify(result.candidates.map((c) => [c.key, c.label, c.counted, c.mayAlready])), 'counted', result.counted)
    expect([result.candidates, result.counted]).toEqual([[], 0])
    expect(legacyKeys(UID)).toEqual([]) // identified and dropped; its settings were consumed by W-Q2's fill
  }, 30000)

  it('FX7 control: the same project as this browser\'s own is recognised by rung (c) and not listed', async () => {
    const UID = 'alice-local'
    await rawSet(P, 'NEW-1', doc(UID, proj('NEW-1', 'Class project'), [spr('s1', 'NEW-1')], { _originRef: 'origin-L' }))
    mem.setItem('spert-data', store([proj('LOCAL-1', 'Class project')], [spr('s1', 'LOCAL-1')]))
    const rows = await signedIn(UID)
    const l = await (await import('@/features/account/lib/perAccount')).listCandidates(UID, rows)
    expect(l.candidates).toEqual([])
  }, 30000)

  it('FX8: held unsent changes equal to their own account project: not offered, not counted, no automatic opening', async () => {
    const UID = 'alice-unsent'
    await rawSet(P, 'A1', doc(UID, proj('A1', 'Landed anyway'), [spr('s1', 'A1')]))
    mem.setItem(`spert_acct:unsent:${UID}:held-1`, JSON.stringify({ sourceId: 'A1', name: 'Landed anyway', shared: false, heldAt: 1, project: proj('A1', 'Landed anyway'), sprints: [spr('s1', 'A1')] }))
    const rows = await signedIn(UID)
    const { probablyTheirs } = await import('@/features/account/hooks/useUploadOffer')
    const l = await (await import('@/features/account/lib/perAccount')).listCandidates(UID, rows)
    console.log('[FX8 emu] UNSENT candidates', JSON.stringify(l.candidates.map((c) => [c.key, c.counted, c.mayAlready])), 'auto-opens', probablyTheirs(l, new Set()))
    expect([l.candidates, l.counted, probablyTheirs(l, new Set())]).toEqual([[], 0, false])
    expect(mem.getItem(`spert_acct:unsent:${UID}:held-1`)).toBeNull()
  }, 30000)
})
