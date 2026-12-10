// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

// §8 step 2 (L-21): replaceFirestore() terminates the old instance and every importer reads the new one at use.
import { describe, it, expect, vi } from 'vitest'

const H = vi.hoisted(() => ({ made: 0, terminated: [] as unknown[] }))

vi.mock('firebase/app', () => ({ getApps: () => [], initializeApp: () => ({ name: 'app' }) }))
vi.mock('firebase/auth', () => ({ getAuth: () => ({}) }))
vi.mock('firebase/functions', () => ({ getFunctions: () => ({}) }))
vi.mock('firebase/firestore', () => ({
  memoryLocalCache: () => ({}),
  initializeFirestore: () => ({ instance: ++H.made }),
  terminate: async (db: unknown) => { H.terminated.push(db) },
}))

describe('replaceFirestore', () => {
  it('ends the old instance and the live binding names a new one', async () => {
    vi.stubEnv('NEXT_PUBLIC_FIREBASE_API_KEY', 'k')
    vi.stubEnv('NEXT_PUBLIC_FIREBASE_PROJECT_ID', 'p')
    vi.resetModules()
    const config = await import('@/shared/firebase/config')
    const first = config.db
    expect(first).toEqual({ instance: 1 })
    await config.replaceFirestore()
    expect(H.terminated).toEqual([first])
    expect(config.db).toEqual({ instance: 2 })
    expect(config.db).not.toBe(first)
    vi.unstubAllEnvs()
  })
})
