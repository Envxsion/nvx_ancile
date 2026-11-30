/**
 * ------------------------------------------------------------------
 *  Title    |  Free web search (DDGS), no key
 *  Ref      |  ROADMAP WB3 · docs/search.md (Free web search) ·
 *           |  services/knowledge/ancile_knowledge/websearch.py
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  A general web engine that needs no key and no set-up,
 *           |  for any model: the Knowledge service runs the DDGS
 *           |  metasearch library, which tries DuckDuckGo, Bing,
 *           |  Google, Brave, Mojeek and others in turn.
 *  How      |  The adapter asks Knowledge through `ctx.ddgs` (the layer
 *           |  rate-gates it, adds Core's proxy and sends it through
 *           |  resilience), reads the results, and puts every skipped
 *           |  backend in the engine's diagnostics. When every backend
 *           |  throttled it rests the engine 15 minutes; when a robot
 *           |  check stopped the rest, 30 minutes. Nothing is solved or
 *           |  got round.
 *  Note     |  Only the query leaves this computer. It is a courtesy
 *           |  allowance of 500 searches a day, held to 90%: these are
 *           |  public pages, and the allowance is ours, not theirs.
 * ------------------------------------------------------------------
 */

import { type Engine, EngineRested, HOUR, httpUrl, isoDate, plain } from '../engine';

const REST_THROTTLED_MS = 15 * 60_000;
const REST_BLOCKED_MS = 30 * 60_000;

/** What a person is told about a backend that was skipped. */
const BACKEND_WORDS: Record<string, string> = {
  rate_limit: 'asked us to slow down',
  bot_check: 'showed a robot check, which is never solved',
  timeout: 'did not answer in time',
  error: 'did not answer',
};

const label = (name: string) => name.charAt(0).toUpperCase() + name.slice(1);

export const ddgs: Engine = {
  id: 'ddgs',
  name: 'Free web search',
  kinds: ['general', 'news'],
  tier: 'free',
  key: 'none',
  rate: { minIntervalMs: 1_500, concurrency: 1 },
  // Our own politeness cap, not theirs; it rests at 90%.
  quota: { day: 500 },
  terms:
    'No key. Your query goes to public search pages (DuckDuckGo, Bing, Google, Brave, Mojeek and others) through the open DDGS library; nothing else leaves.',
  termsUrl: 'https://github.com/deedy5/ddgs',
  cacheTtlMs: HOUR,
  weight: 0.95,
  async search(ctx) {
    if (!ctx.ddgs)
      throw new EngineRested('parse', REST_BLOCKED_MS, {
        code: 'search.ddgs_unavailable',
        title: 'Free web search is not available here',
        hint: 'It runs in the knowledge service. Check Settings → Health → Knowledge, then try again.',
      });
    const r = await ctx.ddgs({
      query: ctx.query,
      kind: ctx.kind === 'news' ? 'news' : 'general',
      max_results: ctx.max,
    });
    const notes = r.skipped.map((s) => `${label(s.backend)} ${BACKEND_WORDS[s.reason] ?? 'did not answer'}.`);
    if (r.state === 'throttled')
      throw new EngineRested('rate', REST_THROTTLED_MS, {
        code: 'search.ddgs_throttled',
        title: 'Free web search was asked to slow down',
        hint: `Every backend it tried asked us to slow down${notes.length ? ` (${notes.join(' ')})` : ''}. It rests for 15 minutes; your other sources answer meanwhile.`,
        status: 429,
      });
    if (r.state === 'blocked')
      throw new EngineRested('captcha', REST_BLOCKED_MS, {
        code: 'search.ddgs_blocked',
        title: 'Free web search met a robot check',
        hint: `A backend showed a robot check, which is never solved or got round${notes.length ? ` (${notes.join(' ')})` : ''}. It rests for 30 minutes; your other sources answer meanwhile.`,
        status: 403,
      });
    if (r.state === 'unavailable') throw new Error(r.note ?? 'the free web search did not answer');
    return {
      results: r.results.flatMap((x) => {
        const url = httpUrl(x.url);
        return url
          ? [
              {
                url,
                title: plain(x.title, 300),
                snippet: plain(x.snippet),
                type: (ctx.kind === 'news' ? 'news' : 'page') as 'news' | 'page',
                published: isoDate(x.published),
              },
            ]
          : [];
      }),
      notes,
    };
  },
};
