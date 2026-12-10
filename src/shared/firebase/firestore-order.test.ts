// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

// ACCT26 (BUILD-SPEC §7; D24 F6): the two settings writes the sync makes while signed in, against the mergeFields fake
// (`__fakes__/mergefields-firestore.ts`). The person's reorder writes `projectOrder` ALONE, the newest order once per
// run; the ordinary settings save writes Export Attribution with the seven and never touches the colours or the order,
// and reads the values when its timer fires.

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

const fake = vi.hoisted(() => ({ current: null as unknown as ReturnType<typeof import('./__fakes__/mergefields-firestore').createMergeFieldsFirestore> }))

vi.mock('./config', () => ({ db: { __db: true }, auth: null }))
vi.mock('sonner', () => ({ toast: { error: vi.fn() } }))
vi.mock('firebase/firestore', async () => {
  const { createMergeFieldsFirestore } = await import('./__fakes__/mergefields-firestore')
  fake.current = createMergeFieldsFirestore()
  return {
    collection: vi.fn(),
    doc: (...args: [unknown, string, string]) => fake.current.doc(...args),
    getDocs: vi.fn(),
    getDocsFromServer: vi.fn(),
    getDocFromServer: vi.fn(),
    setDoc: (...args: Parameters<typeof fake.current.setDoc>) => fake.current.setDoc(...args),
    deleteDoc: vi.fn(),
    deleteField: () => fake.current.deleteField(),
    FieldPath: (await import('./__fakes__/mergefields-firestore')).FakeFieldPath,
    onSnapshot: vi.fn(),
    query: vi.fn(),
    where: vi.fn(),
  }
})

import { SAVE_DEBOUNCE_MS, cancelPendingSaves, saveProjectOrder, saveSettings } from './firestore-driver'
import { settingsToFirestoreDoc } from './firestore-converters'
import type { FirestoreSettingsDoc } from './types'

const PATH = 'spertforecaster_settings/u1'
const stored = () => fake.current.docs.get(PATH) as Record<string, unknown> | undefined
const tick = () => vi.advanceTimersByTimeAsync(SAVE_DEBOUNCE_MS + 1)
const SEVEN: FirestoreSettingsDoc = {
  autoRecalculate: true, trialCount: 10000, defaultChartFontSize: 'medium', defaultCustomPercentile: 85,
  defaultCustomPercentile2: 50, defaultResultsPercentiles: [50, 80], distributionsEnabled: ['lognormal'],
}
const OTHERS = { projectPrefs: { p1: { color: 'blue' } }, exportName: 'Ada', trialCount: 25000 }

beforeEach(() => {
  vi.useFakeTimers()
  cancelPendingSaves()
  fake.current.reset()
})
afterEach(() => {
  cancelPendingSaves()
  vi.useRealTimers()
})

describe('saveProjectOrder (F6: the person\'s reorder)', () => {
  it('writes projectOrder alone, the newest order of a run of drags, once', async () => {
    fake.current.docs.set(PATH, { ...OTHERS, projectOrder: ['gone', 'a'] })
    const setDoc = vi.spyOn(fake.current, 'setDoc')
    let order = ['a', 'b']
    saveProjectOrder('u1', () => order)
    saveProjectOrder('u1', () => order)
    order = ['b', 'a'] // read when the timer fires
    await tick()
    expect(setDoc).toHaveBeenCalledTimes(1)
    expect(stored()).toEqual({ ...OTHERS, projectOrder: ['b', 'a'] })
  })

  it('creates the document with the order only when there is none', async () => {
    saveProjectOrder('u1', () => ['a'])
    await tick()
    expect(stored()).toEqual({ projectOrder: ['a'] })
  })
})

describe('saveSettings (the seven and Export Attribution)', () => {
  it('reads the values when the timer fires, writes the attribution with the seven, and leaves the colours and order alone', async () => {
    fake.current.docs.set(PATH, { projectPrefs: { p1: { color: 'blue' } }, projectOrder: ['a'] })
    let values = { ...SEVEN, exportName: 'Early', exportId: 'E-1' } as Parameters<typeof settingsToFirestoreDoc>[0]
    saveSettings('u1', () => settingsToFirestoreDoc(values))
    values = { ...values, exportName: 'Late' }
    await tick()
    expect(stored()).toEqual({ ...SEVEN, exportName: 'Late', exportId: 'E-1', projectPrefs: { p1: { color: 'blue' } }, projectOrder: ['a'] })
  })
})
