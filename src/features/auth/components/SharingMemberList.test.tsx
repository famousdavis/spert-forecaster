// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

// E2 (v0.54.7, profile email binding A-03). Since landing v2.15.13 the rules
// require a profile's `email` to be the signed-in account's own, so a member
// list's email can be trusted and a name never can. A member with a name used
// to show the name alone; the row now shows the email beneath it, and the role
// select and Remove are labelled with both. The no-name and empty rows are
// unchanged by design, so those two tests pass on v0.54.6 as well.
//
// The row assertions read the whole row's textContent, which does not depend on
// how the row is split into elements, so each one measures the same thing on
// the old markup and the new.
import { describe, it, expect, afterEach, vi } from 'vitest'
import { render, screen, cleanup } from '@testing-library/react'
import { SharingMemberList } from './SharingMemberList'
import type { ProjectMember } from '@/shared/firebase/types'

const OWNER: ProjectMember = { uid: 'owner-uid', email: 'o@x.com', displayName: 'Owner Name', role: 'owner' }

/** Renders the list as its owner sees it, with one editor after the owner, and returns that editor's row. */
function renderMember(member: Omit<ProjectMember, 'uid' | 'role'>) {
  const { container } = render(
    <SharingMemberList
      members={[OWNER, { uid: 'mem-uid-zzz', role: 'editor', ...member }]}
      currentUid="owner-uid"
      isOwner
      onRoleChange={vi.fn()}
      onRemove={vi.fn()}
    />
  )
  const row = container.firstElementChild!.children[1] as HTMLElement
  return {
    row,
    select: row.querySelector('select')!,
    remove: row.querySelector('button')!,
  }
}

afterEach(cleanup)

describe('SharingMemberList — each member’s email beside their name (E2)', () => {
  it('a name with an email: both shown, the email on its own line, wrapped and never cut short', () => {
    const { row } = renderMember({ displayName: 'Ada Lovelace', email: 'ada@x.com' })
    expect(row.textContent).toBe('Ada Lovelaceada@x.comEditorViewerRemove')
    const name = screen.getByText('Ada Lovelace')
    const email = screen.getByText('ada@x.com')
    expect(email).not.toBe(name)
    // An end-truncated `alice@company.com.evil.example` would read as `alice@company.com…`.
    expect(email.className.split(' ')).toContain('break-all')
    expect(email.className.split(' ')).not.toContain('truncate')
  })

  it('a name with an email: the role select is labelled with both', () => {
    const { select } = renderMember({ displayName: 'Ada Lovelace', email: 'ada@x.com' })
    expect(select.getAttribute('aria-label')).toBe('Role for Ada Lovelace (ada@x.com)')
  })

  it('a name with an email: Remove is labelled with both', () => {
    const { remove } = renderMember({ displayName: 'Ada Lovelace', email: 'ada@x.com' })
    expect(remove.textContent).toBe('Remove')
    expect(remove.getAttribute('aria-label')).toBe('Remove Ada Lovelace (ada@x.com)')
  })

  it('no name: the email, once', () => {
    const { row, select } = renderMember({ displayName: '', email: 'ada@x.com' })
    expect(row.textContent).toBe('ada@x.comEditorViewerRemove')
    expect(screen.getAllByText('ada@x.com')).toHaveLength(1)
    expect(select.getAttribute('aria-label')).toBe('Role for ada@x.com')
  })

  it('neither name nor email: a blank row as before, never the uid', () => {
    const { row, select } = renderMember({ displayName: '', email: '' })
    expect(row.textContent).toBe('EditorViewerRemove')
    expect(screen.queryByText(/mem-uid-zzz/)).toBeNull()
    expect(select.getAttribute('aria-label')).toBe('Role for ')
  })

  it('a name with no email: the name alone, with no email line', () => {
    const { row, select } = renderMember({ displayName: 'Ada Lovelace', email: '' })
    expect(row.textContent).toBe('Ada LovelaceEditorViewerRemove')
    expect(select.getAttribute('aria-label')).toBe('Role for Ada Lovelace')
  })
})
