/**
 * ------------------------------------------------------------------
 *  Title    |  Helper models and a private scope
 *  Ref      |  docs/privacy.md · docs/scopes.md
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  The one rule for every small model job around a thread
 *           |  (titles, branch compare and merge, suggestions, summaries):
 *           |  a private scope may only be answered by a model on this
 *           |  computer, and a scope nobody can read counts as private.
 *  How      |  `helperIsPrivate` asks the scope resolver (the same check
 *           |  the chat turn uses, `keepsLocal`) and fails closed: no
 *           |  resolver, no thread or notebook to ask about, or a lookup
 *           |  that throws all answer "private". `localOnlyChain` is the
 *           |  floor the gateway applies to a call marked private: models
 *           |  on this computer stay, and with none left the call is
 *           |  refused with `privacy.helper_needs_local`.
 *  Note     |  Callers never decide this for themselves: they say whose
 *           |  text a call carries (`HelperScope`) and runUtility asks.
 *           |  A caller that already knows (a repository's own check)
 *           |  may pass `{ private }`; `true` is never loosened.
 * ------------------------------------------------------------------
 */

import { AncileError, type ModelConfig } from '@nvx/contracts';
import type { Logger } from 'pino';
import { isLocalModel } from '../engines/local';
import type { ScopeRef, ScopeResolver } from '../scopes';
import { keepsLocal } from '../scopes/combine';

/** Whose text a helper call carries: a thread (and its notebook), or an answer the caller already has. */
export type HelperScope = { threadId: string | null; notebookId: string | null } | { private: boolean };

export const HELPER_NEEDS_LOCAL = 'privacy.helper_needs_local';

/** A private scope, and no model on this computer to answer. Nothing was sent. */
export function helperNeedsLocal(): AncileError {
  return new AncileError({
    code: HELPER_NEEDS_LOCAL,
    title: 'This notebook is private, so this needs a model on this computer',
    hint: 'Add a model on this computer in Settings → Models (for example with Ollama), or turn off Private for the notebook. Nothing was sent.',
    status: 403,
    errorClass: 'permanent',
  });
}

/** Was this call refused because the scope is private and no model here could answer? */
export const refusedForPrivacy = (err: unknown): boolean =>
  err instanceof AncileError && err.code === HELPER_NEEDS_LOCAL;

/**
 * A job that carries on without its model because the scope is private and none on this computer could answer
 * (a title stays its first words, a suggestion is not made): say why in the log, with the job, the thread and the
 * code, never the text. False for any other failure, which the caller reports as it did before.
 */
export function noteSkippedForPrivacy(
  log: Pick<Logger, 'info'>,
  job: string,
  threadId: string | null,
  err: unknown,
): boolean {
  if (!refusedForPrivacy(err)) return false;
  log.info(
    { code: HELPER_NEEDS_LOCAL, job, thread_id: threadId },
    `${job} skipped: this notebook is private and no model on this computer is available. Nothing was sent.`,
  );
  return true;
}

/**
 * May no hosted model see what this thread or notebook holds? Fails closed: with no resolver, nothing to
 * ask about, or a lookup that throws, the answer is yes.
 */
export async function keepsLocalOrUnsure(
  scopes: Pick<ScopeResolver, 'effective'> | undefined,
  ref: ScopeRef,
): Promise<boolean> {
  if (!scopes || (!ref.threadId && !ref.notebookId)) return true;
  try {
    return keepsLocal(await scopes.effective(ref));
  } catch {
    return true;
  }
}

/**
 * Is this thread or notebook private (the flag itself, which the autonomy tiers read, not the wider "keeps its
 * data here")? Fails closed: a lookup that throws answers yes. One closure for the places that used to
 * `.catch(() => false)` and call that "not private".
 */
export function privateOrUnsure(
  scopes: Pick<ScopeResolver, 'effective'>,
): (ref: ScopeRef) => Promise<boolean> {
  return async (ref) => {
    try {
      return (await scopes.effective(ref)).private;
    } catch {
      return true;
    }
  };
}

/** The private-scope question for one helper call. */
export function helperIsPrivate(
  scopes: Pick<ScopeResolver, 'effective'> | undefined,
  scope: HelperScope,
): Promise<boolean> {
  if ('private' in scope) return Promise.resolve(scope.private);
  return keepsLocalOrUnsure(scopes, scope);
}

/** The models on this computer in a chain; none left is a refusal, never a quiet fall back to a hosted model. */
export function localOnlyChain(chain: readonly ModelConfig[]): ModelConfig[] {
  const local = chain.filter((m) => isLocalModel(m));
  if (!local.length) throw helperNeedsLocal();
  return local;
}
