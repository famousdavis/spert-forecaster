// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

// ACCT26 (§8.1 K8): every driver send is reported to the write registry with its kind and project; a debounced save is
// named, unsent, by debouncedWrites(); the upload's create is a `move`, never holdable.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

const never = () => new Promise<void>(() => {})
const mockSetDoc = vi.fn(never)
const mockDeleteDoc = vi.fn(never)
vi.mock('./config', () => ({ db: { __db: true }, auth: null }))
vi.mock('sonner', () => ({ toast: { error: vi.fn() } }))
vi.mock('firebase/firestore', async () => {
  const actual = await vi.importActual<typeof import('firebase/firestore')>('firebase/firestore')
  return {
    ...actual,
    doc: (_db: unknown, col: string, id: string) => ({ path: `${col}/${id}` }),
    setDoc: (...args: unknown[]) => mockSetDoc(...(args as [])),
    deleteDoc: (...args: unknown[]) => mockDeleteDoc(...(args as [])),
  }
})

import {
  cancelPendingSaves, debouncedWrites, deleteProject, saveProject, saveProjectImmediate, saveProjectUpdateImmediate, saveSettings,
  SAVE_DEBOUNCE_MS,
} from './firestore-driver'
import { holdableIds, outstanding, reset } from '@/features/account/lib/writeRegistry'
import type { FirestoreProjectDoc, FirestoreSettingsDoc } from './types'

const DOC = { name: 'x', owner: 'u', members: {} } as unknown as FirestoreProjectDoc
const kinds = () => outstanding().map((e) => [e.kind, e.projectId ?? null])

beforeEach(() => {
  vi.useFakeTimers()
  reset()
})
afterEach(() => {
  cancelPendingSaves()
  vi.useRealTimers()
})

describe('the driver reports every send (K8)', () => {
  it('a create, a move, a masked update and a delete each carry their kind and project', () => {
    void saveProjectImmediate('c', DOC)
    void saveProjectImmediate('m', DOC, { move: true })
    void saveProjectUpdateImmediate('u', DOC)
    void deleteProject('d')
    expect(kinds()).toEqual([['create', 'c'], ['move', 'm'], ['project', 'u'], ['delete', 'd']])
    expect(holdableIds(outstanding()).sort()).toEqual(['c', 'u'])
  })

  it('a debounced save is named unsent while it waits, and reported once it is sent', async () => {
    saveProject('p', DOC)
    saveSettings('uid', {} as FirestoreSettingsDoc)
    expect([debouncedWrites(), kinds()]).toEqual([{ projectIds: ['p'], other: true }, []])
    await vi.advanceTimersByTimeAsync(SAVE_DEBOUNCE_MS)
    expect([debouncedWrites(), kinds()]).toEqual([{ projectIds: [], other: false }, [['project', 'p'], ['settings', null]]])
  })
})
