// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

/**
 * Leave project on the Projects tab (A-01): offered to an editor and a viewer, never to the owner
 * (the role comes from the `owner` FIELD), never in local mode, signed out, before the first cloud
 * load, or for a project no cloud view holds. The confirmation's words, then the tile leaves; a
 * refusal keeps it and is shown.
 *
 * v0.54.12: Leave is in Delete's slot, at the end of the name row and always shown, INSTEAD of
 * Delete: a tile shows one or the other. Its label is Delete's pattern with Leave's verb.
 *
 * Mounted through the REAL useImportState, as AppShell does (ProjectsTab.access.test.tsx).
 */
import { describe, it, expect, afterEach, vi } from 'vitest'

const mockUser = vi.hoisted(() => ({ current: { uid: 'B' } as { uid: string } | null }))
const leaveMock = vi.hoisted(() => ({ fn: vi.fn() }))
vi.mock('@/shared/providers/AuthProvider', () => ({ useAuth: () => ({ user: mockUser.current }) }))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() } }))
vi.mock('@/shared/firebase/firestore-sharing', async () => {
  const actual = await vi.importActual<typeof import('@/shared/firebase/firestore-sharing')>('@/shared/firebase/firestore-sharing')
  return { ...actual, leaveProject: (...args: unknown[]) => leaveMock.fn(...args) }
})

import { render, screen, fireEvent, cleanup, act, within } from '@testing-library/react'
import { toast } from 'sonner'
import { ProjectsTab } from './ProjectsTab'
import { useImportState } from '../hooks/useImportState'
import { useProjectStore } from '@/shared/state/project-store'
import { useStorageModeStore } from '@/shared/state/storage-mode-store'
import { canLeaveProject, roleFromDoc, type ProjectAccess } from '@/shared/state/project-access'
import type { Project } from '@/shared/types'

const T = '2026-01-01T00:00:00.000Z'
const project = (id: string, name: string): Project => ({ id, name, unitOfMeasure: 'pts', createdAt: T, updatedAt: T }) as Project

const FIVE = [project('o', 'Own'), project('e', 'Edit'), project('v', 'View'), project('n', 'Gone'), project('u', 'New')]
const FIVE_ROLES: Record<string, ProjectAccess> = { o: 'owner', e: 'editor', v: 'viewer', n: 'not-in-cloud' } // u: no entry

function renderTab(opts: { loaded?: boolean; mode?: 'cloud' | 'local' } = {}) {
  useStorageModeStore.setState({ mode: opts.mode ?? 'cloud' })
  useProjectStore.setState({ projects: FIVE, sprints: [], cloudDataLoaded: opts.loaded ?? true, projectRoles: FIVE_ROLES, viewingProjectId: 'e' })
  function Harness() {
    return <ProjectsTab onLoadSample={vi.fn()} importState={useImportState()} />
  }
  return render(<Harness />)
}
const leaveButtons = () => screen.queryAllByRole('button', { name: /^Leave / }).map((b) => b.getAttribute('aria-label'))
const tileOf = (name: string) => screen.getByRole('button', { name: new RegExp(`^View history for ${name}`) }).closest('[data-tile="true"]') as HTMLElement
/** The tile's name row (the grip, the name, its badges, then Delete's slot) and its control labels. */
const nameRow = (name: string) => tileOf(name).firstElementChild as HTMLElement
const labelsIn = (el: Element) => Array.from(el.querySelectorAll('button')).map((b) => b.getAttribute('aria-label'))
/** What sits in Delete's slot, the name row's last element: the labels of its buttons. */
const slotOf = (name: string) => labelsIn(nameRow(name).lastElementChild as HTMLElement)

afterEach(() => {
  cleanup()
  mockUser.current = { uid: 'B' }
  leaveMock.fn.mockReset()
  vi.mocked(toast.success).mockClear()
  vi.mocked(toast.error).mockClear()
  useProjectStore.setState({ projects: [], projectRoles: {}, cloudDataLoaded: false, viewingProjectId: null })
  useStorageModeStore.setState({ mode: 'local' })
})

describe('the gate', () => {
  it('offered to an editor and a viewer; not the owner, not-in-cloud, nor a project being created', () => {
    renderTab()
    expect(leaveButtons()).toEqual(['Leave Edit', 'Leave View'])
    expect(screen.getByRole('button', { name: 'Leave Edit' }).getAttribute('title')).toBe('Leave project')
  })

  it('never in local mode, signed out, or before the first cloud load', () => {
    renderTab({ mode: 'local' })
    expect(leaveButtons()).toEqual([])
    cleanup()
    mockUser.current = null
    renderTab()
    expect(leaveButtons()).toEqual([])
    cleanup()
    mockUser.current = { uid: 'B' }
    renderTab({ loaded: false })
    expect(leaveButtons()).toEqual([])
  })

  // The role every gate reads is roleFromDoc's, from the document's `owner` FIELD. An entry in
  // `members` reading 'owner' makes nobody the owner (Forecaster keeps its owner out of the map).
  it('keyed on the owner FIELD, never on a role in members', () => {
    expect(canLeaveProject(roleFromDoc({ owner: 'A', members: { B: 'owner' } }, 'B'))).toBe(true)
    expect(canLeaveProject(roleFromDoc({ owner: 'B', members: { B: 'editor' } }, 'B'))).toBe(false)
    expect(canLeaveProject(roleFromDoc({ owner: 'A', members: { B: 'editor' } }, 'B'))).toBe(true)
    expect(canLeaveProject(roleFromDoc({ owner: 'A', members: { B: 'viewer' } }, 'B'))).toBe(true)
    expect(canLeaveProject('not-in-cloud')).toBe(false)
    expect(canLeaveProject(undefined)).toBe(false)
  })
})

describe('the slot (v0.54.12): Leave is where Delete is, instead of it', () => {
  it('a member tile: Leave at the end of the name row, always shown, not in the revealed row; no Delete at all (known-bads: Leave in the hover row; Delete kept beside it)', () => {
    renderTab()
    for (const name of ['Edit', 'View']) {
      expect(slotOf(name)).toEqual([`Leave ${name}`])
      expect(labelsIn(tileOf(name)).filter((l) => /^(Leave|Delete) /.test(l ?? ''))).toEqual([`Leave ${name}`])
      // The slot carries no hover-only class: it is shown at rest.
      const slot = nameRow(name).lastElementChild as HTMLElement
      expect(slot.className).not.toMatch(/opacity-0/)
    }
  })

  it('every other tile keeps Delete in the slot and has no Leave: the owner, not in cloud, being created, local mode, signed out (known-bad: Leave shown to the owner)', () => {
    renderTab()
    expect(['Own', 'Edit', 'View', 'Gone', 'New'].map(slotOf)).toEqual([
      ['Delete Own'], ['Leave Edit'], ['Leave View'], ['Delete Gone'], ['Delete New'],
    ])
    cleanup()
    renderTab({ mode: 'local' })
    expect(['Own', 'Edit', 'View', 'Gone', 'New'].map(slotOf)).toEqual([
      ['Delete Own'], ['Delete Edit'], ['Delete View'], ['Delete Gone'], ['Delete New'],
    ])
    expect(leaveButtons()).toEqual([])
    cleanup()
    mockUser.current = null
    renderTab()
    expect(slotOf('Edit')).toEqual(['Delete Edit'])
    expect(leaveButtons()).toEqual([])
  })

  it('the glyph: the suite\'s door and arrow, the three elements exactly, at Delete\'s size', () => {
    renderTab()
    const svg = screen.getByRole('button', { name: 'Leave Edit' }).querySelector('svg')!
    const trash = screen.getByRole('button', { name: 'Delete Own' }).querySelector('svg')!
    const attrs = (el: Element, names: string[]) => names.map((n) => el.getAttribute(n))
    expect(attrs(svg, ['viewBox', 'fill', 'stroke', 'stroke-width', 'stroke-linecap', 'stroke-linejoin', 'aria-hidden'])).toEqual(
      ['0 0 24 24', 'none', 'currentColor', '2.25', 'round', 'round', 'true'],
    )
    expect(attrs(svg, ['width', 'height'])).toEqual(attrs(trash, ['width', 'height']))
    expect(Array.from(svg.children).map((c) => [c.tagName.toLowerCase(), ...c.getAttributeNames().sort().map((n) => `${n}=${c.getAttribute(n)}`)])).toEqual([
      ['path', 'd=M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4'],
      ['polyline', 'points=16 17 21 12 16 7'],
      ['line', 'x1=21', 'x2=9', 'y1=12', 'y2=12'],
    ])
    // Grey at rest, red on hover and focus: Delete's own classes.
    expect(screen.getByRole('button', { name: 'Leave Edit' }).className).toBe(screen.getByRole('button', { name: 'Delete Own' }).className)
  })
})

describe('the confirmation and after it', () => {
  it('the suite\'s words; Cancel leaves everything, and focus goes back to Leave', () => {
    renderTab()
    fireEvent.click(screen.getByRole('button', { name: 'Leave Edit' }))
    const dialog = screen.getByRole('alertdialog')
    expect(dialog.textContent).toContain('Leave this project?')
    expect(dialog.textContent).toContain('You will no longer see “Edit” or be able to open it. Its owner can add you back at any time, without asking you.')
    expect(screen.getByRole('button', { name: 'Leave project' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(screen.queryByRole('alertdialog')).toBeNull()
    expect(leaveMock.fn).not.toHaveBeenCalled()
    expect(document.activeElement?.getAttribute('aria-label')).toBe('Leave Edit')
  })

  it('Leave project: the write for this user and project, then the tile leaves and the view moves off it', async () => {
    leaveMock.fn.mockResolvedValue({ success: true })
    renderTab()
    // Reached from Delete's slot: the button in the name row is the one that starts the flow.
    fireEvent.click(within(nameRow('Edit')).getByRole('button', { name: 'Leave Edit' }))
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Leave project' }))
    })
    expect(leaveMock.fn).toHaveBeenCalledWith('B', 'e')
    expect(screen.queryByRole('button', { name: /^View history for Edit/ })).toBeNull()
    expect(useProjectStore.getState().viewingProjectId).toBe('o')
    expect(toast.success).toHaveBeenCalledWith('You left “Edit”.')
    expect(document.activeElement?.getAttribute('aria-label')).toMatch(/^View history for View/)
  })

  it('a refusal keeps the tile, is shown, and focus goes back to Leave', async () => {
    leaveMock.fn.mockResolvedValue({ success: false, reason: 'permission-denied' })
    renderTab()
    fireEvent.click(within(nameRow('View')).getByRole('button', { name: 'Leave View' }))
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Leave project' }))
    })
    expect(screen.getByRole('button', { name: /^View history for View/ })).toBeTruthy()
    expect(useProjectStore.getState().projects.map((p) => p.id)).toEqual(['o', 'e', 'v', 'n', 'u'])
    expect(toast.error).toHaveBeenCalledWith('You couldn’t leave “View”: the server refused it. Nothing was changed.')
    expect(document.activeElement?.getAttribute('aria-label')).toBe('Leave View')
  })
})
