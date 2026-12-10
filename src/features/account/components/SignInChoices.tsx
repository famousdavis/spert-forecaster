// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

'use client'

import {
  MICROSOFT_NOTE, NO_FIREBASE_TEXT, SIGN_IN_WITH_GOOGLE, SIGN_IN_WITH_MICROSOFT, SIGNING_IN, type Provider,
} from '@/shared/lib/spert-account'
import type { SignInControl } from '../hooks/useSignIn'
import { GoogleIcon, MicrosoftIcon } from './ProviderLogos'
import { Segments } from './Segments'
import { TermsDialog } from './TermsDialog'
import { ERROR, MUTED } from './styles'

const BUTTON =
  'flex-1 basis-0 min-w-0 flex items-center justify-center gap-2 px-3 py-2 text-sm font-medium rounded bg-spert-blue text-white hover:bg-spert-blue-dark transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed'

function ProviderButton({ provider, control }: { provider: Provider; control: SignInControl }) {
  const label = provider === 'google' ? SIGN_IN_WITH_GOOGLE : SIGN_IN_WITH_MICROSOFT
  return (
    <button
      type="button"
      onClick={() => control.signIn(provider)}
      disabled={!control.available || control.busy !== null}
      className={BUTTON}
    >
      <span className="inline-flex items-center justify-center rounded bg-white p-0.5">
        {provider === 'google' ? <GoogleIcon /> : <MicrosoftIcon />}
      </span>
      <span>{control.busy === provider ? SIGNING_IN : label}</span>
    </button>
  )
}

/**
 * The two ways to sign in (ACCOUNT-CONTRACT §5, §10), the same in the Account dialog and the invitation banner: Google
 * then Microsoft, side by side, equal width, filled, each with its logo; the Microsoft note; with no Firebase in the
 * build, both disabled and the no-Firebase line; §6.3's error under the note (`role="alert"`), cleared at the next
 * attempt; while a popup is open both are disabled and the pressed one reads "Signing in…". The Terms dialog (§6.1)
 * opens from here when the person has no current acceptance.
 */
export function SignInChoices({ control }: { control: SignInControl }) {
  return (
    <div className="space-y-2" data-account-sign-in="">
      <div className="flex items-stretch gap-2">
        <ProviderButton provider="google" control={control} />
        <ProviderButton provider="microsoft" control={control} />
      </div>
      <p className={MUTED}>{MICROSOFT_NOTE}</p>
      {!control.available && <p className={MUTED}>{NO_FIREBASE_TEXT}</p>}
      {control.error && <p role="alert" className={ERROR}><Segments value={control.error} /></p>}
      {control.termsOpen && <TermsDialog onAccept={control.acceptTerms} onCancel={control.cancelTerms} />}
    </div>
  )
}
