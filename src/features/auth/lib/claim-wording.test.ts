// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

import { describe, it, expect } from 'vitest'
import {
  APP_NAMES_BY_APP_ID,
  CLAIM_TIMEOUT_MESSAGE,
  THIS_APP_ID,
  appDisplayName,
  displayModelName,
  claimErrorMessage,
  claimNoneMessage,
  claimedElsewhereMessage,
  describeClaimFailure,
  listNames,
} from './claim-wording'
import { UNTITLED } from '@/shared/lib/untitled'
import { TOS_APP_ID } from './tos'

const TEMPORARY =
  'A temporary problem stopped the invitation from being accepted. Open the link from your invitation email to try again — the invitation is still pending.'

describe('the app ids', () => {
  it('this app is the claim callable\'s spertforecaster, which is not the consent id', () => {
    expect(THIS_APP_ID).toBe('spertforecaster')
    expect(TOS_APP_ID).toBe('spert-forecaster')
    expect(THIS_APP_ID).not.toBe(TOS_APP_ID)
  })

  it('the map is landing\'s APP_NAMES_BY_APP_ID at da59618, key for key', () => {
    expect(APP_NAMES_BY_APP_ID).toEqual({
      spertahp: 'SPERT AHP',
      spertcfd: 'SPERT CFD',
      ganttapp: 'GanttApp',
      spertforecaster: 'SPERT Forecaster',
      spertstorymap: 'SPERT Story Map',
      spertscheduler: 'SPERT Scheduler',
      myscrumbudget: 'MyScrumBudget',
    })
  })

  it('an unknown id is shown raw (R5)', () => {
    expect(appDisplayName('spertstorymap')).toBe('SPERT Story Map')
    expect(appDisplayName('spertfuture')).toBe('spertfuture')
  })
})

describe('outcome 2: accepted in another app (R4c)', () => {
  it('joins "A", "A and B", "A, B and C"', () => {
    expect(listNames([])).toBe('')
    expect(listNames(['A'])).toBe('A')
    expect(listNames(['A', 'B'])).toBe('A and B')
    expect(listNames(['A', 'B', 'C'])).toBe('A, B and C')
  })

  it('one app', () => {
    expect(claimedElsewhereMessage(['SPERT Story Map'])).toBe(
      'Your invitation was accepted in SPERT Story Map, not in SPERT Forecaster. Open SPERT Story Map to see it.'
    )
  })

  it('several apps', () => {
    expect(claimedElsewhereMessage(['SPERT Story Map', 'MyScrumBudget'])).toBe(
      'Your invitation was accepted in SPERT Story Map and MyScrumBudget, not in SPERT Forecaster. Open those apps to see them.'
    )
  })
})

describe('outcomes 3, 4 and 5', () => {
  it('none names the address, or the signed-in account when there is none (R4b)', () => {
    expect(claimNoneMessage('student@ufl.edu')).toBe(
      'No pending invitation was found for student@ufl.edu. If you have already accepted it, you should already have access. Otherwise, check that this is the address the invitation was sent to, or ask the person who invited you to send a new one.'
    )
    expect(claimNoneMessage(null)).toBe(
      'No pending invitation was found for the account you signed in with. If you have already accepted it, you should already have access. Otherwise, check that this is the address the invitation was sent to, or ask the person who invited you to send a new one.'
    )
    expect(claimNoneMessage('')).toBe(claimNoneMessage(null))
  })

  it('maps each claim code to its own wording, every code with its prefix (R4a)', () => {
    expect(claimErrorMessage('functions/failed-precondition')).toBe(
      "Invitations can't be accepted with this sign-in method because its email address isn't verified. Sign in with Google or Microsoft instead."
    )
    expect(claimErrorMessage('functions/unauthenticated')).toBe(
      'Your session expired before the invitation could be accepted. Sign in again, then open the link from your invitation email.'
    )
    for (const code of ['functions/unavailable', 'functions/internal', 'functions/deadline-exceeded']) {
      expect(claimErrorMessage(code)).toBe(TEMPORARY)
    }
  })

  it('an unmapped code, or a bare unprefixed one, gets the timeout wording (W6)', () => {
    for (const code of ['internal', 'unavailable', 'functions/permission-denied', 'unknown', '']) {
      expect(claimErrorMessage(code)).toBe(CLAIM_TIMEOUT_MESSAGE)
    }
    expect(CLAIM_TIMEOUT_MESSAGE).toBe(
      "We couldn't confirm your invitation. Check your connection, then open the link from your invitation email to try again."
    )
  })

  it('describeClaimFailure: null is the timer, none and error as above', () => {
    expect(describeClaimFailure(null)).toBe(CLAIM_TIMEOUT_MESSAGE)
    expect(describeClaimFailure({ outcome: 'none', email: 'x@y.z' })).toBe(claimNoneMessage('x@y.z'))
    expect(describeClaimFailure({ outcome: 'error', code: 'functions/internal' })).toBe(TEMPORARY)
  })
})

describe('a claimed project\'s name (R9, v0.54.5)', () => {
  it('a blank or missing name is landing\'s "Untitled"; any other name is kept as it is', () => {
    expect(UNTITLED).toBe('Untitled')
    for (const blank of ['', ' ', '   ', '\t\n', null, undefined]) expect(displayModelName(blank)).toBe('Untitled')
    expect(displayModelName('Atlas')).toBe('Atlas')
    expect(displayModelName(' Atlas ')).toBe(' Atlas ')
  })
})
