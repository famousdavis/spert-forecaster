// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

// The persist router (BUILD-SPEC §3): the session decides where the stores read and write.
import { describe, it, expect, beforeEach, vi } from 'vitest'
import {
  projectStorage,
  settingsStorage,
  setPersistTarget,
  resetPersistTargetForTests,
  getPersistTarget,
} from '../lib/persistTarget'

const env = (state: Record<string, unknown>) => ({ state, version: 0 })
const raw = (state: Record<string, unknown>) => JSON.stringify(env(state))
const OWN = { projects: [{ id: 'p1' }], sprints: [], _originRef: 'o-1', _changeLog: [], cloudAccountId: '' }
const VIEW = { projects: [{ id: 'a1' }], sprints: [], _originRef: 'o-1', _changeLog: [{ t: 1, op: 'add' }], cloudAccountId: 'uid-X' }

function legacyKeys(): string[] {
  const out: string[] = []
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i)!
    if (k.startsWith('spert_acct:legacy:')) out.push(k)
  }
  return out
}

beforeEach(() => {
  localStorage.clear()
  vi.restoreAllMocks()
  resetPersistTargetForTests()
  vi.unstubAllEnvs()
})

describe('the initial target', () => {
  it("is 'account' with the hint and Firebase configured, else 'browser'", () => {
    vi.stubEnv('NEXT_PUBLIC_FIREBASE_API_KEY', 'k')
    vi.stubEnv('NEXT_PUBLIC_FIREBASE_PROJECT_ID', 'p')
    localStorage.setItem('spert_acct:hint', '1')
    expect(getPersistTarget()).toBe('account')
    resetPersistTargetForTests()
    localStorage.removeItem('spert_acct:hint')
    expect(getPersistTarget()).toBe('browser')
  })

  it("is 'browser' with the hint but no Firebase in the build", () => {
    vi.stubEnv('NEXT_PUBLIC_FIREBASE_API_KEY', '')
    localStorage.setItem('spert_acct:hint', '1')
    expect(getPersistTarget()).toBe('browser')
  })
})

describe('the project store, browser target', () => {
  beforeEach(() => setPersistTarget('browser'))

  it('reads and writes spert-data as this browser’s own', () => {
    localStorage.setItem('spert-data', raw(OWN))
    expect(projectStorage.getItem('spert-data')).toEqual(env(OWN))
    projectStorage.setItem('spert-data', env({ ...OWN, projects: [] }))
    expect(JSON.parse(localStorage.getItem('spert-data')!).state.projects).toEqual([])
  })

  it('a store awaiting its decision is neither shown nor written (F2)', () => {
    localStorage.setItem('spert-data', raw(VIEW))
    localStorage.setItem('spert_acct:legacyDecide', '1')
    const before = localStorage.getItem('spert-data')
    expect((projectStorage.getItem('spert-data') as { state: { projects: unknown[] } }).state.projects).toEqual([])
    vi.spyOn(console, 'error').mockImplementation(() => {})
    projectStorage.setItem('spert-data', env(OWN))
    expect(localStorage.getItem('spert-data')).toBe(before)
    expect(legacyKeys()).toEqual([])
  })

  it('an account view an old tab wrote is moved aside for its account, never shown (C-03), and not twice', () => {
    localStorage.setItem('spert-data', raw(VIEW))
    const shown = projectStorage.getItem('spert-data') as { state: Record<string, unknown> }
    expect(shown.state.projects).toEqual([])
    expect(shown.state._originRef).toBe('o-1')
    const keys = legacyKeys()
    expect(keys).toHaveLength(1)
    expect(keys[0]).toMatch(/^spert_acct:legacy:uid-X:\d+$/)
    const rec = JSON.parse(localStorage.getItem(keys[0]!)!)
    expect(rec.origin).toBe('later')
    expect(rec.raw).toBe(raw(VIEW))
    expect(JSON.parse(localStorage.getItem('spert-data')!).state).toMatchObject({ projects: [], cloudAccountId: '' })
    // The same bytes again (an old tab rewrites them): no second record.
    localStorage.setItem('spert-data', raw(VIEW))
    projectStorage.getItem('spert-data')
    expect(legacyKeys()).toHaveLength(1)
  })

  it('when the move aside fails, the account view is left as it was: not shown, not written over (I1)', () => {
    localStorage.setItem('spert-data', raw(VIEW))
    const orig = Storage.prototype.setItem
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (this: Storage, k: string, v: string) {
      if (k.startsWith('spert_acct:legacy:')) throw new Error('QuotaExceededError')
      return orig.call(this, k, v)
    })
    vi.spyOn(console, 'error').mockImplementation(() => {})
    expect((projectStorage.getItem('spert-data') as { state: { projects: unknown[] } }).state.projects).toEqual([])
    projectStorage.setItem('spert-data', env(OWN))
    expect(localStorage.getItem('spert-data')).toBe(raw(VIEW))
  })
})

describe('the project store, account target', () => {
  it('reads nothing and writes nothing: no account cache (I8), the browser store untouched (I4, I12)', () => {
    localStorage.setItem('spert-data', raw(OWN))
    setPersistTarget('account')
    expect(projectStorage.getItem('spert-data')).toBeNull()
    projectStorage.setItem('spert-data', env(VIEW))
    expect(localStorage.getItem('spert-data')).toBe(raw(OWN))
  })
})

describe('the settings store', () => {
  const BROWSER = { suppressLocalStorageWarning: true, trialCount: 5000, exportName: 'Mine' }

  it('account target: only the per-device switch is read, and only it is written into the browser record', () => {
    localStorage.setItem('spert-settings', raw(BROWSER))
    setPersistTarget('account')
    expect(settingsStorage.getItem('spert-settings')).toEqual(env({ suppressLocalStorageWarning: true }))
    settingsStorage.setItem('spert-settings', env({ suppressLocalStorageWarning: false, trialCount: 50000, exportName: 'Account' }))
    expect(JSON.parse(localStorage.getItem('spert-settings')!).state).toEqual({ ...BROWSER, suppressLocalStorageWarning: false })
  })

  it('browser target, awaiting a decision: the account-held fields are neither shown nor written', () => {
    localStorage.setItem('spert-settings', raw(BROWSER))
    localStorage.setItem('spert_acct:legacyDecide', '1')
    setPersistTarget('browser')
    expect(settingsStorage.getItem('spert-settings')).toEqual(env({ suppressLocalStorageWarning: true }))
    settingsStorage.setItem('spert-settings', env({ suppressLocalStorageWarning: true, trialCount: 1000 }))
    expect(JSON.parse(localStorage.getItem('spert-settings')!).state.trialCount).toBe(5000)
  })

  it('browser target: the whole record, as today', () => {
    localStorage.setItem('spert-settings', raw(BROWSER))
    setPersistTarget('browser')
    expect(settingsStorage.getItem('spert-settings')).toEqual(env(BROWSER))
  })
})
