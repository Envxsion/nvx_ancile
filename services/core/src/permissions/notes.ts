/**
 * ------------------------------------------------------------------
 *  Title    |  Why a question is not the plain first one
 *  Ref      |  docs/permissions.md (An approval belongs to the call you
 *           |  saw) · 0.2.0 row AV1
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  An approval is for one call with one content, and it
 *           |  does not last for ever. When Core asks again because of
 *           |  that, the person is told why in the question itself,
 *           |  not left to wonder why a second dialog appeared.
 *  How      |  The kind is stored with the approval (note_kind); the
 *           |  words live here and nowhere else. The Cockpit shows
 *           |  `text` as it is.
 *  Note     |  Plain, British, no em dashes. The buttons already say
 *           |  what happens ("Approve once", "Decline"), so the notes
 *           |  say only what is different about this question.
 * ------------------------------------------------------------------
 */

import type { ApprovalNote } from '@nvx/contracts';

export type ApprovalNoteKind = ApprovalNote['kind'];

/** How long an answer of "yes" is good for, if the call it allowed does not start (from the answer). */
export const APPROVAL_USE_MS = 60 * 60_000;

/** How far back a call with the same content counts as "already ran" (a note, or a saved result in the same turn). */
export const REPEAT_WINDOW_MS = 60 * 60_000;

const TEXT: Record<ApprovalNoteKind, string> = {
  changed: 'What you approved has changed since, so your earlier answer no longer applies. Check it again.',
  lapsed:
    'Your earlier answer ran out before this could run. An approval lasts an hour. Approve it again to run it.',
  partial:
    'An earlier try of this exact call started but did not finish, so part of it may have happened. Check the result first, or decline.',
  failed: 'An earlier try of this exact call stopped with an error. Approving runs it again.',
  repeat: 'This exact call already ran once in this conversation. Approving runs it a second time.',
};

export const noteOf = (kind: ApprovalNoteKind | null | undefined): ApprovalNote | null =>
  kind ? { kind, text: TEXT[kind] } : null;

/**
 * What the model is told when the same call it already made comes round again: the call ran under the
 * person's yes, so nothing runs again and this goes in front of the saved result.
 */
export const ALREADY_DONE =
  'You already did this: the same call was approved and ran earlier in this turn. This is its saved result; nothing ran again. If the person wants it done again, ask them first.';
