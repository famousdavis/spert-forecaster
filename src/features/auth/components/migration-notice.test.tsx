// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

// v0.54.9 (F1): an upload that saved a project under a new id names it, where the user started
// the upload — Settings → Storage, or the header's Cloud Storage window — and still switches to
// cloud mode. The upload itself is faked here; firestore-migration.retry.test.ts tests it.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, cleanup, act } from '@testing-library/react'

const H = vi.hoisted(() => ({
  mode: 'local' as 'local' | 'cloud',
  setMode: vi.fn(),
  reassigned: [] as string[],
}))

vi.mock('@/shared/providers/AuthProvider', () => ({
  useAuth: () => ({ user: { uid: 'u1', email: 'a@example.com', displayName: 'A' }, isFirebaseAvailable: true, signOut: vi.fn() }),
}))
vi.mock('@/shared/hooks/useStorageMode', () => ({
  useStorageMode: () => ({ mode: H.mode, setMode: H.setMode, isFirebaseAvailable: true }),
}))
vi.mock('@/shared/firebase/sync-bus', () => ({ syncBus: { emit: vi.fn(), subscribe: () => () => {} } }))
vi.mock('@/shared/firebase/firestore-migration', () => ({
  migrateLocalToCloud: vi.fn(async () => ({
    projectsUploaded: 2,
    projectsSkipped: 0,
    settingsUploaded: true,
    errors: [],
    reassigned: H.reassigned,
  })),
}))
vi.mock('@/features/projects/lib/export-backup', () => ({ exportWorkspaceBackup: vi.fn() }))
vi.mock('./SignInButtons', () => ({ SignInButtons: () => null }))

import { StorageModeSection } from './StorageModeSection'
import { CloudStorageModal } from './CloudStorageModal'
import { useProjectStore } from '@/shared/state/project-store'

const TS = '2026-01-01T00:00:00.000Z'
const ONE =
  '"Alpha" was saved to your cloud as a separate project, because another account already has a project with the same identity (often one imported from the same file). Nothing in the other account changed.'
const click = (el: Element) => act(async () => { fireEvent.click(el) })

beforeEach(() => {
  vi.clearAllMocks()
  H.mode = 'local'
  H.setMode.mockImplementation((m: 'local' | 'cloud') => { H.mode = m })
  H.reassigned = []
  useProjectStore.setState({
    projects: [
      { id: 'p1', name: 'Alpha', unitOfMeasure: 'pts', createdAt: TS, updatedAt: TS },
      { id: 'p2', name: 'Beta', unitOfMeasure: 'pts', createdAt: TS, updatedAt: TS },
    ],
    sprints: [],
  })
})
afterEach(() => cleanup())

const surfaces = [
  {
    name: 'Settings → Storage',
    mount: () => render(<StorageModeSection />),
    cloudRadio: () => screen.getByRole('radio', { name: 'Cloud' }),
  },
  {
    name: 'the Cloud Storage window',
    mount: () => render(<CloudStorageModal isOpen onClose={() => {}} />),
    cloudRadio: () => screen.getByRole('radio', { name: 'Cloud (sync across devices)' }),
  },
]

describe.each(surfaces)('the upload names a reassigned project — $name', (surface) => {
  it('names it, and switches to cloud', async () => {
    H.reassigned = ['Alpha']
    surface.mount()
    await click(surface.cloudRadio())
    await click(screen.getByRole('button', { name: 'Upload to Cloud' }))
    expect(H.setMode).toHaveBeenCalledWith('cloud')
    expect(screen.getByText(ONE)).toBeTruthy()
  })

  it('CONTROL: with nothing reassigned, it says nothing about it', async () => {
    surface.mount()
    await click(surface.cloudRadio())
    await click(screen.getByRole('button', { name: 'Upload to Cloud' }))
    expect(H.setMode).toHaveBeenCalledWith('cloud')
    expect(screen.queryByText(/separate project/)).toBeNull()
  })
})

describe('reassignedNotice', () => {
  it('names several projects in one sentence', async () => {
    const { reassignedNotice } = await import('../lib/migration-notice')
    expect(reassignedNotice(['Alpha', 'Beta', 'Gamma'])).toBe(
      '"Alpha", "Beta" and "Gamma" were saved to your cloud as separate projects, because other accounts already have projects with the same identity (often ones imported from the same file). Nothing in those accounts changed.',
    )
    expect(reassignedNotice([])).toBeNull()
  })
})
