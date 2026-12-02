/**
 * ------------------------------------------------------------------
 *  Title    |  Lab event mirror: what it says when a run goes wrong
 *  Ref      |  LF1 · moved out of event-mirror.ts unchanged
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Put the engine’s error names into the words a
 *           |  person reads, and name the lab’s time limit.
 *  How      |  ERROR_WORDS maps an engine error name to a title and a
 *           |  hint; labTimedOut is the error a run ends with when the
 *           |  lab does not finish in time.
 *  Note     |  An error name not listed here gets the general words,
 *           |  chosen in event-mirror.ts.
 * ------------------------------------------------------------------
 */

import { AncileError } from '@nvx/contracts';

export const ERROR_WORDS: Record<string, { title: string; hint: string }> = {
  ProviderAuthError: {
    title: 'The lab could not reach a model',
    hint: 'Check your provider keys in Settings → Models.',
  },
  APIError: { title: 'The model behind the lab failed', hint: 'Try again; Ancile falls back where it can.' },
  ContextOverflowError: {
    title: 'The lab ran out of context',
    hint: 'Start a new thread for a fresh session.',
  },
  MessageOutputLengthError: { title: 'The lab hit its output limit', hint: 'Ask it to continue.' },
  ContentFilterError: { title: 'The model declined this', hint: 'Rephrase, or pick another model.' },
};

export function labTimedOut(ms: number): AncileError {
  const minutes = Math.round(ms / 60_000);
  return new AncileError({
    code: 'lab.timed_out',
    title: `The lab did not finish within ${minutes} minutes`,
    hint: 'It was stopped. Check what it changed, then run it again with a smaller task.',
    status: 504,
    errorClass: 'transient',
  });
}
