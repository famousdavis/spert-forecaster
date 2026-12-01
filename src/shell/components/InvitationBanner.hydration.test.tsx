// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

// v0.54.5: a page that opens holding the invite key hydrates the invitation banner without a mismatch. A hydration
// mismatch is a hydration-time event: no ordinary render test can see it, so this test renders the server's markup,
// then hydrates it in the browser's conditions and listens for React's recoverable errors.
//
// In production `/` is prerendered and the banner's Suspense boundary renders only in the browser, so there is no
// server markup to mismatch; the mismatch happened under `next dev`, which server-renders the page per request. This
// test reproduces that server render.

import { describe, it, expect, afterEach, vi } from 'vitest'
import { act } from 'react'
import { renderToString } from 'react-dom/server'
import { hydrateRoot, type Root } from 'react-dom/client'
import { waitFor } from '@testing-library/react'

vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => '/',
  useRouter: () => ({ replace: vi.fn() }),
}))
vi.mock('@/shared/providers/AuthProvider', () => ({
  useAuth: () => ({ user: null, isFirebaseAvailable: true, isLoading: false, signInWithGoogle: vi.fn(), signInWithMicrosoft: vi.fn() }),
}))
vi.mock('@/shared/state/project-store', () => ({
  useProjectStore: { getState: () => ({ projects: [] }) },
}))
vi.mock('@/shared/state/storage-mode-store', () => {
  const state = { mode: 'local', setMode: () => {} }
  return { useStorageModeStore: Object.assign((sel: (s: typeof state) => unknown) => sel(state), { getState: () => state }) }
})
vi.mock('@/lib/feature-flags', () => ({ INVITATIONS_ENABLED: true }))

import { InvitationBanner } from './InvitationBanner'

const SESSION_KEY = 'spert_invite_token'

/**
 * The server's markup, rendered as the server renders it: `window` stubbed away (so the hook's lazy initializer takes
 * its server branch) and no invite key, through react-dom/server (so `useSyncExternalStore` uses server snapshots).
 */
function serverMarkup(): string {
  sessionStorage.removeItem(SESSION_KEY)
  vi.stubGlobal('window', undefined)
  try {
    expect(typeof window, 'must-find: the server render sees no window').toBe('undefined')
    return renderToString(<InvitationBanner />)
  } finally {
    vi.unstubAllGlobals()
  }
}

let root: Root | null = null
afterEach(() => {
  act(() => root?.unmount())
  root = null
  document.body.innerHTML = ''
  sessionStorage.clear()
})

describe('InvitationBanner hydrates without a mismatch when the page opens with the invite key (v0.54.5)', () => {
  it('must-find control: this harness reports a hydration mismatch when there is one', async () => {
    const onRecoverableError = vi.fn()
    const container = document.createElement('div')
    container.innerHTML = renderToString(<p>server</p>)
    document.body.appendChild(container)
    vi.spyOn(console, 'error').mockImplementation(() => {})
    await act(async () => {
      root = hydrateRoot(container, <p>client</p>, { onRecoverableError })
    })
    expect(onRecoverableError).toHaveBeenCalled()
  })

  it('server markup without a key, hydrated with the key set: zero recoverable errors, then the invited notice', async () => {
    const html = serverMarkup()
    expect(html).not.toContain('sf-notice')

    sessionStorage.setItem(SESSION_KEY, 'tok-hydrate')
    const container = document.createElement('div')
    container.innerHTML = html
    document.body.appendChild(container)
    const onRecoverableError = vi.fn()
    const consoleError = vi.spyOn(console, 'error')

    await act(async () => {
      root = hydrateRoot(container, <InvitationBanner />, { onRecoverableError })
    })

    await waitFor(() => expect(container.querySelector('.sf-notice')?.className).toBe('sf-notice sf-notice--info relative'))
    expect(container.textContent).toContain("You've been invited to collaborate on a project.")
    expect(onRecoverableError).not.toHaveBeenCalled()
    expect(consoleError.mock.calls.filter((c) => /hydrat/i.test(String(c[0])))).toEqual([])
  })
})
