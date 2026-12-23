// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

// The panel's "code was used" line and the reasons Connect AI is unavailable: the approved words, as literals.
import { describe, it, expect, vi, afterEach } from 'vitest'
import { codeUsedText } from './code-used'
import { connectAiUnavailableReason } from './unavailable-reason'

afterEach(() => vi.restoreAllMocks())

/** The browser may put a narrow no-break space before "PM"; the words around it are what matters here. */
const plain = (s: string) => s.replace(/\u202f/g, ' ')
const at = (day: number, h: number, m: number) => new Date(2026, 11, day, h, m, 30)

/** The browser's language, whatever this machine's is. */
function speak(locale: string) {
  const time = Date.prototype.toLocaleTimeString, date = Date.prototype.toLocaleDateString
  vi.spyOn(Date.prototype, 'toLocaleTimeString').mockImplementation(function (this: Date, l, o) { return time.call(this, l ?? locale, o) })
  vi.spyOn(Date.prototype, 'toLocaleDateString').mockImplementation(function (this: Date, l, o) { return date.call(this, l ?? locale, o) })
}

describe('codeUsedText', () => {
  it('today: the time, with no seconds and no date', () => {
    speak('en-US')
    expect(plain(codeUsedText(at(22, 12, 41).getTime(), at(22, 23, 59)))).toBe("An AI assistant used your code at 12:41 PM. If you didn't give it the code, press Disconnect.")
    expect(plain(codeUsedText(at(22, 9, 5).getTime(), at(22, 9, 5)))).toContain(' at 9:05 AM. ')
  })

  it('an earlier day: the short month and the day too, with no year', () => {
    speak('en-US')
    expect(plain(codeUsedText(at(22, 12, 41).getTime(), at(23, 0, 1)))).toBe("An AI assistant used your code on Dec 22 at 12:41 PM. If you didn't give it the code, press Disconnect.")
    // The same day a year later is not today.
    expect(plain(codeUsedText(at(22, 12, 41).getTime(), new Date(2027, 11, 22, 13)))).toContain(' on Dec 22 at ')
  })

  it('before this page load: neither', () => {
    expect(codeUsedText('unknown')).toBe("An AI assistant has used your code. If you didn't give it the code, press Disconnect.")
  })

  it('the time and the date are in the browser’s language', () => {
    speak('de-DE')
    expect(codeUsedText(at(22, 12, 41).getTime(), at(23, 1, 0))).toContain('on 22. Dez. at 12:41. ')
  })
})

describe('connectAiUnavailableReason', () => {
  it.each([
    [{ unarchived: 1, total: 1, waiting: false }, null],
    [{ unarchived: 1, total: 2, waiting: true }, null],
    [{ unarchived: 0, total: 0, waiting: false }, 'Create a project to connect an AI assistant'],
    [{ unarchived: 0, total: 2, waiting: false }, 'Create or unarchive a project to connect an AI assistant'],
    [{ unarchived: 0, total: 0, waiting: true }, "Your projects haven't loaded yet"],
    [{ unarchived: 0, total: 2, waiting: true }, "Your projects haven't loaded yet"],
  ])('%j: %s', (projects, reason) => {
    expect(connectAiUnavailableReason(projects)).toBe(reason)
  })
})
