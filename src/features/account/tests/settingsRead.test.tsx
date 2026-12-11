// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

// The account's settings read (ACCT26 BUILD-SPEC §7; contract §3.1, I12; the AHP lesson "empty and read-only from the
// settle until read, never cleared by a retry"): every account-held setting is shown at its default and DISABLED
// until the read succeeds, and nothing is sent; a failed read retries on a timer and clears nothing; no document →
// defaults, never the browser's values. Synthetic data only; the Firestore fake refuses what the rules refuse.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { act, cleanup, render, renderHook } from '@testing-library/react'

vi.mock('firebase/firestore', async () => (await import('./acctFake')).firestoreMock())
vi.mock('@/shared/firebase/config', async () => (await import('./acctFake')).configMock())
vi.mock('@/features/settings/components/ExportProjectsSection', () => ({ ExportProjectsSection: () => null }))
vi.mock('@/shared/hooks/useTheme', () => ({ useTheme: () => ({ theme: 'light', effectiveTheme: 'light', setTheme: vi.fn() }) }))

import { SETTINGS, fake, project as acctProject, seedBrowser, seedBrowserSettings } from './acctFake'
import { moveItems } from '../lib/upload'
import { useSettingsStore } from '@/shared/state/settings-store'
import { useProjectStore } from '@/shared/state/project-store'
import { syncBus } from '@/shared/firebase/sync-bus'
import { SettingsTab } from '@/features/settings/components/SettingsTab'
import { ProjectTile } from '@/features/projects/components/ProjectTile'
import { accountHeldEditable, useAccountHeld } from '../lib/accountHeld'
import { forgetAccountSettings, noteAccountSettingsWritten, readAccountSettings } from '../lib/accountSettingsRead'
import { SETTINGS_READ_RETRY_MS, useAccountSettingsRead } from '../hooks/useAccountSettingsRead'
import { resetSessionForTests } from '../lib/session-store'
import { setPersistTarget } from '../lib/persistTarget'
import { currentSessionEnd } from '../lib/sessionEnd'
import type { Project } from '@/shared/types'

const UID = 'uid-alice'
/** The settings store's initial values (its actions left out). */
const initial = () => structuredClone(Object.fromEntries(
  Object.entries(useSettingsStore.getInitialState()).filter(([, v]) => typeof v !== 'function'),
)) as Record<string, unknown>
const signedInUnread = () => {
  resetSessionForTests('signedIn', UID)
  forgetAccountSettings()
}
const markRead = () => act(() => { useAccountHeld.setState({ readFor: UID, projectOrder: null }) })
const accountDoc = () => fake.docs.get(`${SETTINGS}/${UID}`)

beforeEach(() => {
  localStorage.clear()
  fake.reset()
  setPersistTarget('account')
  useSettingsStore.setState({ ...initial(), distributionsEnabled: ['lognormal', 'gamma'], _isCloudUpdate: false })
  useProjectStore.setState({ projects: [], sprints: [] } as never)
  signedInUnread()
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.restoreAllMocks()
  resetSessionForTests('signedOut')
  forgetAccountSettings()
})

// ── Every account-held control is disabled until the read (falsified by enabling any one) ─────────────────────────

const ACCOUNT_HELD_IDS = ['autoRecalculate', 'trialCount', 'defaultFontSize', 'defaultPercentile', 'defaultPercentile2', 'exportName', 'exportId']
const byId = (id: string) => document.getElementById(id) as HTMLInputElement | HTMLSelectElement
const pills = () => Array.from(document.querySelectorAll<HTMLButtonElement>('button')).filter((b) => /^P\d+$/.test(b.textContent ?? ''))
const distributions = () => Array.from(document.querySelectorAll<HTMLInputElement>('input[id^="distribution-"]'))

describe('Settings: read-only until the account\'s settings have been read', () => {
  it('signed in, unread: every account-held control is disabled; the per-device caution and the theme are not', () => {
    render(<SettingsTab />)
    expect(ACCOUNT_HELD_IDS.map((id) => [id, byId(id).disabled])).toEqual(ACCOUNT_HELD_IDS.map((id) => [id, true]))
    expect(pills().length).toBeGreaterThan(0)
    expect(pills().filter((b) => !b.disabled).map((b) => b.textContent)).toEqual([])
    expect(distributions().filter((c) => !c.disabled).map((c) => c.id)).toEqual([])
    expect([byId('warnLocalStorage').disabled, byId('theme').disabled]).toEqual([false, false])
  })

  it('once read, every one of them is enabled (the last checked method keeps its own rule)', () => {
    markRead()
    render(<SettingsTab />)
    expect(ACCOUNT_HELD_IDS.filter((id) => byId(id).disabled)).toEqual([])
    expect(pills().filter((b) => b.disabled)).toEqual([])
    expect(distributions().filter((c) => c.disabled)).toEqual([])
  })

  it('restoring: disabled too; settled signed out: enabled (this browser\'s own)', () => {
    resetSessionForTests('restoring')
    const { unmount } = render(<SettingsTab />)
    expect(ACCOUNT_HELD_IDS.filter((id) => !byId(id).disabled)).toEqual([])
    unmount()
    resetSessionForTests('signedOut')
    render(<SettingsTab />)
    expect(ACCOUNT_HELD_IDS.filter((id) => byId(id).disabled)).toEqual([])
  })
})

describe('Projects: colour, archive and order are read-only until the read', () => {
  const P: Project = { id: 'p1', name: 'Kiln', unitOfMeasure: 'pts', createdAt: 't', updatedAt: 't' }
  const fn = () => {}
  const tile = (archived: boolean) => render(<ul><ProjectTile
    project={P} metaLines={[]} badge={null} deleteBlockedReason={null} deleteReasonId="r" showShare={false}
    isDragged={false} isDropTarget={false} color={undefined} archived={archived} colorOpen={false}
    onColorOpenChange={fn} onPickColor={() => true} onArchive={fn} onUnarchive={fn} onViewHistory={fn}
    onExport={fn} onEdit={fn} onClone={fn} onDelete={fn} onGripDragStart={fn} onDragEnd={fn} onDragOver={fn}
    onDragLeave={fn} onDrop={fn} /></ul>)
  const state = () => {
    const label = (l: string) => document.querySelector<HTMLButtonElement>(`button[aria-label^="${l}"]`)
    return {
      archive: label('Archive Kiln')?.disabled ?? null,
      unarchive: label('Unarchive Kiln')?.disabled ?? null,
      color: label('Tile color for Kiln')!.disabled,
      draggable: document.querySelector('[title="Drag to reorder"]')!.getAttribute('draggable'),
    }
  }

  it('unread: Archive, Unarchive and Tile color disabled, and the grip does not drag', () => {
    tile(false)
    expect(state()).toEqual({ archive: true, unarchive: null, color: true, draggable: 'false' })
    cleanup()
    tile(true)
    expect(state()).toEqual({ archive: null, unarchive: true, color: true, draggable: 'false' })
  })

  it('read: all enabled, the grip drags', () => {
    markRead()
    tile(true)
    expect(state()).toEqual({ archive: null, unarchive: false, color: false, draggable: 'true' })
  })
})

// ── Nothing changes and nothing is sent before the read (each setter's guard) ───────────────────────────────────

describe('the store refuses every account-held change until the read', () => {
  const changes: [string, () => unknown][] = [
    ['autoRecalculate', () => useSettingsStore.getState().setAutoRecalculate(false)],
    ['trialCount', () => useSettingsStore.getState().setTrialCount(50000)],
    ['defaultChartFontSize', () => useSettingsStore.getState().setDefaultChartFontSize('large')],
    ['defaultCustomPercentile', () => useSettingsStore.getState().setDefaultCustomPercentile(12)],
    ['defaultCustomPercentile2', () => useSettingsStore.getState().setDefaultCustomPercentile2(13)],
    ['defaultResultsPercentiles', () => useSettingsStore.getState().setDefaultResultsPercentiles([10])],
    ['distributionsEnabled', () => useSettingsStore.getState().setDistributionsEnabled(['uniform'])],
    ['exportName', () => useSettingsStore.getState().setExportName('Ada')],
    ['exportId', () => useSettingsStore.getState().setExportId('A-1')],
    ['projectPrefs', () => useSettingsStore.getState().setProjectColor('p1', 'blue')],
    ['projectPrefs (archive)', () => useSettingsStore.getState().setProjectArchived('p1', true)],
    ['projectPrefs (clone)', () => useSettingsStore.getState().copyProjectColor('p0', 'p1')],
  ]

  it.each(changes)('%s: unread → unchanged and unsent; read → changed and sent', (field, change) => {
    useSettingsStore.setState({ projectPrefs: { p0: { color: 'teal' } } })
    const emit = vi.spyOn(syncBus, 'emit')
    const before = JSON.stringify(useSettingsStore.getState())
    change()
    expect([JSON.stringify(useSettingsStore.getState()) === before, emit.mock.calls.length]).toEqual([true, 0])
    useAccountHeld.setState({ readFor: UID })
    change()
    expect([JSON.stringify(useSettingsStore.getState()) === before, emit.mock.calls.length > 0]).toEqual([false, true])
    void field
  })

  it('the per-device caution is never refused', () => {
    useSettingsStore.getState().setSuppressLocalStorageWarning(true)
    expect(useSettingsStore.getState().suppressLocalStorageWarning).toBe(true)
  })

  it('a reorder: unread → unchanged and unsent; read → reordered, the order event sent', () => {
    const p = (id: string) => ({ id, name: id, unitOfMeasure: 'pts', createdAt: 't', updatedAt: 't' }) as Project
    useProjectStore.setState({ projects: [p('a'), p('b')] } as never)
    const emit = vi.spyOn(syncBus, 'emit')
    useProjectStore.getState().reorderProjects(['b', 'a'])
    expect([useProjectStore.getState().projects.map((x) => x.id), emit.mock.calls]).toEqual([['a', 'b'], []])
    useAccountHeld.setState({ readFor: UID })
    useProjectStore.getState().reorderProjects(['b', 'a'])
    expect([useProjectStore.getState().projects.map((x) => x.id), emit.mock.calls]).toEqual([['b', 'a'], [[{ type: 'order:save' }]]])
  })

  it('the guard is the session\'s: signed out, editable; restoring, not; signed in as someone else than was read, not', () => {
    useAccountHeld.setState({ readFor: 'uid-bob' })
    expect(accountHeldEditable()).toBe(false)
    resetSessionForTests('restoring')
    expect(accountHeldEditable()).toBe(false)
    resetSessionForTests('signedOut')
    expect(accountHeldEditable()).toBe(true)
  })
})

// ── The read ───────────────────────────────────────────────────────────────────────────────────────────────────────

const BROWSER = {
  autoRecalculate: false, trialCount: 50000, defaultChartFontSize: 'large', defaultCustomPercentile: 11,
  defaultCustomPercentile2: 22, defaultResultsPercentiles: [10], distributionsEnabled: ['uniform'],
  exportName: 'Browser Person', exportId: 'B-9', suppressLocalStorageWarning: true, projectPrefs: { b1: { color: 'pink' } },
}
const shownAccountHeld = () => {
  const s = useSettingsStore.getState() as unknown as Record<string, unknown>
  const keys = ['autoRecalculate', 'trialCount', 'defaultChartFontSize', 'defaultCustomPercentile', 'defaultCustomPercentile2',
    'defaultResultsPercentiles', 'distributionsEnabled', 'exportName', 'exportId', 'projectPrefs']
  return Object.fromEntries(keys.map((k) => [k, s[k]]))
}
const DEFAULTS = (() => {
  const d = initial()
  return { ...Object.fromEntries(Object.keys(BROWSER).filter((k) => k !== 'suppressLocalStorageWarning').map((k) => [k, d[k]])) }
})()

describe('readAccountSettings', () => {
  it('I12: no document → every default, never the browser record\'s values; the browser record is untouched; editable', async () => {
    seedBrowserSettings(BROWSER)
    await useSettingsStore.persist.rehydrate() // signed in: only the per-device field is read from the browser record
    const before = localStorage.getItem('spert-settings')
    await readAccountSettings(UID, currentSessionEnd())
    expect(shownAccountHeld()).toEqual(DEFAULTS)
    expect([localStorage.getItem('spert-settings') === before, accountHeldEditable(), useAccountHeld.getState().projectOrder]).toEqual([true, true, null])
  })

  it('a document: its usable fields shown, the rest at their defaults; the colours sanitised; its order held; from the server', async () => {
    fake.docs.set(`${SETTINGS}/${UID}`, {
      trialCount: 25000, exportName: 'Ada', distributionsEnabled: ['nope'], defaultCustomPercentile: 'x',
      projectPrefs: { a1: { color: 'blue' }, a2: { color: 'plaid' } }, projectOrder: ['a2', 'a1'],
    })
    await readAccountSettings(UID, currentSessionEnd())
    expect(shownAccountHeld()).toEqual({ ...DEFAULTS, trialCount: 25000, exportName: 'Ada', projectPrefs: { a1: { color: 'blue' } } })
    expect([useAccountHeld.getState().projectOrder, fake.state.gets]).toEqual([['a2', 'a1'], [`${SETTINGS}/${UID}`]])
  })

  it('the read writes nothing to the account (I12)', async () => {
    const setDoc = vi.spyOn(fake, 'setDoc')
    await readAccountSettings(UID, currentSessionEnd())
    expect([setDoc.mock.calls.length, accountDoc()]).toEqual([0, undefined])
  })

  it('a second read for an account already read applies nothing (a second effect\'s read, answered later)', async () => {
    fake.docs.set(`${SETTINGS}/${UID}`, { trialCount: 25000 })
    await readAccountSettings(UID, currentSessionEnd())
    useSettingsStore.getState().setTrialCount(5000)
    expect(await readAccountSettings(UID, currentSessionEnd())).toBe('read')
    expect(useSettingsStore.getState().trialCount).toBe(5000)
  })

  it('a read answered after its session ended applies nothing', async () => {
    fake.docs.set(`${SETTINGS}/${UID}`, { trialCount: 25000 })
    const r = readAccountSettings(UID, currentSessionEnd())
    resetSessionForTests('signedOut')
    expect([await r, useSettingsStore.getState().trialCount, useAccountHeld.getState().readFor]).toEqual(['stale', 10000, null])
  })
})

describe('useAccountSettingsRead: once per account, retried on a timer, never cleared by a retry', () => {
  it('a failed read retries with no click; the failures clear nothing and leave it read-only; then it is shown', async () => {
    vi.useFakeTimers()
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    fake.docs.set(`${SETTINGS}/${UID}`, { trialCount: 25000, exportName: 'Ada' })
    fake.state.failSettingsReads = true
    // What the page shows before the read (here a value a careless retry would reset).
    act(() => { useSettingsStore.setState({ exportName: 'shown before' }) })
    const shown = JSON.stringify(useSettingsStore.getState())
    renderHook(() => useAccountSettingsRead(UID))
    await act(async () => { await vi.advanceTimersByTimeAsync(SETTINGS_READ_RETRY_MS[0] + SETTINGS_READ_RETRY_MS[1]) })
    expect(fake.state.gets.length).toBe(3)
    expect([JSON.stringify(useSettingsStore.getState()) === shown, accountHeldEditable()]).toEqual([true, false])
    fake.state.failSettingsReads = false
    await act(async () => { await vi.advanceTimersByTimeAsync(SETTINGS_READ_RETRY_MS[2]) })
    expect([useSettingsStore.getState().trialCount, accountHeldEditable(), fake.state.gets.length]).toEqual([25000, true, 4])
  })

  it('once per account: a later mount for the same account reads nothing and resets nothing', async () => {
    fake.docs.set(`${SETTINGS}/${UID}`, { trialCount: 25000 })
    const first = renderHook(() => useAccountSettingsRead(UID))
    await act(async () => { await new Promise((r) => setTimeout(r, 0)) })
    first.unmount()
    act(() => { useSettingsStore.getState().setTrialCount(5000) })
    renderHook(() => useAccountSettingsRead(UID))
    await act(async () => { await new Promise((r) => setTimeout(r, 0)) })
    expect([fake.state.gets.length, useSettingsStore.getState().trialCount]).toEqual([1, 5000])
  })

  it('signed out (null): no read', async () => {
    renderHook(() => useAccountSettingsRead(null))
    await act(async () => { await new Promise((r) => setTimeout(r, 0)) })
    expect(fake.state.gets).toEqual([])
  })
})

describe('writes made on the person\'s behalf are shown (W-Q2 fill, a ticked move)', () => {
  it('before the read: queued, then shown over the read\'s empty value and default', async () => {
    noteAccountSettingsWritten(UID, { exportName: 'Held Name', trialCount: 5000, projectOrder: ['x'], projectPrefs: { n1: { color: 'teal' } } })
    expect(useSettingsStore.getState().exportName).toBe('')
    await readAccountSettings(UID, currentSessionEnd())
    expect([useSettingsStore.getState().exportName, useSettingsStore.getState().trialCount, useAccountHeld.getState().projectOrder, useSettingsStore.getState().projectPrefs])
      .toEqual(['Held Name', 5000, ['x'], { n1: { color: 'teal' } }])
  })

  it('after the read: shown at once, but never over what the person has set since', async () => {
    fake.docs.set(`${SETTINGS}/${UID}`, { exportId: 'Mine' })
    await readAccountSettings(UID, currentSessionEnd())
    act(() => { useSettingsStore.getState().setTrialCount(25000) })
    noteAccountSettingsWritten(UID, { exportName: 'Filled', exportId: 'Other', trialCount: 5000 })
    expect([useSettingsStore.getState().exportName, useSettingsStore.getState().exportId, useSettingsStore.getState().trialCount])
      .toEqual(['Filled', 'Mine', 25000])
  })
})

describe('a ticked move\'s settings write is shown (colour under the new id, the order)', () => {
  it('read first: the moved project\'s colour and the account\'s new order appear at once', async () => {
    await readAccountSettings(UID, currentSessionEnd())
    seedBrowser([acctProject('p1', 'One')])
    seedBrowserSettings({ projectPrefs: { p1: { color: 'purple' } } })
    const [r] = await moveItems(UID, [{ src: 'local', id: 'p1' }], { shownOrder: () => ['a-1'] })
    const id = (r as { accountId: string }).accountId
    expect([useSettingsStore.getState().projectPrefs[id], useAccountHeld.getState().projectOrder]).toEqual([{ color: 'purple' }, ['a-1', id]])
  })
})
