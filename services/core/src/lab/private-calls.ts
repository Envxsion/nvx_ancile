/**
 * ------------------------------------------------------------------
 *  Title    |  A private notebook's lab runs use only models here
 *  Ref      |  GR5 · docs/privacy.md · AE1 (Appendix E, question 1)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  The lab's engine asks Core for every model answer, on the
 *           |  default chat route. A lab run in a private notebook (or
 *           |  one that keeps its data on this computer) must be
 *           |  answered by models on this computer only, and with none
 *           |  the run does not start.
 *  How      |  Two checks, both made when they matter. At the start
 *           |  (`assertCanStart`, in the route and again in the run's
 *           |  handler, so a run that waited or came back after a
 *           |  restart is checked too): a kept-local thread needs a
 *           |  model on this computer on the route, or it is refused
 *           |  with `lab.needs_local_model`. On every model call
 *           |  (`callScope`, asked by the internal endpoint): the call
 *           |  names its session, the mirror says which run that is,
 *           |  and the thread and notebook come from the run. The scope
 *           |  is read then, never remembered, so a notebook made
 *           |  private mid-run is private from the next call.
 *  Note     |  A call the mirror cannot tie to a run is refused when any
 *           |  lab run now working is in a kept-local notebook, and is
 *           |  treated as before otherwise. The reason: such a call
 *           |  could be that run's (its session id was forgotten), and
 *           |  sending a private notebook's text to a hosted model is
 *           |  the one mistake that cannot be taken back, while a call
 *           |  that belongs to no private run loses nothing by passing
 *           |  as it always did (the lab's key is already narrowed to
 *           |  sessions Core follows, lab/callers.ts). Auto mode is
 *           |  zero-touch: nothing here asks the person mid-run.
 *           |  Refusing is the safe choice, and the engine's error is
 *           |  turned into the run's own words (`privateRefusalOf`).
 * ------------------------------------------------------------------
 */

import { AncileError, type ModelConfig } from '@nvx/contracts';
import { isLocalModel } from '../engines/local';
import type { KeepsLocal } from '../privacy/knowledge-guard';

export const LAB_NEEDS_LOCAL = 'lab.needs_local_model';
export const LAB_CALL_UNPLACED = 'lab.private_call_unplaced';

/** A kept-local lab run, and no model on this computer to answer it. Nothing was sent. */
export function labNeedsLocal(): AncileError {
  return new AncileError({
    code: LAB_NEEDS_LOCAL,
    title: 'This notebook is private, so the lab needs a model on this computer',
    hint: 'Add a model on this computer in Settings → Models (for example with Ollama) and make sure it is on, then run the lab again. Or turn off Private for the notebook. Nothing was sent.',
    status: 403,
    errorClass: 'permanent',
  });
}

/** A model call that could belong to a private lab run, and could not be tied to any run. Nothing was sent. */
export function labCallUnplaced(): AncileError {
  return new AncileError({
    code: LAB_CALL_UNPLACED,
    title: 'A lab model call could not be matched to its run, and a private notebook is working',
    hint: 'The call was refused so nothing from the private notebook could reach a model off this computer. Run the lab again; if it keeps happening, restart NVX Ancile.',
    status: 403,
    errorClass: 'permanent',
  });
}

/** What a kept-local call must be answered under: which notebooks to name, and the answer to "does it keep data here". */
export interface LabCallScope {
  notebookIds: string[];
  keepsLocal: KeepsLocal;
}

export interface LabTurnLookup {
  /** The run a call belongs to, from the session it names (and its parent, for a subagent). Null: none Core can place. */
  turnFor(
    sessionId: string | undefined,
    parentId: string | undefined,
  ): { runId: string; threadId: string } | null;
  /** The lab runs working now. */
  activeTurns(): { threadId: string }[];
}

export interface LabPrivacyDeps {
  turns: LabTurnLookup;
  notebookOf(threadId: string): Promise<string | null>;
  /** Does this thread (in this notebook) keep its data on this computer? Fails closed: a lookup that throws says yes. */
  keepsLocal(ref: { threadId: string; notebookId: string | null }): Promise<boolean>;
  /** The models the lab's route reaches for a kept-local thread. Throws when routing finds none on this computer. */
  localRoute(): readonly ModelConfig[];
}

export interface LabPrivacy {
  /**
   * Null: this call may be answered as it always was (not a lab call, or a run in an open notebook).
   * A scope: only models on this computer may answer it. Throws `lab.private_call_unplaced` for a call
   * that names a session but belongs to no run Core can place while a kept-local run is working.
   */
  callScope(sessionId: string | undefined, parentId: string | undefined): Promise<LabCallScope | null>;
  /** Throws `lab.needs_local_model` when this thread keeps its data here and no model on this computer is on its route. */
  assertCanStart(threadId: string): Promise<void>;
}

export function labPrivacy(deps: LabPrivacyDeps): LabPrivacy {
  const refOf = async (threadId: string) => {
    // A notebook that cannot be read is no reason to look away: the scope reads the thread's own notebook anyway.
    const notebookId = await deps.notebookOf(threadId).catch(() => null);
    return { threadId, notebookId };
  };
  return {
    async callScope(sessionId, parentId) {
      if (!sessionId && !parentId) return null;
      const turn = deps.turns.turnFor(sessionId, parentId);
      if (turn) {
        const ref = await refOf(turn.threadId);
        if (!(await deps.keepsLocal(ref))) return null;
        // The notebook, or the thread itself when it has none: an empty list would read as "unscoped".
        return { notebookIds: [ref.notebookId ?? ref.threadId], keepsLocal: async () => true };
      }
      for (const t of deps.turns.activeTurns())
        if (await deps.keepsLocal(await refOf(t.threadId))) throw labCallUnplaced();
      return null;
    },

    async assertCanStart(threadId) {
      if (!(await deps.keepsLocal(await refOf(threadId)))) return;
      let route: readonly ModelConfig[];
      try {
        route = deps.localRoute();
      } catch {
        throw labNeedsLocal();
      }
      if (!route.some((m) => isLocalModel(m))) throw labNeedsLocal();
    },
  };
}

/**
 * The engine reports a refused model call as its own "the model failed" error, with the response body inside.
 * If that body is one of ours, the run says it in our words instead of "try again".
 */
export function privateRefusalOf(err: {
  name?: string;
  data?: { message?: string; responseBody?: string };
}): { code: string; title: string; hint: string } | null {
  const text = `${err.data?.responseBody ?? ''} ${err.data?.message ?? ''}`;
  for (const e of [labNeedsLocal(), labCallUnplaced()])
    if (text.includes(e.code) || text.includes(e.title))
      return { code: e.code, title: e.title, hint: e.hint };
  return null;
}
