// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

// flushProjectSave (A-01, Leave project: flush-first): sends ONE project's pending save now and
// waits for it; reports a failure exactly as the timer would have, never throws; leaves every
// other pending save on its own timer.

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

const mockSetDoc = vi.fn()
vi.mock('./config', () => ({ db: { __db: true }, auth: null }))
vi.mock('sonner', () => ({ toast: { error: vi.fn() } }))
vi.mock('firebase/firestore', async () => {
  const actual = await vi.importActual<typeof import('firebase/firestore')>('firebase/firestore')
  return {
    ...actual,
    doc: (_db: unknown, col: string, id: string) => ({ path: `${col}/${id}` }),
    setDoc: (...args: unknown[]) => mockSetDoc(...args),
  }
})

import { toast } from 'sonner'
import { cancelPendingSaves, flushProjectSave, isProjectSaveOutstanding, saveProject, SAVE_DEBOUNCE_MS } from './firestore-driver'
import { SAVE_FAILED_TEXT } from './firestore-errors'
import type { FirestoreProjectDoc } from './types'

const DOC = { name: 'x' } as unknown as FirestoreProjectDoc
const paths = () => mockSetDoc.mock.calls.map((c) => (c[0] as { path: string }).path)

beforeEach(() => {
  vi.useFakeTimers()
  mockSetDoc.mockReset()
  mockSetDoc.mockResolvedValue(undefined)
  vi.mocked(toast.error).mockClear()
})
afterEach(() => {
  cancelPendingSaves()
  vi.useRealTimers()
})

describe('flushProjectSave', () => {
  it('sends that project\'s pending save at once, settles it, and leaves the other project\'s on its timer', async () => {
    saveProject('p', DOC)
    saveProject('q', DOC)
    await flushProjectSave('p')
    expect(paths()).toEqual(['spertforecaster_projects/p'])
    expect(isProjectSaveOutstanding('p')).toBe(false)
    await vi.advanceTimersByTimeAsync(SAVE_DEBOUNCE_MS * 2)
    expect(paths()).toEqual(['spertforecaster_projects/p', 'spertforecaster_projects/q'])
  })

  it('does nothing when no save of the project is pending', async () => {
    await flushProjectSave('p')
    expect(mockSetDoc).not.toHaveBeenCalled()
  })

  it('a failure is reported as the timer would have (the caller\'s report, else the generic text) and never thrown', async () => {
    mockSetDoc.mockRejectedValue(Object.assign(new Error('no'), { code: 'permission-denied' }))
    const onError = vi.fn()
    saveProject('p', DOC, onError)
    await expect(flushProjectSave('p')).resolves.toBeUndefined()
    expect(onError).toHaveBeenCalledTimes(1)
    saveProject('q', DOC)
    await flushProjectSave('q')
    expect(toast.error).toHaveBeenCalledWith(SAVE_FAILED_TEXT)
  })
})
