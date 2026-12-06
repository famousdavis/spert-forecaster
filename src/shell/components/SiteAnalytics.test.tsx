// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { render } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const nav = vi.hoisted(() => ({ pathname: '/' as string | null }))
vi.mock('next/navigation', () => ({ usePathname: () => nav.pathname }))
vi.mock('@vercel/analytics/next', () => ({
  Analytics: ({ beforeSend }: { beforeSend: unknown }) => (
    <span data-testid="vercel-analytics" data-has-before-send={String(typeof beforeSend === 'function')} />
  ),
}))

import { beforeSend, isKnownRoute, redactPath, redactUrl, SiteAnalytics } from './SiteAnalytics'

/*
 * Privacy Policy 1.5 §2.8: a page address reaches Vercel with any query string or project identifier removed.
 * This app carries identifiers only in the query string (`?invite=`, `?crosslink=storymap&xid=`); its only routes
 * are "/" and "/changelog", and any other path is collapsed to `[id]` so an unknown address cannot leak.
 */

const ORIGIN = 'https://forecaster.spertsuite.com'

describe('redactUrl: every address that carries an identifier', () => {
  it.each([
    // An invitation link (useInvitationLanding / inviteCapture): the token is in the query.
    [`${ORIGIN}/?invite=abc123DEF456ghi789&utm=x#top`, `${ORIGIN}/`],
    // A hand-over from Story Map (crosslinkLatch): the exchange id is in the query.
    [`${ORIGIN}/?crosslink=storymap&xid=6f1c2a9e-4b7d-4e2a-9c3f-1a2b3c4d5e6f#x`, `${ORIGIN}/`],
    // The same parameters on the changelog route.
    [`${ORIGIN}/changelog?invite=abc123#v0.55.0`, `${ORIGIN}/changelog`],
    // An address no route matches, with an id in its path: fails safe.
    [`${ORIGIN}/Xk3pQ9wLm2Rt7Yv1Zb8N?invite=abc123#frag`, `${ORIGIN}/[id]`],
    [`${ORIGIN}/projects/Xk3pQ9wLm2Rt7Yv1Zb8N/sprints?invite=abc123#frag`, `${ORIGIN}/[id]/[id]/[id]`],
    // A known segment followed by an unknown one keeps the known one only.
    [`${ORIGIN}/changelog/Xk3pQ9wLm2Rt7Yv1Zb8N?invite=abc123#frag`, `${ORIGIN}/changelog/[id]`],
    // A known word in an unknown position is not kept.
    [`${ORIGIN}/Xk3pQ9wLm2Rt7Yv1Zb8N/changelog?invite=abc123#frag`, `${ORIGIN}/[id]/[id]`],
  ])('%s → %s', (input, expected) => {
    expect(redactUrl(input)).toBe(expected)
  })

  it('leaves the root unchanged', () => {
    expect(redactUrl(`${ORIGIN}/`)).toBe(`${ORIGIN}/`)
  })

  it('leaves the static route unchanged', () => {
    expect(redactUrl(`${ORIGIN}/changelog`)).toBe(`${ORIGIN}/changelog`)
  })

  it('keeps the host, whatever it is (previews, the old vercel.app address)', () => {
    expect(redactUrl('https://spert.vercel.app/changelog?xid=1')).toBe('https://spert.vercel.app/changelog')
  })

  it('keeps nothing of an address it cannot parse', () => {
    expect(redactUrl('not a url ?invite=abc123')).toBe('[id]')
  })
})

describe('redactPath and isKnownRoute', () => {
  it('normalises a trailing slash on a known route', () => {
    expect(redactPath('/changelog/')).toBe('/changelog')
    expect(isKnownRoute('/changelog/')).toBe(true)
  })

  it('knows exactly the two routes', () => {
    expect(isKnownRoute('/')).toBe(true)
    expect(isKnownRoute('/changelog')).toBe(true)
    expect(isKnownRoute('/changelog/abc')).toBe(false)
    expect(isKnownRoute('/abc')).toBe(false)
    expect(isKnownRoute('/Changelog')).toBe(false)
  })
})

describe('beforeSend', () => {
  it('redacts page views and keeps the event (never null)', () => {
    expect(beforeSend({ type: 'pageview', url: `${ORIGIN}/?invite=abc123#x` })).toEqual({
      type: 'pageview',
      url: `${ORIGIN}/`,
    })
  })

  it('redacts custom events the same way', () => {
    expect(beforeSend({ type: 'event', url: `${ORIGIN}/abc123?xid=1` })).toEqual({ type: 'event', url: `${ORIGIN}/[id]` })
  })
})

describe('SiteAnalytics', () => {
  beforeEach(() => {
    nav.pathname = '/'
  })

  it.each(['/', '/changelog'])('mounts the SDK with beforeSend on %s', (path) => {
    nav.pathname = path
    const { getByTestId } = render(<SiteAnalytics />)
    expect(getByTestId('vercel-analytics').dataset.hasBeforeSend).toBe('true')
  })

  it('renders nothing on an address no route matches (the SDK would send the raw path as its route)', () => {
    nav.pathname = '/Xk3pQ9wLm2Rt7Yv1Zb8N'
    const { queryByTestId } = render(<SiteAnalytics />)
    expect(queryByTestId('vercel-analytics')).toBeNull()
  })
})

describe('source', () => {
  const SRC = join(import.meta.dirname, '..', '..')

  function sourceFiles(dir: string): string[] {
    return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
      const path = join(dir, entry.name)
      if (entry.isDirectory()) return sourceFiles(path)
      return /\.(ts|tsx|js|jsx|mjs|cjs)$/.test(entry.name) ? [path] : []
    })
  }

  it('the root layout mounts the redacting wrapper, never the SDK directly', () => {
    const layout = readFileSync(join(SRC, 'app', 'layout.tsx'), 'utf8')
    expect(layout).toContain('<SiteAnalytics />')
    expect(layout).not.toMatch(/<Analytics\b/)
    expect(layout).not.toContain('@vercel/analytics')
  })

  it('imports @vercel/analytics in SiteAnalytics.tsx and nowhere else', () => {
    const importing = sourceFiles(SRC)
      .filter((file) => /(from\s+|import\s*\(\s*|require\s*\(\s*)['"]@vercel\/analytics/.test(readFileSync(file, 'utf8')))
      .map((file) => relative(SRC, file))
    expect(importing).toEqual([join('shell', 'components', 'SiteAnalytics.tsx')])
  })
})
