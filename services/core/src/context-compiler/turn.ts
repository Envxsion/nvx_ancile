/**
 * ------------------------------------------------------------------
 *  Title    |  One turn's handle on the context compiler
 *  Ref      |  M11 · spec M11
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  What the conductor calls, in single lines, where it
 *           |  packs context: the memory pack (which gets a hook the
 *           |  memory service runs on the files it gathered), the
 *           |  limits of a search, the passages it found, and the
 *           |  task state it adds. Each also writes the receipt. RX1:
 *           |  `retrieve` asks every planned store (the sources among
 *           |  them) in one call, and `slice` gives another model of
 *           |  the same run its part of what was found.
 *  How      |  `turnContext` returns the compiler's turn, or, with no
 *           |  compiler, a plain one that packs exactly as the
 *           |  conductor did before: per-source cap, the block's own
 *           |  length limit, no receipt. The memory notes read first
 *           |  (the frozen start of the request) follow the window and
 *           |  a waiting handover, but not the deep job: asking one
 *           |  deep question must not rewrite the cached start of the
 *           |  thread, and back again (a handover starts a new epoch
 *           |  on the new model anyway, so it may). The notes read for
 *           |  the question, the passages and the task state use the
 *           |  turn's own mode.
 *  Note     |  A receipt that cannot be written is logged and the turn
 *           |  goes on: nothing here may hold an answer up.
 * ------------------------------------------------------------------
 */

import type { ContextPartWrite, ModelConfig, SearchResponse, SliceLine } from '@nvx/contracts';
import {
  capPerSource,
  DEFAULT_LIMITS,
  type Grounding,
  groundingFrom,
  type RetrievalLimits,
} from '../conductor/retrieval';
import { approxTokens } from '../memory/inject';
import { logFor } from '../obs/logger';
import { relatedBlock } from '../retrieval/block';
import { groundCompiled } from './evidence';
import { type MemoryPlan, memoryCompile, type PackCompile } from './memory';
import {
  type RetrieveAsk,
  type Retrieved,
  retrieveTurn,
  sliceLine,
  targetOf,
  UNKNOWN_WINDOW,
} from './retrieve';
import type { ContextCompiler } from './service';
import { buildSlice } from './slices';
import { chooseMode, MODES, roomOf, stableMode } from './table';

const log = logFor('context-compiler');

type Meta = Parameters<typeof groundingFrom>[1];

export interface TurnContext {
  /** The hook the memory service runs on the files it gathered; undefined: pack as before. */
  memory(target: ModelConfig | undefined, part?: 'pinned' | 'ranked'): PackCompile | undefined;
  /** The search limits of this turn (the mode may ask for more or fewer passages). */
  limits(base: RetrievalLimits | undefined, model: ModelConfig | undefined): Promise<RetrievalLimits>;
  /** Choose, order and number the passages a search found. */
  ground(response: SearchResponse, limits: RetrievalLimits, meta: Meta): Promise<Grounding>;
  /**
   * RX1: search the sources (when there is something to search) and ask the other stores the plan names, fuse, and
   * give back the numbered passages, the block of related work and the notes memory should read. Without the
   * retrieval planner wired, exactly `ground` of the search, as before. Never throws.
   */
  retrieve(ask: RetrieveAsk): Promise<Retrieved>;
  /** RX1: the memory notes to read for this question, as `retrieve` found them (`path#key` to relevance); undefined: as before. */
  picked(): ReadonlyMap<string, number> | undefined;
  /**
   * RX1 step 2: what one more model of this run is given, from the same fused list: the turn's passages that fit
   * its window, price and job (numbered as the turn's are) and its block of related work. Null when `retrieve`
   * has not run or the planner is not wired; the caller then gives every model the turn's own block.
   */
  slice(model: ModelConfig | undefined, role?: 'answer' | 'check' | 'route'): Promise<TurnSlice | null>;
  /** The task state added to the request, noted in the receipt; returned as it came. */
  task(text: string): Promise<string>;
  /** Memory was not read for this turn (a scope or a private notebook says no). Always null: the pack's answer. */
  kept(what: 'memory', scope: { private: boolean }): Promise<null>;
  /**
   * AM1: what other threads left for this one, taken at this turn boundary and given to this run once. The block
   * is data from another agent, fenced and labelled; '' when none waits. A fault here is logged and costs the
   * turn nothing: the messages stay waiting.
   */
  mail(): Promise<string>;
}

/** What one model of a run is given of the turn's retrieval. */
export interface TurnSlice {
  /** The turn's numbered passages that fit this model, in the turn's numbering; '' when none. */
  passages: string;
  /** Related work from other conversations, skills and what has been learned; '' when none. */
  related: string;
  line: SliceLine;
  /** The block for a step: the passages, what goes after them (linked summaries), the related work, then what comes last. */
  block(afterPassages: string, last: string): string;
}

/** The search as the conductor made it before the retrieval planner: the compiler's `ground` of what it found. */
async function searchAndGround(ground: TurnContext['ground'], ask: RetrieveAsk): Promise<Retrieved> {
  if (!ask.sources) return { grounding: null, related: '' };
  try {
    const { response, via } = await ask.sources.search();
    return {
      grounding: await ground(response, ask.sources.limits, { ...ask.sources.meta, via }),
      related: '',
    };
  } catch (err) {
    return { grounding: null, related: '', sourcesError: err };
  }
}

/** The conductor as it was before the compiler: no receipt, the packers' own limits. */
export const NO_CONTEXT: TurnContext = {
  memory: () => undefined,
  limits: async (base) => base ?? DEFAULT_LIMITS,
  ground: async (response, limits, meta) =>
    groundingFrom({ ...response, hits: capPerSource(response.hits, limits.k, limits.perSource) }, meta),
  retrieve: (ask) => searchAndGround(NO_CONTEXT.ground, ask),
  picked: () => undefined,
  slice: async () => null,
  task: async (text) => text,
  kept: async () => null,
  mail: async () => '',
};

export interface TurnFacts {
  threadId: string;
  userMessageId: string;
  assistantMessageId: string;
  taskClass: string;
}

export class ActiveTurn implements TurnContext {
  private handoff: Promise<boolean> | undefined;
  private evidence: MemoryPlan | undefined;
  /** The window of the model whose memory was last packed (the receipt's header when nothing was searched). */
  private window: number | undefined;

  constructor(
    private readonly c: ContextCompiler,
    private readonly t: TurnFacts & { runId: string; traceId: string },
  ) {}

  private async inHandoff(): Promise<boolean> {
    this.handoff ??= (
      this.c.deps.handoff?.({
        threadId: this.t.threadId,
        headId: this.t.userMessageId,
        runId: this.t.runId,
      }) ?? Promise.resolve(false)
    ).catch(() => false);
    return this.handoff;
  }

  private async turnPlan(window: number, part: MemoryPlan['part']): Promise<MemoryPlan> {
    const { mode, reason } = chooseMode({
      taskClass: this.t.taskClass,
      handoff: await this.inHandoff(),
      window,
    });
    return { mode, reason, window, room: roomOf(mode, window), part };
  }

  private record = async (w: ContextPartWrite): Promise<void> => {
    try {
      await this.c.deps.store.putPart(
        { messageId: this.t.assistantMessageId, threadId: this.t.threadId, traceId: this.t.traceId },
        w,
      );
    } catch (err) {
      log.warn({ err, message_id: this.t.assistantMessageId }, 'the context receipt could not be kept');
    }
  };

  memory(target: ModelConfig | undefined, part?: 'pinned' | 'ranked'): PackCompile | undefined {
    if (!target) return undefined;
    const window = target.context_window;
    this.window = window;
    return async (files, budget, over) => {
      try {
        const turn = await this.turnPlan(window, part);
        // The notes read first are frozen into the start of the request: a deep question must not rewrite them.
        const plan: MemoryPlan =
          part !== 'ranked' && turn.mode === 'deep'
            ? {
                ...turn,
                mode: stableMode(window),
                reason: 'default',
                room: roomOf(stableMode(window), window),
              }
            : turn;
        return await memoryCompile({
          plan,
          sectionOf: this.c.sectionOf,
          record: this.record,
          ...(this.c.deps.skipped && { skipped: this.c.deps.skipped }),
        })(files, budget, over);
      } catch (err) {
        // A fault here must not cost the answer its memory: the notes are packed as they were before the compiler.
        log.warn({ err }, 'the context compiler could not pick the notes; they are packed as before');
        return { files, budget };
      }
    };
  }

  async limits(base: RetrievalLimits | undefined, model: ModelConfig | undefined): Promise<RetrievalLimits> {
    const b = base ?? DEFAULT_LIMITS;
    this.evidence = await this.turnPlan(model?.context_window ?? UNKNOWN_WINDOW, undefined);
    return { k: MODES[this.evidence.mode].k ?? b.k, perSource: b.perSource };
  }

  async ground(response: SearchResponse, limits: RetrievalLimits, meta: Meta): Promise<Grounding> {
    try {
      const plan = this.evidence ?? (await this.turnPlan(UNKNOWN_WINDOW, undefined));
      return await groundCompiled(response, limits, plan, meta, this.record);
    } catch (err) {
      // The same for the passages: numbered and packed as before the compiler.
      log.warn({ err }, 'the context compiler could not pick the passages; they are packed as before');
      return NO_CONTEXT.ground(response, limits, meta);
    }
  }

  /** What `retrieve` found, for the slices of the other models of the run. */
  private across: { ask: RetrieveAsk; got: Retrieved } | undefined;

  async retrieve(ask: RetrieveAsk): Promise<Retrieved> {
    const cross = this.c.deps.cross;
    const plain = () => searchAndGround((r, l, m) => this.ground(r, l, m), ask);
    if (!cross) return plain();
    try {
      const plan =
        this.evidence ?? (await this.turnPlan(ask.model?.context_window ?? UNKNOWN_WINDOW, undefined));
      const got = await retrieveTurn(
        cross,
        this.c.crossCache,
        {
          threadId: this.t.threadId,
          userMessageId: this.t.userMessageId,
          taskClass: this.t.taskClass,
          plan,
          record: this.record,
          ground: (response, limits, meta, mustId) =>
            groundCompiled(response, limits, plan, meta, this.record, mustId),
        },
        ask,
      );
      this.across = { ask, got };
      return got;
    } catch (err) {
      // The turn is answered as it was before retrieval across stores: the sources searched and numbered alone.
      log.warn({ err }, 'retrieval across stores failed; the sources are searched alone');
      this.across = undefined;
      return plain();
    }
  }

  picked(): ReadonlyMap<string, number> | undefined {
    return this.across?.got.picked;
  }

  async slice(
    model: ModelConfig | undefined,
    role: 'answer' | 'check' | 'route' = 'answer',
  ): Promise<TurnSlice | null> {
    const a = this.across;
    const run = a?.got.run;
    if (!a || !run) return null;
    try {
      const window = model?.context_window ?? UNKNOWN_WINDOW;
      const { mode, reason } = chooseMode({
        taskClass: this.t.taskClass,
        handoff: await this.inHandoff(),
        window,
      });
      const found = run.sources?.found() ?? null;
      const hitsById = new Map((found?.response.hits ?? []).map((h) => [h.chunk_id, h] as const));
      const s = buildSlice({
        fused: run.crossed.fused.items,
        target: targetOf(model, role, true),
        mode,
        modeReason: reason,
        opening: `${this.t.threadId}|${this.t.userMessageId}`,
        hitOf: (id) => hitsById.get(id),
        limits: a.ask.sources?.limits ?? { k: 8, perSource: 4 },
        ...(found && { via: found.via }),
      });
      // The passages keep the turn's numbers: the answer's [n] is resolved against the turn's own list.
      let passages = '';
      const grounded = a.got.grounding;
      if (grounded && found && a.ask.sources) {
        const fits = new Set(s.evidence?.got.chosen.map((c) => c.id) ?? []);
        const turnHits = grounded.trace.hits.flatMap((h) => hitsById.get(h.chunk_id) ?? []);
        const only = new Set(turnHits.filter((h) => fits.has(h.chunk_id)).map((h) => h.chunk_id));
        if (only.size)
          passages = groundingFrom(
            { ...found.response, hits: turnHits },
            { ...a.ask.sources.meta, via: found.via, blockChars: Number.POSITIVE_INFINITY, only },
          ).block;
      }
      const related = relatedBlock(
        s.kept
          .filter((f) => f.c.store === 'skills' || f.c.store === 'signals' || f.c.store === 'threads')
          .map((f) => ({
            store: f.c.store,
            label: f.c.provenance.label,
            text: f.c.text,
            at: f.c.provenance.at,
          })),
      );
      const block = (after: string, last: string) =>
        [passages, after, related, last].filter(Boolean).join('\n\n');
      return { passages, related, line: sliceLine(s), block };
    } catch (err) {
      log.warn({ err }, "a model's slice could not be cut; it is given the turn's own block");
      return null;
    }
  }

  async task(text: string): Promise<string> {
    if (!text) return text;
    const plan = this.evidence ?? (await this.turnPlan(this.window ?? UNKNOWN_WINDOW, undefined));
    await this.record({
      part: 'task',
      items: [
        {
          id: 'task_state',
          section: 'recent',
          part: 'task',
          source: 'Task state',
          page: null,
          marker: null,
          score: null,
          state: 'confirmed',
          tokens: approxTokens(text),
          included: true,
          reason: null,
          form: 'full',
        },
      ],
      mode: plan.mode,
      mode_reason: plan.reason,
      window: plan.window,
      room: plan.room,
      budgets: { rules: 0, facts: 0, recent: 0, evidence: 0 },
    });
    return text;
  }

  async kept(what: 'memory', scope: { private: boolean }): Promise<null> {
    await this.record({
      part: 'memory',
      items: [
        {
          id: what,
          section: 'facts',
          part: 'memory',
          source: 'Memory',
          page: null,
          marker: null,
          score: null,
          state: 'confirmed',
          tokens: 0,
          included: false,
          reason: scope.private ? 'private' : 'scope',
          form: 'full',
        },
      ],
      mode: 'balanced',
      mode_reason: 'default',
      window: 0,
      room: 0,
      budgets: { rules: 0, facts: 0, recent: 0, evidence: 0 },
    });
    return null;
  }

  async mail(): Promise<string> {
    const take = this.c.deps.mail;
    if (!take) return '';
    try {
      return await take({
        threadId: this.t.threadId,
        runId: this.t.runId,
        userMessageId: this.t.userMessageId,
      });
    } catch (err) {
      // The messages stay waiting for the next turn; this one is answered without them.
      log.warn(
        { err, thread_id: this.t.threadId },
        'waiting messages could not be read; the turn goes on without them',
      );
      return '';
    }
  }
}

/** The compiler's turn, or the plain one when there is no compiler. */
export function turnContext(
  compiler: ContextCompiler | undefined,
  input: TurnFacts,
  run: { id: string; traceId: string },
): TurnContext {
  return compiler ? new ActiveTurn(compiler, { ...input, runId: run.id, traceId: run.traceId }) : NO_CONTEXT;
}
