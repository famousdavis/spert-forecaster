// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

/** The Help Center's page on adding the SPERT® Suite to an assistant that has not been used with it before. */
const SETUP_URL = 'https://spertsuite.com/help/connect-ai'

/**
 * The panel's line for a first connection. The link is marked as the About page marks one that opens in a new tab: the
 * arrow hidden from screen readers, the warning read instead. The arrow keeps to the line of the last word, and the
 * space before the hidden text is a text node of its own, so the link's name keeps it.
 */
export function ConnectAiSetupLink() {
  return (
    <p className="mt-1 text-sm text-spert-text dark:text-gray-200">
      First time with this AI? See the{' '}
      <a
        href={SETUP_URL}
        target="_blank"
        rel="noopener noreferrer"
        className="text-blue-600 underline dark:text-blue-400"
      >
        Connect AI setup <span className="whitespace-nowrap">page<span aria-hidden="true"> ↗</span></span>{' '}
        <span className="sf-sr">(opens in a new tab)</span>
      </a>
    </p>
  )
}
