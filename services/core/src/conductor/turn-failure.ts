/**
 * ------------------------------------------------------------------
 *  Title    |  The conductor: how a failed model call is told, and
 *           |  routes and prices in words
 *  Ref      |  LF1 · moved out of pipeline.ts unchanged · DESIGN.md
 *           |  §7.2
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Turn a failure (no route, a chain that ran out, a model
 *           |  the person pinned) into the event the person reads, name
 *           |  a model’s price, and find a route when the registry has
 *           |  no fabric.
 *  How      |  describeFailure reads the error class; pinnedUnavailable
 *           |  offers the cheaper models and never moves a pinned model
 *           |  to a dearer one unasked.
 *  Note     |  The words come from the error class, never from the
 *           |  provider’s own text, which stays in the attempts.
 * ------------------------------------------------------------------
 */

import { AncileError, type Attempt, type Message, type ModelConfig, type RunEvent } from '@nvx/contracts';
import { CLAUDE_CODE_PROMPT_TOO_LONG, ccErrors } from '../claudecode/errors';
import type { SourceNames } from '../fabric/seams';
import { NODE_STILL_STARTING } from '../gateway/compute';
import { ChainFailedError, type FailedAttempt } from '../gateway/gateway';
import { canChat, type ModelRegistry, type Need, type Route, type RouteOptions } from '../gateway/registry';
import { NoRouteError } from '../gateway/router';
import { approxTokens } from '../memory/inject';
import type { TurnCheckpoint } from './turn-types';

/** One short sentence for the seam: the provider's own words when they read as a sentence, else the class in words. */
const CLASS_WORDS: Record<string, string> = {
  transient: 'had a temporary problem',
  capacity: 'was at capacity',
  refusal: 'declined the request',
  context_overflow: 'could not fit the conversation',
  policy: 'was blocked',
  permanent: 'is not available',
  bug: 'failed',
};
export function whyShort(name: string, a: { reason: string; detail: string }): string {
  const one = a.detail.replace(/\s+/g, ' ').trim();
  const sentence = /^[^{}<>]{8,160}$/.test(one) && !/\b(?:https?:|sk-|key)\b/i.test(one) ? one : '';
  if (sentence) return /[.!?]$/.test(sentence) ? sentence : `${sentence}.`;
  return `${name} ${CLASS_WORDS[a.reason] ?? 'could not answer'}.`;
}

/** What a stand-in model must handle for this turn: images it can see, and room for the conversation. */
/** FB1: the fabric's route, or the plain chain for a registry without one (a test's stand-in). */
export function fabricRoute(
  reg: ModelRegistry,
  taskClass: string,
  explicit: string | null | undefined,
  opts: RouteOptions,
): Route {
  if (typeof (reg as Partial<ModelRegistry>).route === 'function')
    return reg.route(taskClass, explicit, opts);
  const chain = reg.chain(taskClass, explicit, opts);
  return { chain, head: chain[0]?.id ?? null, seams: [], allOut: null };
}

/** FB1: the payment source of a model and a source's name, or nothing (no fabric, or a test's stand-in). */
export function fabricNames(reg: ModelRegistry): SourceNames {
  const r = reg as Partial<ModelRegistry>;
  return {
    sourceOf: (id) => (typeof r.sourceOf === 'function' ? reg.sourceOf(id) : null),
    nameOf: (id) => (typeof r.sourceName === 'function' ? reg.sourceName(id) : id),
  };
}

export function turnNeeds(all: readonly Message[]): { needs?: Need[]; ctxTokens?: number } {
  const hasImage = all.some((m) => m.parts.some((p) => p.type === 'image'));
  const text = all.flatMap((m) => m.parts.flatMap((p) => (p.type === 'text' ? [p.text] : []))).join(' ');
  const ctxTokens = approxTokens(text);
  return { ...(hasImage && { needs: ['vision' as const] }), ...(ctxTokens > 0 && { ctxTokens }) };
}

const perMtok = (n: number) => `$${Number(n.toFixed(n < 1 ? 3 : 2))}`;
export const priceWords = (m: ModelConfig) =>
  m.price.input_per_mtok === 0 && m.price.output_per_mtok === 0
    ? 'no per-token price'
    : `${perMtok(m.price.input_per_mtok)} in, ${perMtok(m.price.output_per_mtok)} out per million tokens`;

/**
 * "Same price or cheaper" (DESIGN.md §7.2): a model the person pinned fell back
 * only to models no dearer than it. When it fails and none of those can answer,
 * the turn stops here, naming the dearer models the unpinned route would have used,
 * so the person chooses (the Cockpit shows each as a button) instead of paying more unasked.
 */
export function pinnedUnavailable(
  err: unknown,
  cp: TurnCheckpoint,
  registry: ModelRegistry,
): { event: Omit<Extract<RunEvent, { type: 'error' }>, 'seq' | 'at' | 'type'> } | null {
  const pinned = cp.input.explicitModel;
  if (!(err instanceof ChainFailedError) || !pinned || err.attempts[0]?.model !== pinned) return null;
  const tried = new Set(err.attempts.map((a) => a.model));
  let route: ModelConfig[] = [];
  try {
    route = registry.chain(cp.input.taskClass, null);
  } catch {
    return null;
  }
  const was = registry.get(pinned);
  // Cheaper models first, from every ready chat model (not only this class's chain): the ones that
  // were not tried because the fallback list has a cap. Then the dearer ones the default route uses.
  const cheaper = was ? registry.cheaperThan(was, { exclude: tried }) : [];
  const seen = new Set<string>();
  const options = [...cheaper, ...route]
    .filter((m) => !tried.has(m.id) && m.id !== pinned && canChat(m) && !seen.has(m.id) && !!seen.add(m.id))
    .slice(0, 3)
    .map((m) => ({ model_id: m.id, name: m.display_name, price: priceWords(m) }));
  if (!options.length) return null;
  const name = was?.display_name ?? pinned;
  const first = err.attempts[0] as FailedAttempt;
  // Plain words from the class, never the provider's own text: that stays in the attempts below.
  // A GPU node that was still starting is not "at capacity": say what happened and that it may be ready soon.
  const what = first.detail.includes(NODE_STILL_STARTING)
    ? `${name}'s GPU node was still starting when the wait ran out; it may be ready in a few minutes.`
    : `${name} ${CLASS_WORDS[first.errorClass] ?? 'could not answer'}${first.errorClass === 'transient' ? ' and did not answer when asked again' : ''}.`;
  const others = err.attempts.length - 1;
  const cheaperTried = err.attempts.slice(1).some((a) => {
    const m = registry.get(a.model);
    return !!m && !!was && m.price.output_per_mtok <= was.price.output_per_mtok;
  });
  const next =
    others > 0 && cheaperTried
      ? 'The cheaper models tried after it could not answer either.'
      : 'No cheaper model could take over.';
  return {
    event: {
      code: 'model.pinned_unavailable',
      title: `${name} could not answer`,
      hint: `${what} ${next} NVX Ancile will not move a model you chose to a dearer one without asking.`,
      attempts: err.attempts.map((a) => ({
        target: a.model,
        class: a.errorClass,
        ms: 0,
        note: a.detail.slice(0, 300),
      })),
      options,
    },
  };
}

export function describeFailure(
  err: unknown,
): { event: Omit<Extract<RunEvent, { type: 'error' }>, 'seq' | 'at' | 'type'> } | null {
  if (err instanceof NoRouteError) {
    return {
      event: {
        code: 'model.not_configured',
        title: 'No model is ready to answer',
        hint: 'Add a provider key in Settings → Models, or start Ancile with the offline test model.',
        attempts: [],
      },
    };
  }
  if (err instanceof ChainFailedError) {
    const attempts: Attempt[] = err.attempts.map((a) => ({
      target: a.model,
      class: a.errorClass,
      ms: 0,
      note: a.detail.slice(0, 300),
    }));
    const tooLong = err.attempts.find((a) => a.detail.startsWith(CLAUDE_CODE_PROMPT_TOO_LONG));
    if (tooLong && err.attempts.length === 1) {
      const e = ccErrors.promptTooLong(tooLong.detail);
      return { event: { code: e.code, title: e.title, hint: e.hint, attempts } };
    }
    // The last model's trouble, when its provider's adapter named it (no credit, wrong region...).
    const named = err.attempts.at(-1);
    if (named?.code && named.title && named.hint)
      return { event: { code: named.code, title: named.title, hint: named.hint, attempts } };
    const auth = err.attempts.some((a) => /401|403|api key|x-api-key|unauthor/i.test(a.detail));
    return {
      event: {
        code: 'model.chain_exhausted',
        title: 'No model could answer',
        hint: auth
          ? 'A provider rejected its key. Update it in Settings → Models.'
          : 'Each attempt and its reason are listed. Check your keys and Health.',
        attempts,
      },
    };
  }
  if (err instanceof AncileError) {
    return { event: { code: err.code, title: err.title, hint: err.hint, attempts: err.attempts } };
  }
  return null;
}
