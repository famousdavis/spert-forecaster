// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.
// @vitest-environment node

// FX2 on the Firestore EMULATOR with the real snapshot listener (Rev-ACCT-FCPR-L's `probes/keep.emu.test.ts`, made a
// test): every snapshot is published and re-listed exactly as the sync and `useUploadOffer.onRows` do, while the move
// runs and its own create raises snapshots; then the result screen's Close decides "Keep a copy in this browser".
//
// Skipped unless the emulator is up. To run (ports 9500–9509; `firebase.json` names the deployed rules in place):
//   firebase emulators:start --only firestore --project demo-acct-fx2 --config <evidence>/fx2/firebase.json
//   FX_EMULATOR_PORT=9500 npx vitest run src/features/account/tests/emu/keep.emu.test.ts
import { describe, it, expect, beforeAll, beforeEach, vi } from 'vitest'
import { EMULATOR_PORT, MemStorage, asUser, clearEmulator, rawIds } from './emu'

vi.mock('@/shared/firebase/config', async () => (await import('./emu')).config)
vi.mock('sonner', () => ({ toast: Object.assign(() => {}, { error: () => {}, warning: () => {}, success: () => {}, info: () => {} }) }))

// One synthetic user per case: a client's memory cache may still hold the previous case's document after the clear.
let UID = ''
const T0 = '2026-10-02T10:00:00.000Z'
const mem = new MemStorage()
const proj = (id: string, name: string) => ({ id, name, unitOfMeasure: 'points', createdAt: T0, updatedAt: T0 })
const browserIds = () => (JSON.parse(mem.getItem('spert-data')!) as { state: { projects: { id: string }[] } }).state.projects.map((p) => p.id)
const recState = () => (JSON.parse(mem.getItem(`spert_acct:upload:${UID}:local:P1`) ?? 'null') as { state?: string } | null)?.state ?? null
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))

async function moveWithLiveListener(keep: boolean) {
  UID = keep ? 'alice-keeps' : 'alice-closes'
  asUser(UID)
  ;(await import('@/features/account/lib/session-store')).setSession('signedIn', UID)
  mem.setItem('spert-data', JSON.stringify({
    state: { projects: [proj('P1', 'Keep me'), proj('P2', 'Other')], sprints: [], _originRef: 'o', _changeLog: [], cloudAccountId: '' },
    version: 0,
  }))
  const { moveItems, closeResult } = await import('@/features/account/lib/upload')
  const { listCandidates } = await import('@/features/account/lib/perAccount')
  const { emptyAccountRows, latestAccountRows, publishAccountRows } = await import('@/features/account/lib/accountRows')
  const { subscribeToUserProjects } = await import('@/shared/firebase/firestore-driver')

  const log: string[] = []
  const relists: Promise<unknown>[] = []
  const unsub = subscribeToUserProjects(UID, (docs, confirmed) => {
    publishAccountRows(UID, docs, 'snapshot', confirmed ?? new Set())
    const n = relists.length + 1
    log.push(`raise ${n}: docs ${docs.size}, record ${recState()}`)
    relists.push(listCandidates(UID, latestAccountRows(UID) ?? emptyAccountRows()).then(() => {
      log.push(`listing ${n} done: browser ${browserIds().join(',')}, record ${recState()}`)
    }))
  })
  try {
    for (let i = 0; i < 60 && relists.length === 0; i++) await wait(50) // the listener's first raise
    const results = await moveItems(UID, [{ src: 'local', id: 'P1' }])
    log.push(`move returned: ${results.map((r) => r.status).join(',')}, record ${recState()}`)
    await wait(1000) // the server's acknowledgement raises again
    await Promise.all(relists)
    log.push(`before Close: browser ${browserIds().join(',')}, record ${recState()}`)
    const before = { browser: browserIds(), record: recState(), raises: relists.length }
    const outcome = await closeResult(UID, results, keep)
    log.push(`Close(keep=${keep}): ${JSON.stringify(outcome)}, browser ${browserIds().join(',')}, record ${recState()}`)
    console.log(`[FX2 emu keep=${keep}]\n  ${log.join('\n  ')}`)
    return { results, before, outcome, accountIds: await rawIds('spertforecaster_projects') }
  } finally {
    unsub()
  }
}

describe.skipIf(!EMULATOR_PORT)('FX2 on the emulator: the real listener re-lists during the move; Close decides', () => {
  beforeAll(() => {
    ;(globalThis as { localStorage?: Storage }).localStorage = mem
  })
  beforeEach(async () => {
    mem.clear()
    await clearEmulator()
  })

  it('Keep ticked: after the snapshots of the move\'s own create, the copy is still here at Close, and stays', async () => {
    const { results, before, outcome, accountIds } = await moveWithLiveListener(true)
    expect(results.map((r) => r.status)).toEqual(['moved'])
    expect(before.raises).toBeGreaterThanOrEqual(2) // the first raise, and at least one from the move's create
    expect(before).toMatchObject({ browser: ['P1', 'P2'], record: 'moved' })
    expect(outcome).toEqual({ removed: 0, kept: 1, stayed: 0 })
    expect([browserIds(), recState(), mem.getItem('spert_acct:movedLine')]).toEqual([['P1', 'P2'], 'kept', null])
    expect(accountIds).toHaveLength(1)
  }, 30000)

  it('Keep not ticked: the copy is still here at Close, and Close removes it', async () => {
    const { results, before, outcome, accountIds } = await moveWithLiveListener(false)
    expect(results.map((r) => r.status)).toEqual(['moved'])
    expect(before.raises).toBeGreaterThanOrEqual(2)
    expect(before).toMatchObject({ browser: ['P1', 'P2'], record: 'moved' })
    expect(outcome).toEqual({ removed: 1, kept: 0, stayed: 0 })
    expect([browserIds(), recState()]).toEqual([['P2'], null])
    expect(JSON.parse(mem.getItem('spert_acct:movedLine')!)).toMatchObject({ n: 1 })
    expect(accountIds).toHaveLength(1)
  }, 30000)
})
