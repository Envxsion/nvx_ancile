/**
 * ------------------------------------------------------------------
 *  Title    |  What a store adapter is asked and gives back
 *  Ref      |  RX1 · contracts/retrieval-plan.ts
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  The one interface the five stores (memory, sources,
 *           |  threads, skills, signals) are reached through, so the
 *           |  planner, the deadlines and the fusion treat them alike.
 *  How      |  An adapter turns what its store already has (a lookup
 *           |  that lived beside it) into candidates in the shared
 *           |  shape, best first. It owns no deadline: `ask.ts` gives
 *           |  it a signal that fires when its time is up, and a slow
 *           |  or failing adapter is simply left out of the answer.
 *  Note     |  `isPrivate` fails closed, and an adapter that cannot
 *           |  tell marks its candidates private.
 * ------------------------------------------------------------------
 */

import type { RetrievalCandidate, RetrievalStore } from '@nvx/contracts';

/** The notebook or thread a candidate came from: a ref the scope resolver can answer for. */
export interface PrivacyRef {
  notebookId?: string | null;
  threadId?: string | null;
}

export interface AskContext {
  query: string;
  workspaceId: string;
  notebookId: string | null;
  threadId: string | null;
  taskClass: string;
  /** The models this turn may answer with (the signal record is about them). */
  modelIds: string[];
  /** The reader keeps its data on this computer: anything embedded for it is embedded here (SR4). */
  localOnly: boolean;
  /** The most candidates to hand back. */
  limit: number;
  /** Is this notebook or thread private? True when it cannot be told. */
  isPrivate: (ref: PrivacyRef) => Promise<boolean>;
  /** Fires when this store's time is up. */
  signal: AbortSignal;
}

/**
 * Where asking a store goes. local: it reads this computer only and costs nothing, so it may be asked as soon as
 * the turn starts, while the plan is still being made. outside: it may cost money or send something off this
 * computer, so it is asked only after the plan has named it. A store that says nothing is outside.
 */
export type StoreReach = 'local' | 'outside';

export interface StoreAdapter {
  readonly store: RetrievalStore;
  readonly reach?: StoreReach;
  /** Candidates best first, on the store's own scale; at most `limit`. Throwing leaves the store out. */
  ask(ctx: AskContext): Promise<RetrievalCandidate[]>;
}

/** What the fusion embeds with: the memory module's shape (texts in, one model's vectors out). */
export type { Embedder } from '../memory/neighbours';
