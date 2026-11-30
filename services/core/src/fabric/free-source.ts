/**
 * ------------------------------------------------------------------
 *  Title    |  The fabric's free source
 *  Ref      |  FR1b · spec FR1b · free/reader.ts
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Let every chain routing builds pass the free catalogue:
 *           |  a free offer that is paused, quarantined, unconfirmed,
 *           |  gone, out of quota, too small for the request or not
 *           |  allowed in a private notebook is left out, and when it
 *           |  was the model that would have answered, a seam says so.
 *  How      |  A thin adapter. The fabric hands its chain and the
 *           |  request's own facts (private notebook, tokens needed);
 *           |  FreeReader judges each model (free/reader.ts) and the
 *           |  seam is made here, in the words of the catalogue.
 *  Note     |  Nothing is reordered and nothing is added: a model the
 *           |  registry does not have is never invented. FR2's Free
 *           |  choice is the row that adds offers to a chain.
 * ------------------------------------------------------------------
 */

import { type ModelConfig, type SourceSeam, seamWords } from '@nvx/contracts';
import type { FreeReader } from '../free/reader';

export interface FreeGateContext {
  /** The request's notebook keeps to models on this computer. */
  local?: boolean | undefined;
  /** Tokens the request needs the window to hold, when known. */
  ctxTokens?: number | undefined;
}

/** What the fabric lends the source to name things. */
export interface FreeGateNames {
  sourceOf: (m: ModelConfig) => string;
  familyOf: (m: ModelConfig) => string;
  time: (iso: string) => string;
}

/** What the fabric asks of a free source (FabricDeps.free). */
export interface FreeGate {
  refresh(): Promise<void>;
  gate(
    chain: readonly ModelConfig[],
    ctx: FreeGateContext,
    names: FreeGateNames,
  ): { chain: ModelConfig[]; seams: SourceSeam[] };
}

export class FreeSource implements FreeGate {
  constructor(
    private readonly reader: FreeReader,
    private readonly isLocal: (m: ModelConfig) => boolean,
  ) {}

  /** Read the catalogue again (the fabric calls this as it rebuilds). */
  refresh(): Promise<void> {
    return this.reader.refresh();
  }

  /** May this model answer a request from this notebook? Null: it is not a free offer. */
  verdict(m: ModelConfig, ctx: { private: boolean; ctxTokens?: number }) {
    return this.reader.verdict(m, ctx, this.isLocal(m));
  }

  gate(
    chain: readonly ModelConfig[],
    ctx: FreeGateContext,
    names: FreeGateNames,
  ): { chain: ModelConfig[]; seams: SourceSeam[] } {
    const say = { private: ctx.local === true, ...(ctx.ctxTokens && { ctxTokens: ctx.ctxTokens }) };
    const left = new Map<string, { why: string; back: string | null }>();
    const kept: ModelConfig[] = [];
    for (const m of chain) {
      const v = this.verdict(m, say);
      if (v && !v.ok) left.set(m.id, { why: v.why, back: v.back_at });
      else kept.push(m);
    }
    if (!left.size) return { chain: [...chain], seams: [] };
    // A seam only when the model that would have answered is the one left out and something else now does.
    const head = chain[0];
    const out = head ? left.get(head.id) : undefined;
    const next = kept[0];
    if (!head || !out || !next) return { chain: kept, seams: [] };
    return {
      chain: kept,
      seams: [
        {
          family: names.familyOf(head),
          from_source: names.sourceOf(head),
          to_source: names.sourceOf(next),
          cause: 'free_offer',
          words: seamWords({
            cause: 'free_offer',
            fromName: head.display_name,
            toName: next.display_name,
            why: out.why,
            backAt: out.back,
            time: names.time,
          }),
          back_at: out.back,
        },
      ],
    };
  }
}
