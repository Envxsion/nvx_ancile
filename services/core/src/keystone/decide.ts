/**
 * ------------------------------------------------------------------
 *  Title    |  Keystone: the decision route (rung 2)
 *  Ref      |  K4, RT1 · DI3c · spec DI3 §6.1 (rung 2)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  When the words miss every phrase but one of Ancile's own
 *           |  views could answer ("how much have I burned lately"), ask
 *           |  a decision model to pick one of at most twelve views, or
 *           |  none, as a typed probability. Above the threshold the
 *           |  surface is drawn with no words written by any model; the
 *           |  line under it says a decision model picked it.
 *  How      |  One `choice` question over the views and "none" through
 *           |  Decisions' own router (decisions/ask.ts decideRoute, task
 *           |  `keystone_intent`): free allowances first, as the fabric
 *           |  orders; a private scope asks only a decision model on
 *           |  this computer, or skips this rung and the bar goes on to
 *           |  the answering model as before. Parameters come from the
 *           |  time words alone (the matcher's rules), never from the
 *           |  decision model. The rung is OFF: nothing calls it until
 *           |  it is bound and switched on (wiring/di3c.ts).
 *  Note     |  `measure()` scores the route on labelled questions so
 *           |  the person can decide whether to turn it on: how often it
 *           |  picks the right view, how often it picks one when none
 *           |  fits (the harmful miss), and how long it takes.
 * ------------------------------------------------------------------
 */

import { type KeystoneViewDecl, type KeystoneViewMatch, matchViewParams, viewLabel } from '@nvx/contracts';
import { type Decider, decideRoute } from '../decisions/ask';

/** At most this many views are put to the decision model. */
export const DECIDE_MAX_VIEWS = 12;
/** A pick below this probability is not taken. */
export const DECIDE_THRESHOLD = 0.8;
/** A question longer than this is a conversation, not a request for a view. */
export const DECIDE_MAX_WORDS = 24;

const NONE = 'none';

export interface Decided {
  match: KeystoneViewMatch;
  confidence: number;
  /** The route that answered, for the line under the surface and the receipt. */
  by: string;
}

/**
 * Which view, if any, answers this question. Null on every miss: no decision model, a low probability, "none",
 * an answer that does not fit, a question too long to be a request. Never throws.
 */
export async function decideView(
  router: Decider,
  question: string,
  decls: readonly KeystoneViewDecl[],
  opts: { private: boolean; now?: Date; threshold?: number; signal?: AbortSignal } = { private: false },
): Promise<Decided | null> {
  const text = question.trim();
  if (!text || text.split(/\s+/).length > DECIDE_MAX_WORDS) return null;
  const list = decls.slice(0, DECIDE_MAX_VIEWS);
  if (!list.length) return null;
  try {
    const r = await decideRoute(
      router,
      {
        text,
        instructions:
          "Which of these views of the person's own NVX Ancile data answers the request on its own? Choose none if none does, or if the request needs reasoning, advice or anything the view does not show.",
        routes: [
          ...list.map((d) => ({
            label: d.id,
            when: `${d.title}. Phrases: ${d.phrases.slice(0, 4).join(', ')}`,
          })),
          { label: NONE, when: 'None of these. The request needs words.' },
        ],
      },
      {
        ...(opts.signal ? { signal: opts.signal } : {}),
        // A private scope asks only a decision model on this computer.
        ...(opts.private ? { private: true, only: 'local' as const } : {}),
        purpose: 'decision',
      },
      'keystone_intent',
    );
    const id = r?.chose[0];
    if (!r || !id || id === NONE) return null;
    if (r.confidence < (opts.threshold ?? DECIDE_THRESHOLD)) return null;
    const decl = list.find((d) => d.id === id);
    if (!decl) return null;
    // The decision model chose the view; the parameters are the words' own (the time words, else the defaults).
    const params = matchViewParams(decl, text, opts.now ?? new Date());
    return {
      match: { id: decl.id, title: decl.title, params, label: viewLabel(decl, params) },
      confidence: r.confidence,
      by: r.by,
    };
  } catch {
    return null;
  }
}

/** One labelled question: the view it should reach, or null when no view should. */
export interface MeasureCase {
  question: string;
  expect: string | null;
}

export interface Measurement {
  cases: number;
  /** Chose the expected view, or nothing where nothing was expected. */
  right: number;
  /** Chose a view where none fits, or the wrong one: the miss that would draw a chart nobody asked for. */
  wrongPick: number;
  /** Chose nothing where a view was expected: the cheap miss, the model answers instead. */
  missed: number;
  /** Milliseconds each decision took, in order. */
  ms: number[];
  p50Ms: number;
  p95Ms: number;
}

/** Score the route on labelled questions. `decide` is the call under test; `clock` is injectable. */
export async function measure(
  decide: (q: string) => Promise<Decided | null>,
  cases: readonly MeasureCase[],
  clock: () => number = () => performance.now(),
): Promise<Measurement> {
  const ms: number[] = [];
  let right = 0;
  let wrongPick = 0;
  let missed = 0;
  for (const c of cases) {
    const t0 = clock();
    const got = await decide(c.question);
    ms.push(Math.round(clock() - t0));
    const id = got?.match.id ?? null;
    if (id === c.expect) right += 1;
    else if (id === null) missed += 1;
    else wrongPick += 1;
  }
  const sorted = [...ms].sort((a, b) => a - b);
  const at = (p: number) => sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))] ?? 0;
  return { cases: cases.length, right, wrongPick, missed, ms, p50Ms: at(0.5), p95Ms: at(0.95) };
}
