// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

// A page with the real AuthProvider, for the contract tests (ACCOUNT-CONTRACT §14). The calling test file mocks
// Firebase Auth, the instance and the Terms record (each file's `vi.mock` block), and hands this harness the fake
// auth listener. The stores, the router, the shared steps and the registry are real. Synthetic data only.
import { act, cleanup, render } from '@testing-library/react'
import type { ReactNode } from 'react'
import type { User } from 'firebase/auth'
import { AuthProvider, useAuth, type AuthContextValue } from '@/shared/providers/AuthProvider'
import { useProjectStore } from '@/shared/state/project-store'
import { useSettingsStore } from '@/shared/state/settings-store'
import { setPersistTarget } from '../lib/persistTarget'
import { resetSessionForTests } from '../lib/session-store'
import { endSession } from '../lib/sessionEnd'
import type { Project } from '@/shared/types'

export const user = (uid: string) =>
  ({ uid, providerData: [{ providerId: 'google.com' }], displayName: uid, email: `${uid}@example.com` }) as unknown as User

export const T0 = '2026-01-01T00:00:00.000Z'
export const project = (id: string, name = `P-${id}`): Project => ({ id, name, unitOfMeasure: 'pts', createdAt: T0, updatedAt: T0 } as Project)

/** `spert-data` as the persisted project store writes it. */
export const envelope = (ids: string[], cloudAccountId = '') =>
  JSON.stringify({ state: { projects: ids.map((id) => project(id)), sprints: [], _originRef: 'o-1', _changeLog: [], cloudAccountId }, version: 0 })

export const storedProjectIds = (): string[] =>
  ((JSON.parse(localStorage.getItem('spert-data') ?? '{"state":{"projects":[]}}') as { state: { projects: { id: string }[] } }).state.projects).map((p) => p.id)

export const keys = (prefix: string) => Object.keys(localStorage).filter((k) => k.startsWith(prefix))

export const ctx: { current: AuthContextValue | null } = { current: null }
const record = (v: AuthContextValue) => { ctx.current = v }
function Probe() {
  record(useAuth())
  return null
}

/** Let every queued timer and promise run (the auth chain, rehydration, the null echo of a sign-out). */
export const settle = () => act(async () => { for (let i = 0; i < 8; i++) await new Promise((r) => setTimeout(r, 0)) })

export function makePage(listener: () => ((u: unknown) => unknown) | null) {
  const report = async (u: User | null) => {
    await act(async () => { await listener()!(u) })
    await settle()
  }
  /** A page load: no hint → signed out at once; with the hint → restoring. The stores re-read as a page would. */
  async function load(withHint: boolean, children: ReactNode = null) {
    cleanup()
    endSession()
    resetSessionForTests(withHint ? 'restoring' : 'signedOut')
    setPersistTarget('account')
    useProjectStore.setState({ projects: [], sprints: [], _changeLog: [], _originRef: '', forecastInputs: {}, burnUpConfigs: {}, projectRoles: {}, cloudDataLoaded: false } as never)
    if (withHint) localStorage.setItem('spert_acct:hint', '1')
    setPersistTarget(withHint ? 'account' : 'browser')
    await act(async () => {
      await useProjectStore.persist.rehydrate()
      await useSettingsStore.persist.rehydrate()
    })
    const r = render(<AuthProvider><Probe />{children}</AuthProvider>)
    await settle()
    return r
  }
  return { report, load }
}
