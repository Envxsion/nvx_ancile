/**
 * ------------------------------------------------------------------
 *  Title    |  The search layer's small reply helpers
 *  Ref      |  WB2 §3 · docs/search.md
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  The empty reply, rounding, counting, answer
 *           |  de-duplication and the plain words for a rate and a
 *           |  rest, apart from layer.ts.
 *  How      |  Pure functions. Split from layer.ts for the long-file
 *           |  ratchet.
 * ------------------------------------------------------------------
 */

import type { WebAnswer, WebSearchKind, WebSearchReply } from '@nvx/contracts';
import type { Engine } from './engine';
import { type EngineList, normaliseUrl } from './merge';

export const empty = (
  query: string,
  kind: WebSearchKind,
  state: WebSearchReply['state'],
  note: string | null,
): WebSearchReply => ({
  query,
  kind,
  state,
  results: [],
  answers: [],
  engines: [],
  note,
  steps: [],
  cost_usd: 0,
  pages: [],
  outgoing: null,
  ms: 0,
});

export const count = (lists: EngineList[]) => lists.reduce((n, l) => n + l.results.length, 0);
export const round = (n: number) => Math.round(n * 10_000) / 10_000;

export function dedupeAnswers(a: WebAnswer[]): WebAnswer[] {
  const seen = new Set<string>();
  return a.filter((x) => {
    const k = `${x.kind}:${x.title.toLowerCase()}:${x.url ? normaliseUrl(x.url) : ''}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

export function rateWords(e: Engine, keyed: boolean): string {
  const ms = (keyed && e.rate.withKeyMs) || e.rate.minIntervalMs;
  const per =
    ms >= 60_000
      ? `${Math.round(60_000 / ms)} a minute`
      : ms >= 1_000
        ? `one every ${Math.round(ms / 100) / 10} s`
        : `${Math.round(1000 / ms)} a second`;
  return `${per}, ${e.rate.concurrency === 1 ? 'one at a time' : `${e.rate.concurrency} at once`}`;
}

const RESTS: Record<string, string> = {
  rate: 'it asked us to slow down',
  captcha: 'it showed a bot check, which is never solved',
  timeout: 'it stopped answering',
  misses: 'it stopped answering',
  parse: 'its replies changed shape',
  quota: 'its allowance is nearly used',
  key: 'it refused the key',
};

export function restNote(e: Engine, reason: string, until: number): string {
  return `${e.name} is resting until ${new Date(until).toISOString()}: ${RESTS[reason] ?? 'it failed'}.`;
}
