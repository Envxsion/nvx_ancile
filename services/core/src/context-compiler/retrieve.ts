/**
 * ------------------------------------------------------------------
 *  Title    |  A turn's retrieval across every store, into the compiler
 *  Ref      |  RX1 · retrieval/cross.ts · slices.ts · turn.ts
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  What the conductor calls once per turn where it used to
 *           |  search the sources and number the passages: ask the
 *           |  planned stores, fuse, cut the result to the model's
 *           |  slice, and hand back the passages (numbered as ever),
 *           |  the block of related work, and the notes that are
 *           |  worth reading for this question.
 *  How      |  `CrossRetriever` plans, asks within deadlines and fuses.
 *           |  `buildSlice` cuts the fused list to this model (its
 *           |  window, a hosted model's privacy). The passages that
 *           |  survive duplicates go to the compiler's own `ground`,
 *           |  so a `[n]` in the answer and a line in the receipt
 *           |  still agree. Skills, lessons and other conversations
 *           |  become one fenced block; memory notes become the
 *           |  `picked` map the memory pack reads its retrieved notes
 *           |  by. One `retrieval` part of the receipt names the plan,
 *           |  each store (asked, left out and why), what was merged,
 *           |  and every item that was kept or left out.
 *  Note     |  A turn's own slice is for the reader, not the model
 *           |  named first: a reader that keeps its data on this
 *           |  computer only ever has local models, so its private
 *           |  items are allowed; any other reader is treated as
 *           |  hosted and sees none. Cost scaling of a slice applies
 *           |  only to a run with several models (`slices`), so a
 *           |  one-model turn keeps the room it always had.
 *           |  The same fused list serves every model of a run: it is
 *           |  kept for the user's message for a few seconds, so a
 *           |  second model is a slice, not another search.
 * ------------------------------------------------------------------
 */

import {
  AncileError,
  type ContextItem,
  type ContextPartWrite,
  type ModelConfig,
  type RetrievalReceipt,
  type RetrievalStore,
  type SearchResponse,
  type SliceLine,
} from '@nvx/contracts';
import type { Grounding, groundingFrom, RetrievalLimits } from '../conductor/retrieval';
import { isLocalModel } from '../engines/local';
import { logFor } from '../obs/logger';
import { type SourcesAdapter, type SourcesFound, sourcesAdapter } from '../retrieval/adapters/sources';
import { relatedBlock } from '../retrieval/block';
import type { Crossed, CrossRetriever } from '../retrieval/cross';
import { storeSlow } from '../retrieval/errors';
import type { PrivacyRef } from '../retrieval/types';
import { asCandidate } from './candidates';
import type { MemoryPlan } from './memory';
import { buildSlice, type Slice, type SliceTarget } from './slices';

const log = logFor('context-compiler.retrieve');

type Meta = Parameters<typeof groundingFrom>[1];

/** What main.ts gives the compiler to make retrieval across stores possible. */
export interface CrossWiring {
  retriever: CrossRetriever;
  workspaceId: string;
  /** Does this reader keep its data on this computer? True when it cannot be told. */
  localOnly(ref: PrivacyRef): Promise<boolean>;
  /** Is this notebook or thread private? True when it cannot be told. */
  isPrivate(ref: PrivacyRef): Promise<boolean>;
  /** May memory be read here (the scope's switch)? False when it cannot be told. */
  memoryRead(ref: PrivacyRef): Promise<boolean>;
  /** Does a search of the sources embed its query here and cost nothing (a model on this computer)? False when not known. */
  sourcesStayHome?(): boolean;
}

export interface RetrieveAsk {
  query: string;
  notebookId: string | null;
  /** The model the turn is for (the first in its chain), when one can be named. */
  model: ModelConfig | undefined;
  /** The person @-mentioned a source: sources are asked whatever the plan says. */
  mentioned: boolean;
  /** The person stopped the turn: the stores still being asked are given up (see CrossCache.hold). */
  signal?: AbortSignal;
  /** The conductor's sources search for this turn; null when there is nothing to search (no notebook, or the model looks). */
  sources: null | {
    limits: RetrievalLimits;
    search: () => Promise<SourcesFound>;
    meta: Omit<Meta, 'via' | 'blockChars'>;
  };
}

export interface Retrieved {
  grounding: Grounding | null;
  /** The fenced block of related work for the end of the request; '' when there is none. */
  related: string;
  /** The sources search's own error, or the words for its being too slow; undefined when it did not fail. */
  sourcesError?: unknown;
  /** Memory notes to read for this question (`path#key` to relevance); undefined: read them as before. */
  picked?: Map<string, number>;
  /** What the stores gave, kept so the run's other models can take their slices from it. */
  run?: Run;
}

export interface Run {
  crossed: Crossed;
  sources: SourcesAdapter | null;
}

/** What the cache keeps for one user's message: the run, and what is needed to stop it. */
export interface CachedRun {
  run: Promise<Run>;
  /** Fires when every turn that wanted this run has been stopped before it finished. */
  stop: AbortController;
  /** Turns holding this run: it is stopped only when the last of them is. */
  holders: number;
  done: boolean;
  at: number;
}

/**
 * The fused list is kept for a user's message for a few seconds, so each model of a run takes its slice from it.
 * Several models share one run, so one model's Stop must not cut another's stores: the run is stopped only when
 * every turn holding it has been stopped.
 */
export class CrossCache {
  private readonly runs = new Map<string, CachedRun>();
  constructor(
    private readonly ttlMs = 20_000,
    private readonly max = 64,
    private readonly now: () => number = Date.now,
  ) {}

  /** The run for this key, unless it is old, or was stopped before it finished (its answers are not answers). */
  get(key: string): CachedRun | undefined {
    const hit = this.runs.get(key);
    if (!hit) return undefined;
    if (this.now() - hit.at > this.ttlMs || (hit.stop.signal.aborted && !hit.done)) {
      this.runs.delete(key);
      return undefined;
    }
    return hit;
  }

  set(key: string, run: Promise<Run>, stop: AbortController): CachedRun {
    if (this.runs.size >= this.max) this.runs.delete(this.runs.keys().next().value as string);
    const entry: CachedRun = { run, stop, holders: 0, done: false, at: this.now() };
    void run.finally(() => {
      entry.done = true;
    });
    this.runs.set(key, entry);
    return entry;
  }

  /** One more turn wants this run. When that turn is stopped and no other wants it, its open asks are given up. */
  hold(entry: CachedRun, signal: AbortSignal | undefined): void {
    entry.holders++;
    if (!signal) return;
    const release = () => {
      entry.holders--;
      if (entry.holders <= 0 && !entry.done) entry.stop.abort();
    };
    if (signal.aborted) {
      release();
      return;
    }
    signal.addEventListener('abort', release, { once: true });
    void entry.run.finally(() => signal.removeEventListener('abort', release));
  }
}
export const UNKNOWN_WINDOW = 128_000;

/** A model as a slice's target: where its prompts go, its window, its price and what it is for. */
export function targetOf(
  m: ModelConfig | undefined,
  role: SliceTarget['role'] = 'answer',
  priced = true,
): SliceTarget {
  return {
    id: m?.id ?? 'unknown',
    window: m?.context_window ?? UNKNOWN_WINDOW,
    // A model nobody can name is treated as hosted: the safe side.
    hosted: m ? !isLocalModel(m) : true,
    role,
    inputPerMtok: priced ? (m?.price?.input_per_mtok ?? 0) : 0,
  };
}

export const sliceLine = (s: Slice): SliceLine => ({
  model: s.target.id,
  hosted: s.target.hosted,
  role: s.target.role,
  room: s.room,
  kept: s.kept.length + (s.evidence?.got.chosen.length ?? 0),
  left_out:
    s.lines.filter((l) => !l.included).length +
    (s.evidence?.got.items.filter((i) => !i.included).length ?? 0),
  held_private: s.heldPrivate,
});

/** The receipt's account of retrieval for one answer. */
export function receiptOf(c: Crossed, slices: SliceLine[]): RetrievalReceipt {
  return {
    plan: c.plan,
    stores: c.outcomes,
    found: c.found,
    merged: c.fused.merged.length,
    dedupe: c.fused.dedupe,
    embedder: c.fused.embedder,
    ms: c.ms,
    slices,
  };
}

/** A line for an item the fusion left out as a duplicate of another. */
function duplicateLine(m: Crossed['fused']['merged'][number]): ContextItem {
  const cand = asCandidate(m.dropped, m.dropped.score);
  return {
    id: m.dropped.store === 'memory' ? m.dropped.provenance.ref : m.dropped.id,
    section: cand.section,
    part: cand.part,
    source: cand.source,
    page: cand.page ?? null,
    marker: null,
    score: Math.round(m.dropped.score * 1000) / 1000,
    state: cand.state,
    tokens: m.dropped.tokens,
    included: false,
    reason: 'duplicate',
    form: 'full',
  };
}

export interface TurnRun {
  threadId: string;
  userMessageId: string;
  taskClass: string;
  /** The compiler's mode, window and room for this turn's model. */
  plan: MemoryPlan;
  record: (w: ContextPartWrite) => Promise<void>;
  /** The compiler's `ground`, with the passage that must go in whatever the room. */
  ground: (
    response: SearchResponse,
    limits: RetrievalLimits,
    meta: Meta,
    mustId?: string,
  ) => Promise<Grounding>;
}

/** Ask every planned store for this turn, fuse, and give the compiler's pieces back. */
export async function retrieveTurn(
  w: CrossWiring,
  cache: CrossCache,
  t: TurnRun,
  ask: RetrieveAsk,
): Promise<Retrieved> {
  const ref: PrivacyRef = { notebookId: ask.notebookId, threadId: t.threadId };
  const localOnly = await w.localOnly(ref).catch(() => true);
  // Memory, other conversations, skills and what has been learned are all "memory" to a scope: off means off.
  const memoryOk = await w.memoryRead(ref).catch(() => false);
  const denied: ReadonlySet<RetrievalStore> = memoryOk
    ? new Set()
    : new Set<RetrievalStore>(['memory', 'threads', 'skills', 'signals']);
  const key = `${t.threadId}|${t.userMessageId}|${ask.query}`;
  let entry = cache.get(key);
  // A run that had no sources to search cannot serve a turn that has some (the model that could not look).
  if (entry && ask.sources && !(await entry.run).sources) entry = undefined;
  if (!entry) {
    // Asked while the plan is made only when it stays on this computer and costs nothing.
    const reach = localOnly || w.sourcesStayHome?.() ? ('local' as const) : ('outside' as const);
    const sources = ask.sources
      ? sourcesAdapter({ search: ask.sources.search, notebookId: ask.notebookId, reach })
      : null;
    const stop = new AbortController();
    const run = w.retriever
      .run({
        query: ask.query,
        workspaceId: w.workspaceId,
        notebookId: ask.notebookId,
        threadId: t.threadId,
        taskClass: t.taskClass,
        modelIds: ask.model ? [ask.model.id] : [],
        localOnly,
        isPrivate: w.isPrivate,
        sources,
        denied,
        signal: stop.signal,
        ...(ask.mentioned && { required: ['sources' as RetrievalStore] }),
      })
      .then((crossed) => ({ crossed, sources }));
    entry = cache.set(key, run, stop);
  }
  cache.hold(entry, ask.signal);
  const { crossed, sources } = await entry.run;

  // The turn's slice: this reader is hosted unless it keeps its data on this computer.
  const target: SliceTarget = { ...targetOf(ask.model, 'answer', false), hosted: !localOnly };
  const found = sources?.found() ?? null;
  const hitsById = new Map((found?.response.hits ?? []).map((h) => [h.chunk_id, h] as const));
  const slice = buildSlice({
    fused: crossed.fused.items,
    target,
    mode: t.plan.mode,
    modeReason: t.plan.reason,
    opening: `${t.threadId}|${t.userMessageId}`,
    hitOf: (id) => hitsById.get(id),
    limits: ask.sources?.limits ?? { k: 8, perSource: 4 },
    ...(found && { via: found.via }),
  });

  // The passages, numbered as ever by the compiler.
  const outcome = (s: RetrievalStore) => crossed.outcomes.find((o) => o.store === s);
  let grounding: Grounding | null = null;
  let sourcesError: unknown;
  const src = outcome('sources');
  if (ask.sources && sources) {
    // Asked early and then left out by the plan (skip not_planned): the search ran, and the plan said it was not wanted.
    if (src?.asked && src.skip === null && found) {
      grounding = await t.ground(
        { ...found.response, hits: slice.hits },
        ask.sources.limits,
        { ...ask.sources.meta, via: found.via },
        slice.best?.c.store === 'sources' ? slice.best.c.provenance.ref : undefined,
      );
    } else if (src?.skip === 'deadline') {
      sourcesError = storeSlow('sources', src.ms);
    } else if (src?.skip === 'unavailable') {
      const own = sources.failure();
      sourcesError = own instanceof AncileError ? own : (own ?? new Error('sources unavailable'));
    }
  }

  // The other stores: one fenced block, and the notes memory should read for this question.
  const related = relatedBlock(
    slice.kept
      .filter((f) => f.c.store === 'skills' || f.c.store === 'signals' || f.c.store === 'threads')
      .map((f) => ({
        store: f.c.store,
        label: f.c.provenance.label,
        text: f.c.text,
        at: f.c.provenance.at,
      })),
  );
  // Memory read for the question follows the plan: asked, the notes that won; left out by the plan, none;
  // not asked for any other reason (slow, down, not wired), the notes are read as they were.
  const mem = outcome('memory');
  const picked: Map<string, number> | undefined = mem?.asked
    ? new Map(
        slice.kept
          .filter((f) => f.c.store === 'memory')
          .map((f) => [f.c.provenance.ref, f.relevance] as const),
      )
    : mem?.skip === 'not_planned'
      ? new Map()
      : undefined;

  // The receipt: kept notes are written by the memory pack's own read; everything else is here.
  await t
    .record({
      part: 'retrieval',
      items: [
        ...slice.lines.filter((l) => !(l.included && l.part === 'ranked')),
        ...crossed.fused.merged.map(duplicateLine),
      ],
      mode: t.plan.mode,
      mode_reason: t.plan.reason,
      window: t.plan.window,
      room: t.plan.room,
      // The rooms are the memory read's and the passages': nothing here adds to them.
      budgets: { rules: 0, facts: 0, recent: 0, evidence: 0 },
      retrieval: receiptOf(crossed, [sliceLine(slice)]),
    })
    .catch((err: unknown) => log.warn({ err }, 'the retrieval receipt could not be kept'));

  return {
    grounding,
    related,
    ...(sourcesError !== undefined && { sourcesError }),
    ...(picked && { picked }),
    run: { crossed, sources },
  };
}
