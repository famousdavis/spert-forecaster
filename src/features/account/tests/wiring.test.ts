// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

// Two wiring facts of the account adoption (ACCT26, v0.56.0):
// 1. The mode key is gone from the app: only keys.ts, boot.ts and decide.ts may name it (Step 1b §3's guard).
// 2. Both persisted stores import persistTarget.ts, whose evaluation runs the boot phase, BEFORE they hydrate (the GO
//    accepted the boot's move from storage.ts to persistTarget.ts on condition that a test holds the order).
import { describe, it, expect, beforeEach, vi } from 'vitest'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'

const SRC = join(import.meta.dirname, '..', '..', '..')
const files = (d: string): string[] => readdirSync(d).flatMap((n) => {
  const p = join(d, n)
  return statSync(p).isDirectory() ? files(p) : [p]
})
const source = files(SRC).filter((f) => /\.tsx?$/.test(f) && !/\.test\.tsx?$/.test(f) && !f.includes('__fakes__'))
const rel = (f: string) => relative(SRC, f).split('\\').join('/')

describe('the retired mode key (Step 1b §3)', () => {
  const ALLOWED = ['features/account/lib/boot.ts', 'features/account/lib/decide.ts', 'features/account/lib/keys.ts']
  const naming = source.filter((f) => /spert-storage-mode|LEGACY_MODE_KEY/.test(readFileSync(f, 'utf8'))).map(rel).sort()

  it('is named by no module but keys.ts, boot.ts and decide.ts (known-bad: a mode reader left behind)', () => {
    expect(naming.filter((f) => !ALLOWED.includes(f))).toEqual([])
  })

  it('CONTROL — the scan reads the tree, and finds the key where it is defined', () => {
    expect(source.length).toBeGreaterThan(150)
    expect(naming).toContain('features/account/lib/keys.ts')
    expect(readFileSync(join(SRC, 'features/account/lib/keys.ts'), 'utf8')).toMatch(/LEGACY_MODE_KEY = 'spert-storage-mode'/)
  })

  it('no module imports the deleted mode store or hook', () => {
    const importing = source.filter((f) => /storage-mode-store|hooks\/useStorageMode|getStorageMode/.test(readFileSync(f, 'utf8'))).map(rel)
    expect(importing).toEqual([])
  })
})

describe('the boot phase runs before either store hydrates', () => {
  it('both stores import persistTarget.ts and hand its storage to persist (structural)', () => {
    for (const store of ['shared/state/project-store.ts', 'shared/state/settings-store.ts']) {
      const s = readFileSync(join(SRC, store), 'utf8')
      expect(s, store).toMatch(/from '@\/features\/account\/lib\/persistTarget'/)
      expect(s, store).toMatch(/^\s*storage: (projectStorage|settingsStorage) as unknown as PersistStorage<\w+>,$/m)
    }
  })

  beforeEach(() => {
    localStorage.clear()
    vi.resetModules()
    vi.unstubAllEnvs()
  })

  it('a v0.55.1 cloud-mode store is unshown at the first hydration (behavioural: the boot ran first)', async () => {
    // The boot has never run here. If either store hydrated before it, it would show the account's view and its
    // Export Attribution as this browser's own.
    localStorage.setItem('spert-storage-mode', 'cloud')
    localStorage.setItem('spert-data', JSON.stringify({ state: { projects: [{ id: 'a1', name: 'A' }], sprints: [], _originRef: 'o', _changeLog: [], cloudAccountId: '' }, version: 0 }))
    localStorage.setItem('spert-settings', JSON.stringify({ state: { exportName: 'Theo', exportId: 'T1', trialCount: 5000 }, version: 0 }))
    const { useProjectStore } = await import('@/shared/state/project-store')
    const { useSettingsStore } = await import('@/shared/state/settings-store')
    expect(localStorage.getItem('spert_acct:boot')).toBe('1')
    expect(localStorage.getItem('spert_acct:legacyDecide')).toBe('1')
    expect([useProjectStore.getState().projects, useSettingsStore.getState().exportName]).toEqual([[], ''])
  })

  it('CONTROL — a local-mode store hydrates as this browser\'s own', async () => {
    localStorage.setItem('spert-data', JSON.stringify({ state: { projects: [{ id: 'p1', name: 'P' }], sprints: [], _originRef: 'o', _changeLog: [], cloudAccountId: '' }, version: 0 }))
    const { useProjectStore } = await import('@/shared/state/project-store')
    expect(useProjectStore.getState().projects.map((p) => p.id)).toEqual(['p1'])
  })
})
