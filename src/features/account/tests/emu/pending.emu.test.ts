// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.
// @vitest-environment node

// FX13 on the Firestore EMULATOR with the real driver and the real snapshot listener (Rev-ACCT-FCPR-C-10; C's
// `logs/emu-pending-snapshot.log`): a held unsent change is not removed on the evidence of a snapshot that carries this
// client's own unsent write. The client goes offline (`disableNetwork`), re-enters the held value, and the listener
// raises the pending copy; the listing keeps the hold. The instance then ends with the write unsent: the server still
// holds the old value, and so does the hold. Controls: the same value written by the server (another device) and
// confirmed by a snapshot, and this client's own acknowledged write read at the next settle, both remove the hold.
//
// Skipped unless the emulator is up. To run (ports 9500–9509; `firebase.json` names the deployed rules in place):
//   firebase emulators:start --only firestore --project demo-acct-fx13 --config <evidence>/fx2/firebase.json
//   FX_EMULATOR_PORT=9500 FX_EMULATOR_PROJECT=demo-acct-fx13 npx vitest run src/features/account/tests/emu/pending.emu.test.ts
import { describe, it, expect, beforeAll, beforeEach, vi } from 'vitest'
import { disableNetwork, doc, setDoc, terminate } from 'firebase/firestore'
import type { Sprint } from '@/shared/types'
import { EMULATOR_PORT, MemStorage, PROJECT_ID, asUser, clearEmulator, rawSet, setEmulatorProject } from './emu'

vi.mock('@/shared/firebase/config', async () => (await import('./emu')).config)
vi.mock('sonner', () => ({ toast: Object.assign(() => {}, { error: () => {}, warning: () => {}, success: () => {}, info: () => {} }) }))

setEmulatorProject('pending') // its own project id: the other emulator files may run at the same time

const P = 'spertforecaster_projects'
const mem = new MemStorage()
const P0 = { id: 'p-acct', name: 'Harbor', unitOfMeasure: 'points', createdAt: '2026-11-01T10:00:00.000Z', updatedAt: '2026-11-02T10:00:00.000Z' }
const spr = (doneValue: number, updatedAt: string): Sprint => ({
  id: 's-1', projectId: 'p-acct', sprintNumber: 1, sprintStartDate: '2026-11-02', sprintFinishDate: '2026-11-13', doneValue,
  includedInForecast: true, createdAt: '2026-11-13T10:00:00.000Z', updatedAt,
})
const S0 = [spr(8, '2026-11-13T10:00:00.000Z')]
const S1 = [spr(13, '2026-12-01T10:00:00.000Z')] // the held change
const heldKey = (uid: string) => `spert_acct:unsent:${uid}:held-1`
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))

async function accountDoc(uid: string, sprints: Sprint[]): Promise<Record<string, unknown>> {
  const { projectToFirestoreDoc } = await import('@/shared/firebase/firestore-converters')
  return projectToFirestoreDoc(P0, sprints, uid) as unknown as Record<string, unknown>
}

/** The server's value, read with rules bypassed (the emulator's owner token). */
async function serverDoneValue(): Promise<number> {
  const r = await fetch(`http://127.0.0.1:${EMULATOR_PORT}/v1/projects/${PROJECT_ID}/databases/(default)/documents/${P}/p-acct`, {
    headers: { Authorization: 'Bearer owner' },
  })
  const j = (await r.json()) as { fields: { sprints: { arrayValue: { values: { mapValue: { fields: { doneValue: { integerValue: string } } } }[] } } } }
  return Number(j.fields.sprints.arrayValue.values[0].mapValue.fields.doneValue.integerValue)
}

/** Alice signed in: the server holds Harbor at 8, her hold at 13; the settle's read and the listener as the sync runs them. */
async function signedIn(uid: string) {
  await rawSet(P, 'p-acct', await accountDoc(uid, S0))
  mem.setItem(heldKey(uid), JSON.stringify({ sourceId: 'p-acct', name: 'Harbor', shared: false, heldAt: 1, project: P0, sprints: S1 }))
  const db = asUser(uid)
  ;(await import('@/features/account/lib/session-store')).setSession('signedIn', uid)
  const driver = await import('@/shared/firebase/firestore-driver')
  const rowsMod = await import('@/features/account/lib/accountRows')
  const { runPerAccountPhase, listCandidates } = await import('@/features/account/lib/perAccount')
  const confirmed = new Set<string>()
  const docs = await driver.loadProjects(uid, confirmed)
  rowsMod.publishAccountRows(uid, docs, 'load', confirmed)
  const phase = await runPerAccountPhase({ uid, rows: rowsMod.latestAccountRows(uid)!, settledByRestoreWithHint: false, inviteTokenPresent: false })
  const raises: string[] = []
  const unsub = driver.subscribeToUserProjects(uid, (d, c) => {
    rowsMod.publishAccountRows(uid, d, 'snapshot', c ?? new Set())
    const row = d.get('p-acct') as { sprints?: { doneValue?: number }[] } | undefined
    raises.push(`doneValue ${row?.sprints?.[0]?.doneValue}, confirmed ${c?.has('p-acct') ?? false}`)
  })
  for (let i = 0; i < 100 && raises.length === 0; i++) await wait(50)
  const listing = async () => listCandidates(uid, rowsMod.latestAccountRows(uid)!)
  const rowNow = () => rowsMod.latestAccountRows(uid)?.get('p-acct') as { sprints: { doneValue: number }[] } | undefined
  const until = async (ok: () => boolean) => { for (let i = 0; i < 100 && !ok(); i++) await wait(50) }
  return { db, phase, raises, unsub, listing, rowNow, until, rowsMod, driver, runPerAccountPhase }
}

describe.skipIf(!EMULATOR_PORT)('FX13 on the emulator: a pending snapshot never removes a hold', () => {
  beforeAll(() => {
    ;(globalThis as { localStorage?: Storage }).localStorage = mem
  })
  beforeEach(async () => {
    mem.clear()
    await clearEmulator()
  })

  it('offline, the held value re-entered: the snapshot carries it, pending; the hold stays; the server never has it', async () => {
    const uid = 'alice-offline'
    const s = await signedIn(uid)
    expect(s.phase.candidates.map((c) => [c.src, c.name, c.counted])).toEqual([['unsent', 'Harbor', true]])
    await disableNetwork(s.db)
    const unsent = setDoc(doc(s.db, P, 'p-acct'), await accountDoc(uid, S1)).catch((e: { code?: string }) => e.code)
    await s.until(() => s.rowNow()?.sprints[0].doneValue === 13)
    const rows = s.rowsMod.latestAccountRows(uid)!
    expect([s.rowNow()?.sprints[0].doneValue, rows.confirmed.has('p-acct')]).toEqual([13, false])
    const l = await s.listing()
    expect([mem.getItem(heldKey(uid)) !== null, l.candidates.map((c) => [c.src, c.name, c.counted])])
      .toEqual([true, [['unsent', 'Harbor', true]]])
    s.unsub()
    await terminate(s.db) // the page's instance ends with the write unsent
    console.log('[FX13 emu offline]', JSON.stringify({ raises: s.raises, unsentWrite: await Promise.race([unsent, wait(200).then(() => 'never settled')]) }))
    expect([await serverDoneValue(), mem.getItem(heldKey(uid)) !== null]).toEqual([8, true])
  }, 30000)

  it('control: the server gets the value (another device); a confirmed snapshot identifies the hold, removed', async () => {
    const uid = 'alice-other-device'
    const s = await signedIn(uid)
    await rawSet(P, 'p-acct', await accountDoc(uid, S1))
    await s.until(() => s.rowNow()?.sprints[0].doneValue === 13)
    expect(s.rowsMod.latestAccountRows(uid)!.confirmed.has('p-acct')).toBe(true)
    const l = await s.listing()
    s.unsub()
    console.log('[FX13 emu other device]', JSON.stringify({ raises: s.raises }))
    expect([mem.getItem(heldKey(uid)), l.candidates]).toEqual([null, []])
  }, 30000)

  it('control: this client\'s own write, acknowledged, is confirmed at the next settle\'s read; the hold is removed', async () => {
    const uid = 'alice-online'
    const s = await signedIn(uid)
    await setDoc(doc(s.db, P, 'p-acct'), await accountDoc(uid, S1))
    await wait(500) // any raise from the acknowledgement
    const afterAck = { row: s.rowNow()?.sprints[0].doneValue, confirmed: s.rowsMod.latestAccountRows(uid)!.confirmed.has('p-acct') }
    s.unsub()
    const confirmed = new Set<string>()
    const docs = await s.driver.loadProjects(uid, confirmed)
    s.rowsMod.publishAccountRows(uid, docs, 'load', confirmed)
    const r = await s.runPerAccountPhase({ uid, rows: s.rowsMod.latestAccountRows(uid)!, settledByRestoreWithHint: false, inviteTokenPresent: false })
    console.log('[FX13 emu own write]', JSON.stringify({ raises: s.raises, afterAck, nextRead: [...confirmed] }))
    expect([await serverDoneValue(), mem.getItem(heldKey(uid)), r.candidates]).toEqual([13, null, []])
  }, 30000)
})
