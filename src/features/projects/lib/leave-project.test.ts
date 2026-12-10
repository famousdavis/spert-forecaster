// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

// Leave project after its write (A-01), with the REAL driver and the REAL store: the project's
// pending save is flushed first (flush-first), nothing is written for it after a Leave that
// succeeds, nothing is lost after one that is refused, and the project leaves this browser
// without the cloud delete. A refusal changes nothing here and is always shown.

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'

const fs = vi.hoisted(() => ({ log: [] as string[] }))
const leaveMock = vi.hoisted(() => ({ fn: vi.fn() }))

vi.mock('@/shared/firebase/config', () => ({ db: { __db: true }, auth: null }))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() } }))
vi.mock('firebase/firestore', async () => {
  const actual = await vi.importActual<typeof import('firebase/firestore')>('firebase/firestore')
  return {
    ...actual,
    doc: (_db: unknown, col: string, id: string) => ({ path: `${col}/${id}` }),
    setDoc: async (ref: { path: string }) => {
      fs.log.push(`setDoc ${ref.path}`)
    },
    deleteDoc: async (ref: { path: string }) => {
      fs.log.push(`deleteDoc ${ref.path}`)
    },
  }
})
vi.mock('@/shared/firebase/firestore-sharing', async () => {
  const actual = await vi.importActual<typeof import('@/shared/firebase/firestore-sharing')>('@/shared/firebase/firestore-sharing')
  return { ...actual, leaveProject: (...args: unknown[]) => leaveMock.fn(...args) }
})

import { toast } from 'sonner'
import { leaveSharedProject, leaveRefusedText, leftProjectText } from './leave-project'
import { saveProject, cancelPendingSaves, SAVE_DEBOUNCE_MS } from '@/shared/firebase/firestore-driver'
import { syncBus } from '@/shared/firebase/sync-bus'
import { useProjectStore } from '@/shared/state/project-store'
import { useSessionStore } from '@/features/account/lib/session-store'
import type { FirestoreProjectDoc, SyncEvent } from '@/shared/firebase/types'
import type { Project, Sprint } from '@/shared/types'

const T = '2026-01-01T00:00:00.000Z'
const project = (id: string, name: string): Project => ({ id, name, unitOfMeasure: 'pts', createdAt: T, updatedAt: T }) as Project
const sprint = (id: string, projectId: string): Sprint =>
  ({ id, projectId, sprintNumber: 1, sprintStartDate: '2026-01-05', sprintFinishDate: '2026-01-16', doneValue: 5, includedInForecast: true, createdAt: T, updatedAt: T }) as Sprint
const DOC = { name: 'x' } as unknown as FirestoreProjectDoc

let events: SyncEvent[]
let unsubscribe: () => void

function seed() {
  useSessionStore.setState({ status: 'signedIn', uid: 'u1' })
  useProjectStore.setState({
    projects: [project('own', 'Own'), project('p', 'Shared'), project('z', 'Last')],
    sprints: [sprint('s1', 'p'), sprint('s2', 'own')],
    viewingProjectId: 'p',
    forecastInputs: { p: { remainingBacklog: '10' } as never },
    burnUpConfigs: {},
    projectRoles: { own: 'owner', p: 'editor', z: 'viewer' },
    cloudDataLoaded: true,
  })
}
const snapshotState = () => {
  const s = useProjectStore.getState()
  return JSON.parse(JSON.stringify({
    projects: s.projects, sprints: s.sprints, viewingProjectId: s.viewingProjectId, forecastInputs: s.forecastInputs,
    burnUpConfigs: s.burnUpConfigs, projectRoles: s.projectRoles, _changeLog: s._changeLog,
  }))
}

beforeEach(() => {
  vi.useFakeTimers()
  fs.log = []
  leaveMock.fn.mockReset()
  vi.mocked(toast.success).mockClear()
  vi.mocked(toast.error).mockClear()
  seed()
  events = []
  unsubscribe = syncBus.subscribe((e) => void events.push(e))
})
afterEach(() => {
  unsubscribe()
  cancelPendingSaves()
  vi.useRealTimers()
  useSessionStore.setState({ status: 'signedOut', uid: null })
})

describe('pending writes: flush-first', () => {
  it('the project\'s save still in its timer is SENT before the Leave\'s write, while the user is a member', async () => {
    saveProject('p', DOC)
    leaveMock.fn.mockImplementation(async () => {
      fs.log.push('leave')
      return { success: true }
    })
    await leaveSharedProject('B', 'p', 'Shared')
    expect(fs.log).toEqual(['setDoc spertforecaster_projects/p', 'leave'])
  })

  it('after a Leave that SUCCEEDS nothing is written for the project: a save queued while it was in flight is dropped', async () => {
    leaveMock.fn.mockImplementation(async () => {
      saveProject('p', DOC) // an edit landing while the Leave is in flight
      return { success: true }
    })
    await leaveSharedProject('B', 'p', 'Shared')
    await vi.advanceTimersByTimeAsync(SAVE_DEBOUNCE_MS * 5)
    expect(fs.log).toEqual([])
  })

  it('after a Leave that is REFUSED nothing is lost: the flushed save was sent, and one queued meanwhile still fires', async () => {
    saveProject('p', DOC)
    leaveMock.fn.mockImplementation(async () => {
      fs.log.push('leave')
      saveProject('p', DOC)
      return { success: false, reason: 'permission-denied' }
    })
    await leaveSharedProject('B', 'p', 'Shared')
    await vi.advanceTimersByTimeAsync(SAVE_DEBOUNCE_MS * 5)
    expect(fs.log).toEqual(['setDoc spertforecaster_projects/p', 'leave', 'setDoc spertforecaster_projects/p'])
  })

  it('another project\'s pending save is left to its own timer', async () => {
    saveProject('z', DOC)
    leaveMock.fn.mockResolvedValue({ success: true })
    await leaveSharedProject('B', 'p', 'Shared')
    expect(fs.log).toEqual([])
    await vi.advanceTimersByTimeAsync(SAVE_DEBOUNCE_MS * 2)
    expect(fs.log).toEqual(['setDoc spertforecaster_projects/z'])
  })
})

describe('after a Leave that succeeds', () => {
  it('the project leaves this browser with NO cloud delete: no deleteDoc, no project:delete on the sync bus, no _changeLog entry', async () => {
    const changeLogBefore = useProjectStore.getState()._changeLog
    leaveMock.fn.mockResolvedValue({ success: true })
    expect(await leaveSharedProject('B', 'p', 'Shared')).toBe(true)
    await vi.advanceTimersByTimeAsync(SAVE_DEBOUNCE_MS * 2)
    const s = useProjectStore.getState()
    expect(s.projects.map((p) => p.id)).toEqual(['own', 'z'])
    expect(s.sprints.map((x) => x.id)).toEqual(['s2'])
    expect(s.forecastInputs).toEqual({})
    expect(s.projectRoles).toEqual({ own: 'owner', z: 'viewer' })
    expect(s._changeLog).toEqual(changeLogBefore)
    expect(fs.log).toEqual([])
    expect(events).toEqual([])
  })

  it('its view is left: the selection moves off it', async () => {
    leaveMock.fn.mockResolvedValue({ success: true })
    await leaveSharedProject('B', 'p', 'Shared')
    expect(useProjectStore.getState().viewingProjectId).toBe('own')
  })

  it('says so, in the suite\'s words', async () => {
    leaveMock.fn.mockResolvedValue({ success: true })
    await leaveSharedProject('B', 'p', 'Shared')
    expect(toast.success).toHaveBeenCalledWith('You left “Shared”.')
    expect(leftProjectText('Shared')).toBe('You left “Shared”.')
    expect(toast.error).not.toHaveBeenCalled()
  })

  // A cloud view can drop the project before the write's promise resolves, or after.
  it('removal is idempotent in either order: a view that dropped it FIRST still gets the toast and the view left', async () => {
    leaveMock.fn.mockImplementation(async () => {
      const s = useProjectStore.getState()
      s.replaceProjectsFromCloud(s.projects.filter((p) => p.id !== 'p'), s.sprints.filter((x) => x.projectId !== 'p'))
      return { success: true }
    })
    expect(await leaveSharedProject('B', 'p', 'Shared')).toBe(true)
    const s = useProjectStore.getState()
    expect(s.projects.map((p) => p.id)).toEqual(['own', 'z'])
    expect(s.viewingProjectId).toBe('own')
    expect(toast.success).toHaveBeenCalledWith('You left “Shared”.')
  })

  it('…and a view that drops it AFTER changes nothing more (removeProjectLocally twice is the same as once)', async () => {
    leaveMock.fn.mockResolvedValue({ success: true })
    await leaveSharedProject('B', 'p', 'Shared')
    const once = snapshotState()
    useProjectStore.getState().removeProjectLocally('p')
    expect(snapshotState()).toEqual(once)
  })
})

describe('a Leave that is refused', () => {
  it.each([
    ['not-a-member', 'You couldn’t leave “Shared”: you are no longer a member of it. Nothing was changed.'],
    ['owner', 'You couldn’t leave “Shared”: you are its owner. Nothing was changed.'],
    ['permission-denied', 'You couldn’t leave “Shared”: the server refused it. Nothing was changed.'],
    ['unavailable', 'You couldn’t leave “Shared”: the server could not be reached. Nothing was changed.'],
    ['other', 'You couldn’t leave “Shared”: something went wrong. Nothing was changed.'],
  ] as const)('%s: is shown, and changes nothing in this browser', async (reason, text) => {
    const before = snapshotState()
    leaveMock.fn.mockResolvedValue({ success: false, reason })
    expect(await leaveSharedProject('B', 'p', 'Shared')).toBe(false)
    expect(toast.error).toHaveBeenCalledWith(text)
    expect(leaveRefusedText('Shared', reason)).toBe(text)
    expect(toast.success).not.toHaveBeenCalled()
    expect(snapshotState()).toEqual(before)
    expect(events).toEqual([])
  })
})
