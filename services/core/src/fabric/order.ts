/**
 * ------------------------------------------------------------------
 *  Title    |  One place that picks: the payment order on a chain
 *  Ref      |  roadmap FB1, PS1 · DESIGN.md §7.2 (Fallback chains)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Take the chain routing chose (tiers, the task class, the
 *           |  person's pick) and apply the payment fabric to it:
 *           |  private notebooks keep only sources on their own
 *           |  machines; sources at your limit, out by the vendor's
 *           |  word, or stepped away from on the ladder are left out;
 *           |  models of one class (the same quality on different
 *           |  bills) are put in your order. Every source change that
 *           |  moves the answer leaves a seam, never silently.
 *  How      |  Pure: the caller hands over what it knows (the order per
 *           |  family, the blocks per source, how to name things).
 *           |  The chain's shape is kept: a class's members swap places
 *           |  among the positions they already held, so tiers and the
 *           |  family preference routing chose stay as they were.
 *           |  When the head's family has nothing left, the person's
 *           |  all-out choice is returned for the caller to act on.
 *  Note     |  An order the person saved is their own choice, so it may
 *           |  put a dearer source behind a pinned one (the "same price
 *           |  or cheaper" rule does not override it).
 * ------------------------------------------------------------------
 */

import {
  type AllOutChoice,
  familyName,
  type ModelConfig,
  type PaymentOrder,
  type SeamCause,
  type SourceLimit,
  type SourceSeam,
  seamWords,
} from '@nvx/contracts';
import type { CapVerdict } from './budget';

/** Why a source is left out of routing right now. */
export interface Block {
  cause: Extract<SeamCause, 'limit' | 'exhausted' | 'ladder' | 'cap' | 'allowance'> | 'off';
  /** When it comes back, when known. */
  backAt: string | null;
  limit?: SourceLimit | null;
}

export interface OrderContext {
  /** The person's pick for this message (the chain's head), or null. */
  explicit: string | null;
  /** A source pinned for this call (a flow node's "Haiku · Included credit"); null: in my order. */
  pin?: string | null;
  /** A private notebook: only sources on this computer or your network. */
  local?: boolean;
  /**
   * The plan-time check across sources: can this model do what the turn needs (the tools the first
   * model had, pictures, the context)? When the fabric moves the answer to another source, models that
   * can go ahead of models that cannot, so a source change never quietly drops a tool.
   */
  fits?: (m: ModelConfig) => boolean;
}

export interface OrderDeps {
  sourceOf: (m: ModelConfig) => string;
  familyOf: (m: ModelConfig) => string;
  classOf: (m: ModelConfig) => string;
  /** Saved orders by family. */
  orders: ReadonlyMap<string, PaymentOrder>;
  /** Sources left out now, and why. */
  blocked: ReadonlyMap<string, Block>;
  /** The one rule for "runs on my own machines" (engines/local.ts), asked per model, never per source. */
  isLocal: (m: ModelConfig) => boolean;
  nameOf: (sourceId: string) => string;
  /**
   * The ready models of the same class on other sources. With a saved order for its family, they join
   * the chain behind it, so a plan at its limit hands over to the next source in your order even when
   * that source is dearer (your order is your choice).
   */
  siblingsOf?: (m: ModelConfig) => ModelConfig[];
  /** How a time reads in a seam note. */
  time?: (iso: string) => string;
  /**
   * BG1: a spend cap that leaves one model out (the same source may still answer another model). `first`
   * is true while nothing is kept yet: the model that would answer, which an ask or stop cap handles
   * itself, so only a model deeper in the chain is left out for one.
   */
  modelBlock?: (m: ModelConfig, first: boolean) => Block | undefined;
}

export interface AllOut {
  family: string;
  choice: AllOutChoice;
  /** The first reset among the family's sources, when known. */
  backAt: string | null;
}

export interface OrderResult {
  chain: ModelConfig[];
  seams: SourceSeam[];
  allOut: AllOut | null;
  /** BG1: a spend cap set to ask or stop stands in front of the model that would answer (fabric/budget.ts). */
  gate?: CapVerdict | null;
}

/** Where a source sits in its family's saved order; unlisted sources come after the listed ones. */
export function rankIn(order: PaymentOrder | undefined, source: string): number {
  if (!order) return 0;
  const i = order.entries.findIndex((e) => e.source === source);
  return i < 0 ? order.entries.length : i;
}

/** The order's say on a source: switched off in it. */
const offIn = (order: PaymentOrder | undefined, source: string) =>
  !!order?.entries.some((e) => e.source === source && !e.on);

export function applyOrder(input: readonly ModelConfig[], ctx: OrderContext, d: OrderDeps): OrderResult {
  const seams: SourceSeam[] = [];
  const original: ModelConfig[] = [];
  const seen = new Set<string>();
  for (const m of input) {
    if (seen.has(m.id)) continue;
    seen.add(m.id);
    original.push(m);
    if (!d.siblingsOf || !d.orders.has(d.familyOf(m))) continue;
    for (const sib of d.siblingsOf(m)) {
      if (seen.has(sib.id) || input.some((x) => x.id === sib.id)) continue;
      seen.add(sib.id);
      original.push(sib);
    }
  }
  const head = original[0];
  if (!head) return { chain: [], seams, allOut: null };

  // 1. A private notebook keeps only what runs on its own machines (the scope check still decides too).
  let chain = ctx.local ? original.filter((m) => d.isLocal(m)) : original;

  // 2. Leave out what is blocked: your limit, the vendor's word, the ladder, or off in your order.
  //    A pinned source (a flow node) is blocked like any other; its fallback is what follows it.
  const why = new Map<string, Block>();
  const kept: ModelConfig[] = [];
  for (const m of chain) {
    const s = d.sourceOf(m);
    const fam = d.familyOf(m);
    const b: Block | undefined =
      d.blocked.get(s) ??
      (offIn(d.orders.get(fam), s) ? ({ cause: 'off', backAt: null } as Block) : undefined) ??
      d.modelBlock?.(m, kept.length === 0);
    if (b) why.set(m.id, b);
    else kept.push(m);
  }
  chain = kept;

  // 3. Within a class, your order: members swap among the positions the class already held.
  const byClass = new Map<string, number[]>();
  chain.forEach((m, i) => {
    const k = d.classOf(m);
    byClass.set(k, [...(byClass.get(k) ?? []), i]);
  });
  const out = [...chain];
  // The person's own pick stays first: a reorder never moves a model they chose for this message.
  const fixed = ctx.explicit && chain[0]?.id === ctx.explicit ? 0 : -1;
  for (const positions of byClass.values()) {
    const slots = positions.filter((i) => i !== fixed);
    if (slots.length < 2) continue;
    const members = slots.map((i) => chain[i] as ModelConfig);
    const fam = d.familyOf(members[0] as ModelConfig);
    const order = d.orders.get(fam);
    if (!order) continue;
    const sorted = [...members].sort(
      (a, b) =>
        rankIn(order, d.sourceOf(a)) - rankIn(order, d.sourceOf(b)) ||
        members.indexOf(a) - members.indexOf(b),
    );
    slots.forEach((slot, j) => {
      out[slot] = sorted[j] as ModelConfig;
    });
  }
  chain = out;

  // 3b. The plan-time check: when the answer moved off the first model, put what can do the turn's work first.
  const fits = ctx.fits;
  if (fits && chain[0] && chain[0].id !== head.id && !fits(chain[0])) {
    const able = chain.filter(fits);
    if (able.length) chain = [...able, ...chain.filter((m) => !fits(m))];
  }

  // 4. The seam: the head would have answered, and now something else will (or nothing of its family).
  const headFamily = d.familyOf(head);
  const headSource = d.sourceOf(head);
  const headBlock = why.get(head.id);
  const next = chain[0];
  const sameFamilyLeft = chain.some((m) => d.familyOf(m) === headFamily);
  let allOut: AllOut | null = null;
  if (headBlock && headBlock.cause !== 'off') {
    const order = d.orders.get(headFamily);
    if (!sameFamilyLeft) {
      allOut = {
        family: headFamily,
        choice: order?.when_all_out ?? 'cheaper',
        backAt: firstBack([...why.values()]),
      };
    }
    const pinned = !!ctx.pin && ctx.pin === headSource;
    const cause: SeamCause = pinned
      ? 'pinned_limit'
      : allOut && allOut.choice === 'cheaper' && headBlock.cause !== 'cap' && headBlock.cause !== 'allowance'
        ? 'cheaper'
        : (headBlock.cause as SeamCause);
    const toSource = next ? d.sourceOf(next) : null;
    if (!allOut || allOut.choice === 'cheaper')
      seams.push({
        family: headFamily,
        from_source: headSource,
        to_source: toSource,
        cause,
        words: seamWords({
          cause,
          fromName: d.nameOf(headSource),
          // A cheaper model is named as a model: it is a different model, not the same one paid another way.
          toName: cause === 'cheaper' ? (next?.display_name ?? null) : toSource ? d.nameOf(toSource) : null,
          limit: headBlock.limit ?? null,
          backAt: headBlock.backAt,
          ...(d.time && { time: d.time }),
        }),
        back_at: headBlock.backAt,
      });
  }
  return { chain, seams, allOut };
}

function firstBack(blocks: readonly Block[]): string | null {
  const t = blocks.map((b) => (b.backAt ? Date.parse(b.backAt) : Number.NaN)).filter(Number.isFinite);
  return t.length ? new Date(Math.min(...t)).toISOString() : null;
}

/** The words of an all-out stop, for the error the person sees. */
export function allOutWords(a: AllOut, time?: (iso: string) => string): { title: string; hint: string } {
  const fam = familyName(a.family);
  const back = a.backAt && time ? time(a.backAt) : null;
  if (a.choice === 'wait')
    return {
      title: `Every way to pay for ${fam} is at your limit`,
      hint: back
        ? `NVX Ancile waits as you chose: send again after ${back}, when the first comes back, or raise a limit in Settings › Models › Payment sources.`
        : 'NVX Ancile waits as you chose: send again after the next reset, or raise a limit in Settings › Models › Payment sources.',
    };
  return {
    title: `Every way to pay for ${fam} is at your limit`,
    hint: 'Choose what to do: raise a limit in Settings › Models › Payment sources, pick a cheaper model from the model chip, or wait for the next reset.',
  };
}
