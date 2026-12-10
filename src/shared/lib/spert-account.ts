// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

/*
 * spert-account.ts: the SPERT® Suite account words and rules (ACCOUNT-CONTRACT.md §13).
 *
 * CANONICAL COPY: spert-suite-docs/suite/frame/spert-account.ts. Every app vendors it byte for byte, and its tests
 * pin the md5. Never edit a vendored copy: change this file, raise ACCOUNT_VERSION, and re-vendor (§15.1).
 *
 * The words were approved by William on 2026-12-06 (ACCOUNT-CONTRACT D14, and D15 for the two failure reasons added in
 * version 2). A change to any string goes back to him.
 * Counted strings inflect for one item ("1 project that isn't", "was moved", "It is still"): grammar, not new words.
 *
 * Constraints (§13): no imports; erasable syntax only (no enum, namespace or parameter properties); strict with
 * noUncheckedIndexedAccess, noUnusedLocals and noUnusedParameters; no for…of or spread over Sets, Maps or other
 * non-array iterables (GanttApp compiles to ES5 without downlevelIteration); no CSS class names. suite/frame/check-account-module.mjs holds it
 * to every app's compiler and lint settings, and spert-account.test.ts tests it.
 */

export const ACCOUNT_VERSION = '2';

// ── Segments ─────────────────────────────────────────────────────────────────────────────────────────────────────

/** A registered or unregistered mark, rendered by each app as its own raised `.sf-mark` element (FRAME §4). */
export type Mark = '®' | '™';

/** Which legal document a link opens. */
export type LegalLink = 'tos' | 'privacy';

/** One piece of a rendered string: plain text, a mark, or a link to a legal document. */
export type Segment = string | { readonly mark: Mark } | { readonly link: LegalLink; readonly text: string };

/** A string that carries marks or links, as a list each app renders with its own elements. */
export type Segments = readonly Segment[];

/** Where the legal links go. They open in a new tab. */
export const LEGAL_URLS: { readonly tos: string; readonly privacy: string } = {
  tos: 'https://spertsuite.com/TOS.pdf',
  privacy: 'https://spertsuite.com/PRIVACY.pdf',
};

/** The words each app passes in. `title` is the brand row's title exactly, marks included ("SPERT® Story Map"). */
export interface AppWords {
  readonly title: string;
  /** Singular, lower case: "project", "product", "decision". */
  readonly noun: string;
  /** Plural, lower case: "projects". */
  readonly nouns: string;
  /** Plural, title case: "Projects". */
  readonly Nouns: string;
  /** For the Terms sentence: "project planning data", "decision data", "product planning data". */
  readonly dataPhrase: string;
}

/** Splits every ® and ™ in a string out into mark segments. */
export function markSegments(text: string): Segments {
  const out: Segment[] = [];
  let run = '';
  for (let i = 0; i < text.length; i++) {
    const ch = text.charAt(i);
    if (ch === '®' || ch === '™') {
      if (run !== '') out.push(run);
      run = '';
      out.push({ mark: ch });
    } else {
      run += ch;
    }
  }
  if (run !== '') out.push(run);
  return out;
}

/** Joins plain strings and segment lists into one segment list, merging neighbouring strings. */
function join(parts: readonly (string | Segments)[]): Segments {
  const out: Segment[] = [];
  const add = (seg: Segment): void => {
    const last = out.length > 0 ? out[out.length - 1] : undefined;
    if (typeof seg === 'string' && typeof last === 'string') {
      out[out.length - 1] = last + seg;
    } else if (seg !== '') {
      out.push(seg);
    }
  };
  for (let i = 0; i < parts.length; i++) {
    const part = parts[i];
    if (part === undefined) continue;
    if (typeof part === 'string') {
      add(part);
    } else {
      for (let j = 0; j < part.length; j++) {
        const seg = part[j];
        if (seg !== undefined) add(seg);
      }
    }
  }
  return out;
}

/** The text of a segment list with its marks, for tests, logs and `title` attributes. Links keep their text. */
export function plainText(segments: Segments): string {
  let out = '';
  for (let i = 0; i < segments.length; i++) {
    const seg = segments[i];
    if (seg === undefined) continue;
    if (typeof seg === 'string') out += seg;
    else if ('mark' in seg) out += seg.mark;
    else out += seg.text;
  }
  return out;
}

/** "project" for 1, "projects" otherwise. */
export function pluralNoun(n: number, noun: string, nouns: string): string {
  return n === 1 ? noun : nouns;
}

function count(n: number, w: AppWords): string {
  return `${n} ${pluralNoun(n, w.noun, w.nouns)}`;
}

function title(w: AppWords): Segments {
  return markSegments(w.title);
}

// ── Names ────────────────────────────────────────────────────────────────────────────────────────────────────────

/**
 * Puts a Microsoft "Last, First Middle [Suffix]" display name into reading order. A reimplementation, held equal case
 * for case to spert-landing-page/functions/src/mailHeaders.ts `denormalizeLastFirst` by the canonical tests.
 */
export function reorderName(displayName: string): string {
  const raw = displayName.split(',');
  const parts: string[] = [];
  for (let i = 0; i < raw.length; i++) {
    const p = (raw[i] ?? '').trim();
    if (p.length > 0) parts.push(p);
  }
  if (parts.length < 2) return displayName.trim();
  const last = parts[0] ?? '';
  return `${parts.slice(1).join(' ')} ${last}`;
}

function emailLocalPart(email: string | null | undefined): string {
  if (!email) return '';
  const at = email.indexOf('@');
  return at > 0 ? email.slice(0, at) : email;
}

/** The chip's first name (§4): the first word of the name in reading order, else the email before "@", else "". */
export function chipFirstName(displayName: string | null | undefined, email: string | null | undefined): string {
  const full = displayName ? reorderName(displayName) : '';
  const first = full.split(/\s+/)[0] ?? '';
  return first !== '' ? first : emailLocalPart(email);
}

/** The identity card's full name (§5): the name in reading order, else the email before "@", else "Signed in". */
export function accountFullName(displayName: string | null | undefined, email: string | null | undefined): string {
  const full = displayName ? reorderName(displayName) : '';
  if (full !== '') return full;
  const local = emailLocalPart(email);
  return local !== '' ? local : 'Signed in';
}

// ── The chip (§4) ────────────────────────────────────────────────────────────────────────────────────────────────

export type ChipState = 'restoring' | 'signedOut' | 'signedIn';

/** The chip's visible text while restoring. */
export const CHIP_RESTORING_TEXT = 'Account';
/** The chip's signed-out segments. */
export const CHIP_LOCAL_ONLY = 'Local only';
export const CHIP_SIGN_IN = 'Sign in';

/** The chip's accessible name in each state. */
export function chipAccessibleName(state: ChipState, firstName: string): string {
  if (state === 'restoring') return 'Account, checking sign-in';
  if (state === 'signedOut') return 'Sign in';
  return `Signed in as ${firstName}. Open account.`;
}

// ── The Account dialog (§5) ──────────────────────────────────────────────────────────────────────────────────────

export const ACCOUNT_SIGNED_OUT_TITLE = 'Sign in';
export const ACCOUNT_SIGNED_IN_TITLE = 'Account';
export const SIGN_IN_WITH_GOOGLE = 'Sign in with Google';
export const SIGN_IN_WITH_MICROSOFT = 'Sign in with Microsoft';
export const SIGNING_IN = 'Signing in…';
export const MICROSOFT_NOTE =
  'Microsoft sign-in requires a work or school account. For a personal account, use Google.';
export const NO_FIREBASE_TEXT = "Sign-in isn't available in this build.";
export const REVIEW = 'Review…';
export const SIGN_OUT = 'Sign out';
export const SIGNING_OUT = 'Signing out…';
export const CLOSE = 'Close';
export const GOT_IT = 'Got it';
export const TRY_AGAIN = 'Try again';

export function accountSignedOutText(w: AppWords): Segments {
  return join([
    'When you sign in, ', title(w), ` shows the ${w.nouns} in your account. You can then open them on any device and `,
    `share them with other people. The ${w.nouns} saved in this browser stay here, and you can move them into your `,
    'account after you sign in.',
  ]);
}

export function accountSavedText(w: AppWords): string {
  return `Your ${w.nouns} are saved to your account.`;
}

/** The count of upload candidates, in the Account dialog and on the collection screen's line (§5, §7.2). */
export function candidatesText(n: number, w: AppWords): string {
  return `This browser has ${count(n, w)} that ${n === 1 ? "isn't" : "aren't"} in your account.`;
}

export function signOutHint(w: AppWords): Segments {
  return join(['When you sign out, ', title(w), ` shows the ${w.nouns} saved in this browser.`]);
}

// ── The Terms dialog (§6.1) ──────────────────────────────────────────────────────────────────────────────────────

export const TERMS_TITLE = 'Enable Cloud Storage';
export const TERMS_CHECKBOX = 'I have read and agree to the Terms of Service and Privacy Policy.';
export const TERMS_CANCEL = 'Cancel';
export const TERMS_ACCEPT = 'Enable Cloud Storage';

/** The legal sentence (O11, approved as legal text). The two names are links (LEGAL_URLS). */
export function termsSentence(w: AppWords): Segments {
  return join([
    `Cloud Storage stores your ${w.dataPhrase} in Firebase/Firestore on Google Cloud. Use is governed by the `,
    [{ link: 'tos', text: 'Terms of Service' }],
    ' and ',
    [{ link: 'privacy', text: 'Privacy Policy' }],
    ' for ', markSegments('SPERT®'), ' Suite web apps.',
  ]);
}

// ── Sign-in errors (§6.3) ────────────────────────────────────────────────────────────────────────────────────────

export type Provider = 'google' | 'microsoft';

/** The module's own code for a failed acceptance-record write after an interactive sign-in (§6.3). */
export const SETUP_FAILED = 'spert/setup-failed';

/** What to show for a sign-in failure, or null to show nothing. The same words wherever a sign-in can start. */
export function signInErrorMessage(code: string, provider: Provider, w: AppWords): Segments | null {
  switch (code) {
    case 'auth/popup-closed-by-user':
    case 'auth/cancelled-popup-request':
    case 'auth/user-cancelled':
      return provider === 'microsoft'
        ? [
            "If Microsoft showed an error or asked for an administrator's approval, your organization may not allow " +
              'this app. You can sign in with Google instead.',
          ]
        : null;
    case 'auth/popup-blocked':
      return ['Your browser blocked the sign-in window. Allow pop-ups for this site and try again.'];
    case 'auth/account-exists-with-different-credential':
      return [
        'This email address already signs in with the other button. Use the one you used the first time: Google or ' +
          'Microsoft.',
      ];
    case 'auth/network-request-failed':
      return ["Sign-in couldn't reach the server. Check your connection and try again."];
    case 'auth/too-many-requests':
      return ['Too many sign-in attempts. Wait a few minutes and try again.'];
    case 'auth/unauthorized-domain':
      return ["Sign-in isn't set up for this web address."];
    case SETUP_FAILED:
      return join([
        "Signed in, but your agreement to the Terms couldn't be recorded. ", title(w), ' will try again next time.',
      ]);
    default:
      return ['Sign-in failed. Please try again.'];
  }
}

// ── The upload (§7) ──────────────────────────────────────────────────────────────────────────────────────────────

export const SELECT_ALL = 'Select all';
export const MAY_ALREADY_BE_IN_ACCOUNT = 'May already be in your account';
export const SAVED_WHILE_SIGNED_IN = 'Saved here while you were signed in';
export const NOT_NOW = 'Not now';
export const MOVING = 'Moving…';
export const DONT_SHOW_AGAIN = "Don't show again for these";
export const KEEP_A_COPY = 'Keep a copy in this browser';
export const KEEP_A_COPY_NOTE =
  "Anyone who uses this browser can see a copy. Changes you make to a copy don't reach your account.";
export const KEPT_COPY_MARKER = "Copy · changes here don't reach your account";
export const REASON_UNREACHABLE = "couldn't reach your account";
/** A browser item that could not be read for the move (D15). */
export const REASON_UNREADABLE = "couldn't be read in this browser";
/** Any other failure of one item's move, such as a refused write (D15). */
export const REASON_FAILED = "the move didn't go through";

export function uploadTitle(w: AppWords): string {
  return `Move ${w.Nouns} into Your Account`;
}

/** The upload dialog's text. `allOwnHeld` only where the app can show the person owns every row (§7.3). */
export function uploadText(email: string, w: AppWords, allOwnHeld: boolean): string {
  return allOwnHeld
    ? `These ${w.nouns} were saved in this browser for ${email} only. Tick the ones to move into your account.`
    : `These ${w.nouns} are saved in this browser, and anyone who uses it can see them. They may not be yours. ` +
        `Tick the ones to move into ${email}.`;
}

/** `date` is formatted by the caller, in the browser's locale. */
export function lastEdited(date: string): string {
  return `Last edited ${date}`;
}

export function createdOn(date: string): string {
  return `Created ${date}`;
}

export function unsentChangesTo(name: string): string {
  return `Unsent changes to ${name}`;
}

export function fromSharedItem(w: AppWords): string {
  return `From a ${w.noun} shared with you`;
}

export function moveButton(n: number, w: AppWords): string {
  return `Move ${count(n, w)}`;
}

/** D10: the first visit after an app's release. */
export function firstVisitText(w: AppWords): Segments {
  return join([
    title(w), ` now shows your account's ${w.nouns} whenever you're signed in. The ${w.nouns} saved in this browser `,
    'are below, and may not all be yours: move the ones you want into your account.',
  ]);
}

export function movedText(n: number, email: string, w: AppWords): string {
  return `Moved ${count(n, w)} into ${email}.`;
}

/** A setting that changes an item's meaning (§3.4), for example "work calendar". */
export function settingChangedText(n: number, setting: string, w: AppWords): string {
  return `${count(n, w)} now ${n === 1 ? 'uses' : 'use'} your account's ${setting}.`;
}

export function couldNotMoveText(n: number, w: AppWords): string {
  return `${count(n, w)} couldn't be moved. ${n === 1 ? 'It is' : 'They are'} still in this browser:`;
}

/** `date` is formatted by the caller. */
export function movedLine(n: number, date: string, w: AppWords): string {
  return `${count(n, w)} ${n === 1 ? 'was' : 'were'} moved from this browser into an account on ${date}.`;
}

// ── Signing out (§8) ─────────────────────────────────────────────────────────────────────────────────────────────

export const UNSENT_PROMPT = "Some changes haven't reached your account yet.";
export const STAY_SIGNED_IN = 'Stay signed in';
export const KEEP_AND_SIGN_OUT = 'Keep them in this browser and sign out';
export const SIGN_OUT_ANYWAY = 'Sign out anyway';
export const UNSENT_KEPT_ADDENDUM =
  "Changes made in this tab that hadn't reached your account are kept in this browser for you.";
export const UNSENT_LOST_ADDENDUM = "Some changes in this tab weren't saved.";

/** For a polite live region after a sign-out by choice. */
export function signedOutAnnouncement(w: AppWords): string {
  return `Signed out. Showing the ${w.nouns} saved in this browser.`;
}

export function termsSignOutNotice(w: AppWords): string {
  return (
    'You were signed out because the Terms of Service or Privacy Policy changed. Sign in again to review them. ' +
    `Your ${w.nouns} in your account are safe.`
  );
}

export function signedOutElsewhereNotice(w: AppWords): string {
  return `You were signed out. Sign in again to see the ${w.nouns} in your account.`;
}

// ── Restoring and reaching the account (§9) ──────────────────────────────────────────────────────────────────────

export const RESTORE_TIMEOUT_TEXT = "Couldn't check your sign-in.";
export const CONTINUE_WITHOUT_SIGNING_IN = 'Continue without signing in';

export function unreachableText(w: AppWords): Segments {
  return join(["Couldn't reach your account. ", title(w), ' will keep trying.']);
}

// ── Invitations (§10) ────────────────────────────────────────────────────────────────────────────────────────────

export function invitationSignedOutText(w: AppWords): Segments {
  return join([
    "You've been invited to a ", title(w), ` ${w.noun}. Sign in with the email address that received this invitation.`,
  ]);
}

// ── The About page and the Help Center (§11.3, §11.4) ────────────────────────────────────────────────────────────

/** The first "Your data and storage" paragraph. `connectAi`: the app has Connect AI. */
export function aboutUntilSignInText(w: AppWords, connectAi: boolean): Segments {
  return join([
    'Until you sign in, ', title(w), ` keeps your ${w.nouns} in this browser, on this device, and sends them to no `,
    connectAi ? 'server except through Connect AI, while an assistant is connected. ' : 'server. ',
    "Clearing this site's data deletes them, so export a backup from time to time.",
  ]);
}

/** The second "Your data and storage" paragraph. */
export function aboutWhenSignedInText(w: AppWords): Segments {
  return join([
    'When you sign in, with Google or with a Microsoft work or school account, ', title(w),
    ` shows and saves the ${w.nouns} in your account in Google Firebase, over encrypted (HTTPS) connections, and you `,
    `can open them on any device and share them with other people. The ${w.nouns} already in this browser stay here `,
    `until you move them into your account, and signing out shows them. Your account's ${w.nouns} need a connection. `,
    'Export a backup before you lose access to a work or school account.',
  ]);
}

/** The third sentence, only in apps that hold work for an account (§11.3: Scheduler, and Story Map while it holds). */
export function aboutHeldText(w: AppWords): string {
  return `${w.Nouns} you saved in this browser while signed in are kept for your account, and appear only when you ` +
    'sign in.';
}

/** The Help Center's line while an app's guide predates its release. `date` is formatted by the caller. */
export function helpCenterLine(date: string, w: AppWords): Segments {
  return join([`Since ${date}, signing in to `, title(w), ' uses your account. This guide predates that change.']);
}
