// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

// The boot phase (BUILD-SPEC §2; contract §3.4, D24 W-Q0, F2). Runs once per browser, moves nothing.
import { describe, it, expect, beforeEach, vi } from 'vitest'
import { runBootPhase } from '../lib/boot'
import { TOS_VERSION } from '@/features/auth/lib/tos'

const DATA = JSON.stringify({ state: { projects: [{ id: 'p1', name: 'Mine' }], sprints: [], _originRef: 'o', _changeLog: [], cloudAccountId: '' }, version: 0 })

function snapshot(): Record<string, string> {
  const out: Record<string, string> = {}
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i)!
    out[k] = localStorage.getItem(k)!
  }
  return out
}

beforeEach(() => {
  localStorage.clear()
  vi.restoreAllMocks()
})

describe('the boot phase', () => {
  it('a never-signed-in local browser: oldMode local, no hint, nothing else', () => {
    localStorage.setItem('spert-data', DATA)
    runBootPhase()
    expect(localStorage.getItem('spert_acct:boot')).toBe('1')
    expect(localStorage.getItem('spert_acct:oldMode')).toBe('local')
    expect(localStorage.getItem('spert_acct:hint')).toBeNull()
    expect(localStorage.getItem('spert_acct:tosPending')).toBeNull()
    expect(localStorage.getItem('spert_acct:legacyDecide')).toBeNull()
    expect(localStorage.getItem('spert-data')).toBe(DATA)
  })

  it('a stored acceptance of an OLD version (signed in under local mode): local-signed-in and the hint, no tosPending', () => {
    localStorage.setItem('spert_tos_accepted_version', '10-05-2026')
    localStorage.setItem('spert_tos_write_pending', 'true')
    runBootPhase()
    expect(localStorage.getItem('spert_acct:oldMode')).toBe('local-signed-in')
    expect(localStorage.getItem('spert_acct:hint')).toBe('1')
    // K6, Rev-ACCT-FC-L-26: the old 'true' flag never becomes a pending write of the current version.
    expect(localStorage.getItem('spert_acct:tosPending')).toBeNull()
  })

  it('a stored acceptance of the CURRENT version: tosPending "*" (verify once)', () => {
    localStorage.setItem('spert_tos_accepted_version', TOS_VERSION)
    runBootPhase()
    expect(localStorage.getItem('spert_acct:tosPending')).toBe('*')
  })

  it('mode cloud: oldMode cloud, the hint, and legacyDecide; spert-data and spert-settings stay byte for byte (F2: no move)', () => {
    localStorage.setItem('spert-storage-mode', 'cloud')
    localStorage.setItem('spert-data', DATA)
    localStorage.setItem('spert-settings', '{"state":{"exportName":"Ana"},"version":0}')
    runBootPhase()
    expect(localStorage.getItem('spert_acct:oldMode')).toBe('cloud')
    expect(localStorage.getItem('spert_acct:hint')).toBe('1')
    expect(localStorage.getItem('spert_acct:legacyDecide')).toBe('1')
    expect(localStorage.getItem('spert-data')).toBe(DATA)
    expect(localStorage.getItem('spert-settings')).toBe('{"state":{"exportName":"Ana"},"version":0}')
    // The mode key is written only after the decision (F2, L2-03).
    expect(localStorage.getItem('spert-storage-mode')).toBe('cloud')
    expect(Object.keys(snapshot()).filter((k) => k.startsWith('spert_acct:legacy:'))).toEqual([])
  })

  it('runs once: a second run changes no record, and removes the retired pending flag only then (P8)', () => {
    localStorage.setItem('spert-storage-mode', 'cloud')
    localStorage.setItem('spert_tos_write_pending', 'true')
    runBootPhase()
    expect(localStorage.getItem('spert_tos_write_pending')).toBe('true')
    const after1 = snapshot()
    localStorage.setItem('spert-storage-mode', 'local')
    localStorage.setItem('spert_tos_accepted_version', TOS_VERSION)
    runBootPhase()
    const after2 = snapshot()
    for (const k of ['spert_acct:oldMode', 'spert_acct:hint', 'spert_acct:legacyDecide']) expect(after2[k]).toBe(after1[k])
    expect(after2['spert_acct:tosPending']).toBeUndefined()
    expect(after2['spert_tos_write_pending']).toBeUndefined()
  })

  it('writes each record only where absent: a second tab booting at once never changes what the first recorded', () => {
    // The other tab passed the marker check too and wrote its records first, from the same inputs or older ones.
    localStorage.setItem('spert_acct:oldMode', 'local-signed-in')
    localStorage.setItem('spert_acct:tosPending', '{"uid":"u","version":"v"}')
    localStorage.setItem('spert-storage-mode', 'cloud')
    localStorage.setItem('spert_tos_accepted_version', TOS_VERSION)
    runBootPhase()
    expect(localStorage.getItem('spert_acct:oldMode')).toBe('local-signed-in')
    expect(localStorage.getItem('spert_acct:tosPending')).toBe('{"uid":"u","version":"v"}')
  })

  it('never throws, and a marker it could not write leaves no record (the next load retries)', () => {
    localStorage.setItem('spert-storage-mode', 'cloud')
    const err = vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('QuotaExceededError') })
    expect(() => runBootPhase()).not.toThrow()
    vi.mocked(Storage.prototype.setItem).mockRestore()
    expect(localStorage.getItem('spert_acct:boot')).toBeNull()
    expect(localStorage.getItem('spert_acct:legacyDecide')).toBeNull()
    expect(err).toHaveBeenCalled()
  })

  it('reads the legacy mode raw, and an envelope defensively (no release wrote one: Rev-ACCT-FC-L-16)', () => {
    localStorage.setItem('spert-storage-mode', '{"state":{"mode":"cloud"},"version":0}')
    runBootPhase()
    expect(localStorage.getItem('spert_acct:oldMode')).toBe('cloud')
  })
})
