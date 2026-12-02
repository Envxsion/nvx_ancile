/**
 * ------------------------------------------------------------------
 *  Title    |  Words for a store that was left out
 *  Ref      |  RX1 · docs/errors.md (retrieval.*)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  A store that is slow or down is left out and the answer
 *           |  comes from the rest. The person is never asked; the
 *           |  receipt says which store and why, in an error's words.
 *  How      |  Two AncileErrors, never thrown to a caller: they are
 *           |  built, read for their code, title and hint, and put in
 *           |  the receipt line of the store.
 * ------------------------------------------------------------------
 */

import { AncileError, type RetrievalStore, type StoreSkipError } from '@nvx/contracts';

const NAMES: Record<RetrievalStore, string> = {
  memory: 'Memory',
  sources: 'Sources',
  threads: 'Other threads',
  skills: 'Skills',
  signals: 'What NVX Ancile has learned',
};

export const storeName = (s: RetrievalStore): string => NAMES[s];

export function storeSlow(store: RetrievalStore, ms: number): AncileError {
  return new AncileError({
    code: 'retrieval.store_slow',
    title: `${NAMES[store]} took too long, so it was left out of this answer`,
    hint: 'The answer used the other places it looked. Ask again to try it once more; if it keeps happening, open Health.',
    status: 200,
    errorClass: 'transient',
    retryable: true,
    context: { store, deadline_ms: ms },
  });
}

export function storeDown(store: RetrievalStore): AncileError {
  return new AncileError({
    code: 'retrieval.store_unavailable',
    title: `${NAMES[store]} could not be searched, so it was left out of this answer`,
    hint: 'The answer used the other places it looked. Open Health to see what is not running, then ask again.',
    status: 200,
    errorClass: 'transient',
    retryable: true,
    context: { store },
  });
}

/** The receipt's form of one of these. */
export const asSkipError = (e: AncileError): StoreSkipError => ({
  code: e.code,
  title: e.title,
  hint: e.hint,
});
