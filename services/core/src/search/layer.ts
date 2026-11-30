/**
 * ------------------------------------------------------------------
 *  Title    |  The search layer
 *  Ref      |  WB2 §3 to §7 · docs/search.md · docs/api.md (Search)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  One way to ask the web for everything in NVX Ancile:
 *           |  many engines at once under deadlines, failures rested,
 *           |  results merged and ranked by what held up for you, the
 *           |  top pages read, one cache for every caller, free first.
 *  How      |  query(): privacy first (a private notebook does not
 *           |  search unless Settings allows it, and then shows the
 *           |  query before it leaves); the kind of question picks the
 *           |  engines; the free step fans out to them with 4 s each
 *           |  and 6 s in all (a late reply is dropped from this answer
 *           |  and still cached); then, only when the free step found
 *           |  too little, a model's own web search, the free tiers on
 *           |  your keys, and the cheapest paid engine on your key,
 *           |  each step's cost in the reply. onResults() streams the
 *           |  merged list as each engine answers; pages are read after
 *           |  and streamed with onPage(). read() reads one page.
 *           |  outcome() teaches the reliability counts.
 *  Note     |  Only the query leaves: never notebook text, memory or a
 *           |  conversation. Never a made-up citation: no answer is
 *           |  "none" with the reason in words. TODO(phase-5): query
 *           |  rewriting by a tiny model for long or many-part
 *           |  questions (local in private notebooks). TODO(phase-6): Pro seam.
 * ------------------------------------------------------------------
 */

import { createHmac, randomBytes } from 'node:crypto';
import {
  type DdgsReply,
  type DdgsRequestInput,
  searchUserAgent,
  WEB_SEARCH_LIMITS,
  type WebAnswer,
  type WebEngineId,
  type WebEngineInfo,
  type WebEngineRun,
  type WebOutcome,
  type WebOutgoing,
  type WebPage,
  type WebResult,
  type WebRotationStep,
  type WebRotationView,
  type WebSearchKind,
  WebSearchQuery,
  type WebSearchQueryInput,
  type WebSearchReply,
} from '@nvx/contracts';
import { parseRetryAfter } from '@nvx/resilience';
import { SearchCache } from './cache';
import {
  BotCheckError,
  type Engine,
  type EngineReply,
  EngineRested,
  KeyRefused,
  type Parsed,
  RateLimited,
  ShapeError,
  Throttled,
  Unanswered,
} from './engine';
import { DEFAULTS_BY_KIND, ENGINES, type EngineKey } from './engines';
import { EngineHealth, REST_MS } from './health';
import { ENGINE_CREDENTIAL } from './keys';
import { kindOf } from './kind';
import { type EngineList, fuse } from './merge';
import { RateGates, realClock } from './rate';
import { BOT_PAGE, PageReader } from './read';
import { Reliability } from './reliability';
import { count, dedupeAnswers, empty, rateWords, restNote, round } from './reply';
import { type Candidate, type Lanes, plan, rotationView, SearchRotation } from './rotation';
import { decodeText, Refused, readBody, SearchTransport } from './transport';
import type { LayerDeps, QueryCtx } from './types';

/** Fewer good results than this from the free step, and the rotation's next steps run. */
export const ENOUGH = 3;
/** The most an engine's reply is read. */
const REPLY_BYTES = 2 * 1024 * 1024;

export const PRIVATE_NOTE =
  'This notebook keeps everything on this computer, so the web was not searched. Only your sources were used.';

export { searchFreeDeps } from './ddgs-call';
export type { LayerDeps, ModelSearch, Privacy, QueryCtx, SearchProHooks } from './types';

const TOKEN_KEY = randomBytes(32);

/** How many keyed engines a general question may ask in turn, and how many free ones (it stops once it has enough). */
const QUALITY_TURNS = 2;
const FREE_TURNS = 3;
/** Under this much of the deadline left, the next engine in a lane is not started. */
const MIN_LEFT_MS = 700;

export class SearchLayer {
  readonly health: EngineHealth;
  readonly rotation: SearchRotation;
  readonly reliability: Reliability;
  readonly cache: SearchCache;
  readonly transport: SearchTransport;
  readonly reader: PageReader;
  private readonly rates: RateGates;
  private readonly engines: Record<EngineKey, Engine>;
  private readonly now: () => number;

  constructor(private readonly deps: LayerDeps) {
    this.now = deps.now ?? Date.now;
    this.health = deps.health ?? new EngineHealth({ now: this.now });
    this.rotation = deps.rotation ?? new SearchRotation({ now: this.now });
    this.reliability =
      deps.reliability ?? new Reliability({ all: async () => [], put: async () => undefined });
    this.cache = deps.cache ?? new SearchCache({ now: this.now });
    this.rates = deps.rates ?? new RateGates({ now: this.now, sleep: realClock.sleep });
    this.engines = { ...ENGINES, ...deps.engines } as Record<EngineKey, Engine>;
    this.transport = new SearchTransport({
      userAgent: () => this.userAgent(),
      proxy: () => deps.settings.now().proxy_url,
      ownOrigin: () => deps.settings.searxng().url,
      ...(deps.connect && { connect: deps.connect }),
      ...(deps.resolve && { resolve: deps.resolve }),
    });
    // Pages get no exception for the person's own SearXNG: an address on their network is never read as a page.
    const pages = new SearchTransport({
      userAgent: () => this.userAgent(),
      proxy: () => deps.settings.now().proxy_url,
      ...(deps.connect && { connect: deps.connect }),
      ...(deps.resolve && { resolve: deps.resolve }),
    });
    this.reader = new PageReader({ transport: pages, cache: this.cache });
  }

  /** The honest User-Agent: no contact address unless the person entered one (product decision 1). */
  userAgent(contact?: string | null): string {
    return searchUserAgent(this.deps.version, contact ?? null);
  }

  /** The exact query and engines, signed, so a "yes" covers only what was shown. */
  private token(query: string, engines: readonly string[]): string {
    return createHmac('sha256', TOKEN_KEY)
      .update(`${query}\u0000${[...engines].sort().join(',')}`)
      .digest('hex')
      .slice(0, 32);
  }

  /* ---- what each engine needs before it is asked ---------------------------------- */

  private async keyFor(e: Engine): Promise<string | undefined> {
    const cred = ENGINE_CREDENTIAL[e.id];
    if (!cred || e.key === 'none') return undefined;
    return (await this.deps.keyOf(cred).catch(() => undefined))?.trim() || undefined;
  }

  /** Ready to ask now, or why not (a run row for the reply, when it should be shown). */
  private async readiness(
    e: Engine,
  ): Promise<
    | { ok: true; key: string | undefined }
    | { ok: false; run: WebEngineRun | null; state: WebEngineInfo['state'] }
  > {
    const s = this.deps.settings.now();
    if (s.off.includes(e.id)) return { ok: false, run: null, state: 'off' };
    if (e.id === 'searxng' && !this.deps.settings.searxng().url)
      return { ok: false, run: null, state: 'no_address' };
    // Free web search is one switch in Settings; without the Knowledge service wired there is nothing to ask.
    if (e.id === 'ddgs' && (!s.free_web || !this.deps.ddgs)) return { ok: false, run: null, state: 'off' };
    const key = await this.keyFor(e);
    if (e.key === 'required' && !key) return { ok: false, run: null, state: 'no_key' };
    const quota = await this.quotaRest(e, !!key);
    const rest = quota ?? this.health.restOf(e.id);
    if (rest)
      return {
        ok: false,
        state: 'rested',
        run: {
          engine: e.id,
          state: 'rested',
          ms: 0,
          count: 0,
          note: restNote(e, rest.reason, rest.until),
          cost_usd: 0,
        },
      };
    return { ok: true, key };
  }

  private async quotaRest(e: Engine, keyed: boolean) {
    const q = e.quota;
    if (!q || !this.deps.quotas) return undefined;
    const period: 'day' | 'month' = q.month ? 'month' : 'day';
    const limit = q.month ?? (keyed && q.dayWithKey ? q.dayWithKey : q.day);
    if (!limit) return undefined;
    const until = await this.deps.quotas.restUntil(e.id, period, limit);
    if (until === null) return undefined;
    const current = this.health.restOf(e.id);
    return current?.reason === 'quota' ? current : this.health.rest(e.id, 'quota', until - this.now());
  }

  /* ---- asking one engine ----------------------------------------------------------- */

  private async ask(
    e: Engine,
    a: {
      query: string;
      kind: WebSearchKind;
      max: number;
      key: string | undefined;
      deadlineAt: number;
      signal: AbortSignal;
    },
  ): Promise<Parsed> {
    const contact = e.asksContact ? this.deps.settings.now().contact : null;
    const interval = (contact && e.rate.withContactMs) || (a.key && e.rate.withKeyMs) || e.rate.minIntervalMs;
    const ua = this.userAgent(contact);
    const scrub = (s: string) => (a.key ? s.split(a.key).join('[key]') : s);
    let sent = 0;
    const send = async (req: {
      url: string;
      method?: 'GET' | 'POST';
      headers?: Record<string, string>;
      body?: string;
    }): Promise<EngineReply> => {
      const release = await this.rates.acquire(
        e.id,
        { minIntervalMs: interval, concurrency: e.rate.concurrency },
        a.deadlineAt,
        a.signal,
      );
      if (!release) throw new Throttled();
      try {
        sent += 1;
        const signal = AbortSignal.any([a.signal, AbortSignal.timeout(WEB_SEARCH_LIMITS.engineTimeoutMs)]);
        const { res } = await this.transportFor(ua).follow(
          req.url,
          {
            method: req.method ?? 'GET',
            ...(req.headers && { headers: req.headers }),
            ...(req.body !== undefined && { body: req.body }),
            signal,
          },
          { maxHops: 3 },
        );
        const { bytes } = await readBody(res, REPLY_BYTES);
        const text = decodeText(bytes, res.headers.get('content-type'), false);
        const retry = parseRetryAfter(res.headers.get('retry-after'), this.now());
        if (res.status === 429 || (res.status === 503 && retry !== undefined))
          throw new RateLimited(retry ?? REST_MS.rateDefault);
        if (
          BOT_PAGE.test(text) &&
          (res.status === 403 || /html/i.test(res.headers.get('content-type') ?? ''))
        )
          throw new BotCheckError(e.id);
        if (res.status === 401 || res.status === 403) throw e.onRefused?.(res.status) ?? new KeyRefused();
        if (res.status >= 500) throw new Unanswered(`it answered ${res.status}`);
        if (res.status >= 400) throw new Unanswered(scrub(`it answered ${res.status}`));
        return { status: res.status, headers: res.headers, text };
      } finally {
        release();
      }
    };
    // DDGS is asked of the Knowledge service, not over the web: it takes the same rate gate, and Core's proxy.
    const ddgs = this.deps.ddgs;
    const viaKnowledge = ddgs
      ? async (req: DdgsRequestInput): Promise<DdgsReply> => {
          const release = await this.rates.acquire(
            e.id,
            { minIntervalMs: interval, concurrency: e.rate.concurrency },
            a.deadlineAt,
            a.signal,
          );
          if (!release) throw new Throttled();
          try {
            sent += 1;
            return await ddgs({ ...req, proxy: this.deps.settings.now().proxy_url }, a.signal);
          } finally {
            release();
          }
        }
      : undefined;
    const parsed = await e.search(
      {
        query: a.query,
        kind: a.kind,
        max: a.max,
        key: a.key,
        contact,
        baseUrl: this.deps.settings.searxng().url ?? undefined,
        ddgs: viaKnowledge,
      },
      send,
    );
    if (sent && e.quota && this.deps.quotas)
      await this.deps.quotas.count(e.id, e.quota.month ? ['month'] : ['day']).catch(() => undefined);
    return parsed;
  }

  /** The transport with this request's User-Agent (the contact goes only to engines that ask for one). */
  private transportFor(ua: string): SearchTransport {
    if (ua === this.userAgent()) return this.transport;
    return new SearchTransport({
      userAgent: () => ua,
      proxy: () => this.deps.settings.now().proxy_url,
      ownOrigin: () => this.deps.settings.searxng().url,
      ...(this.deps.connect && { connect: this.deps.connect }),
      ...(this.deps.resolve && { resolve: this.deps.resolve }),
    });
  }

  /** One engine, with its cache, its health and its own timeout; a reply that comes late is still cached. */
  private async runEngine(
    e: Engine,
    key: string | undefined,
    q: { query: string; kind: WebSearchKind; max: number },
    deadlineAt: number,
    signal: AbortSignal,
  ): Promise<{ run: WebEngineRun; parsed: Parsed | null }> {
    const t0 = this.now();
    const ckey = `results:${e.id}:${q.kind}:${q.max}:${q.query.toLowerCase().replace(/\s+/g, ' ').trim()}`;
    const hit = this.cache.get<Parsed>(ckey);
    if (hit && !hit.stale)
      return {
        run: {
          engine: e.id,
          state: 'cached',
          ms: 0,
          count: hit.value.results.length,
          note: null,
          cost_usd: 0,
        },
        parsed: hit.value,
      };
    const work = this.ask(e, { ...q, key, deadlineAt, signal }).then(
      (parsed) => {
        this.health.ok(e.id);
        this.cache.set(ckey, { results: parsed.results, answers: parsed.answers ?? [] }, e.cacheTtlMs);
        if (parsed.backoffS) {
          this.rates.holdUntil(e.id, this.now() + parsed.backoffS * 1000);
          if (parsed.backoffS >= 60) this.health.rest(e.id, 'rate', parsed.backoffS * 1000);
        }
        return { ok: true as const, parsed };
      },
      (err: unknown) => ({ ok: false as const, err }),
    );
    // The engine's own 4 s, or the query's deadline when that comes first; a stop ends it at once.
    const left = Math.max(0, deadlineAt - this.now());
    const own = WEB_SEARCH_LIMITS.engineTimeoutMs < left;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let onAbort: (() => void) | undefined;
    const clock = new Promise<'late' | 'timeout' | 'stopped'>((resolve) => {
      timer = setTimeout(
        () => resolve(own ? 'timeout' : 'late'),
        own ? WEB_SEARCH_LIMITS.engineTimeoutMs : left,
      );
      onAbort = () => resolve('stopped');
      signal.addEventListener('abort', onAbort, { once: true });
    });
    const out = await Promise.race([work, clock]);
    clearTimeout(timer);
    if (onAbort) signal.removeEventListener('abort', onAbort);
    const ms = this.now() - t0;
    if (out === 'stopped') throw signal.reason ?? new Error('stopped');
    if (out === 'late')
      return {
        run: { engine: e.id, state: 'late', ms, count: 0, note: 'It did not answer in time.', cost_usd: 0 },
        parsed: null,
      };
    if (out === 'timeout') {
      this.health.miss(e.id, 'no answer in 4 seconds');
      return {
        run: {
          engine: e.id,
          state: 'failed',
          ms,
          count: 0,
          note: 'It did not answer in 4 seconds.',
          cost_usd: 0,
        },
        parsed: null,
      };
    }
    if (out.ok) {
      const cost = e.tier === 'paid' ? (e.costPerQueryUsd ?? 0) : 0;
      if (cost) this.deps.spent?.(e.id, cost);
      return {
        run: {
          engine: e.id,
          state: out.parsed.results.length ? 'answered' : 'empty',
          ms,
          count: out.parsed.results.length,
          note: out.parsed.notes?.length ? out.parsed.notes.join(' ') : null,
          cost_usd: cost,
        },
        parsed: out.parsed,
      };
    }
    if (signal.aborted) throw signal.reason ?? out.err;
    return {
      run: {
        engine: e.id,
        state: this.failed(e, out.err) === 'throttled' ? 'throttled' : 'failed',
        ms,
        count: 0,
        note: this.noteFor(e, out.err),
        cost_usd: 0,
      },
      parsed: null,
    };
  }

  /** Rest the engine as its failure deserves; 'throttled' when it was our own rate that held it back. */
  private failed(e: Engine, err: unknown): 'throttled' | 'failed' {
    if (err instanceof Throttled) return 'throttled';
    if (err instanceof EngineRested) this.health.rest(e.id, err.reason, err.ms, err.title);
    else if (err instanceof RateLimited) this.health.rest(e.id, 'rate', err.ms);
    else if (err instanceof BotCheckError) this.health.rest(e.id, 'captcha', REST_MS.captcha);
    else if (err instanceof KeyRefused) this.health.rest(e.id, 'key', REST_MS.key);
    else if (err instanceof ShapeError)
      this.health.rest(e.id, 'parse', REST_MS.parse, `${e.name}’s replies changed shape.`);
    else if (err instanceof Refused) this.health.miss(e.id, err.message);
    else this.health.miss(e.id, err instanceof Error ? err.message : 'no answer');
    return 'failed';
  }

  private noteFor(e: Engine, err: unknown): string {
    if (err instanceof Throttled) return 'Held back to keep to its rate.';
    if (err instanceof EngineRested) return `${err.title}. ${err.hint}`;
    if (err instanceof RateLimited) return 'It asked us to slow down.';
    if (err instanceof BotCheckError) return 'It showed a bot check, which is never solved. Resting a day.';
    if (err instanceof KeyRefused)
      return e.key === 'none' ? 'It refused the request.' : 'It refused the key.';
    if (err instanceof ShapeError) return `${e.name}’s replies changed shape.`;
    if ((err as { name?: string })?.name === 'TimeoutError') return 'It did not answer in 4 seconds.';
    if (err instanceof Unanswered || err instanceof Refused) return `It did not answer: ${err.message}.`;
    return 'It did not answer.';
  }

  /** A fan-out: every engine at once under one deadline, streaming the merged list as each answers. */
  private async fanOut(
    list: { e: Engine; key: string | undefined }[],
    q: { query: string; kind: WebSearchKind; max: number },
    deadlineMs: number,
    signal: AbortSignal,
    explore: boolean,
    onList?: (lists: EngineList[], runs: WebEngineRun[], answers: WebAnswer[]) => void,
  ): Promise<{ lists: EngineList[]; runs: WebEngineRun[]; answers: WebAnswer[] }> {
    const deadlineAt = this.now() + deadlineMs;
    const lists: EngineList[] = [];
    const runs: WebEngineRun[] = [];
    const answers: WebAnswer[] = [];
    await Promise.all(
      list.map(async ({ e, key }) => {
        const { run, parsed } = await this.runEngine(e, key, q, deadlineAt, signal);
        runs.push(run);
        // The rotation's turn: an engine that was really asked goes to the back of its lane.
        if (run.state !== 'cached' && run.state !== 'throttled' && run.state !== 'rested')
          this.rotation.asked(e.id);
        if (run.state === 'answered') this.rotation.answered(e.id, q.kind);
        if (parsed) {
          lists.push({
            engine: e.id,
            weight: e.weight,
            reliability: this.reliability.engineFactor(e.id, q.kind, explore),
            results: parsed.results.slice(0, q.max),
          });
          for (const a of parsed.answers ?? []) answers.push({ ...a, engine: e.id });
          onList?.(lists, runs, answers);
        }
      }),
    );
    return { lists, runs, answers };
  }

  /* ---- the query ------------------------------------------------------------------ */

  async query(input: WebSearchQueryInput, ctx: QueryCtx = {}): Promise<WebSearchReply> {
    const q = WebSearchQuery.parse(input);
    const t0 = this.now();
    const kind = q.kind === 'auto' ? kindOf(q.query) : q.kind;
    const finish = (r: WebSearchReply): WebSearchReply => ({ ...r, ms: Math.max(0, this.now() - t0) });

    // Privacy first: nothing is planned, counted or sent for a place that may not search.
    const where = { notebookId: q.notebook_id ?? null, threadId: q.thread_id ?? null };
    const privacy = await this.deps.privacy(where, ctx.leaveOk === true);
    if (!privacy.allowed) return finish(empty(q.query, kind, 'private', privacy.reason ?? PRIVATE_NOTE));

    await Promise.all([
      this.deps.settings.load(),
      this.health.load(),
      this.reliability.load(),
      this.rotation.load(),
    ]);
    const settings = this.deps.settings.now();

    // A general or news question follows the rotation (keyed engines first, free ones in turn, niche last).
    // Otherwise the free step: the defaults for the kind (or the engines asked for), plus free engines keyed for it.
    const lanes = !q.engines && (kind === 'general' || kind === 'news') ? await this.lanesFor(kind) : null;
    const wanted = (
      lanes ? [] : (q.engines ?? [...new Set([...DEFAULTS_BY_KIND[kind], ...this.keyedFree(kind)])])
    ).filter((id): id is EngineKey => id !== 'model');
    const free: { e: Engine; key: string | undefined }[] = lanes
      ? [...lanes.plan.quality, ...lanes.plan.free, ...lanes.plan.niche]
      : [];
    const skipped: WebEngineRun[] = lanes?.skipped ?? [];
    for (const id of wanted) {
      const e = this.engines[id];
      if (!e || (q.engines === undefined && e.tier !== 'free')) continue;
      const r = await this.readiness(e);
      if (r.ok) free.push({ e, key: r.key });
      else if (r.run) skipped.push(r.run);
    }

    // Shown before it leaves: a private notebook always, and everywhere when the person chose that.
    const show = privacy.private || settings.show_queries === 'always';
    if (show) {
      const engines = free.map((f) => f.e.id);
      const outgoing: WebOutgoing = { query: q.query, engines, token: this.token(q.query, engines) };
      const yes = q.confirm_token === outgoing.token || (await ctx.confirm?.(outgoing)) === true;
      if (!yes)
        return finish({
          ...empty(
            q.query,
            kind,
            'needs_confirm',
            'This search is shown before it leaves. Search the web to send it.',
          ),
          outgoing,
        });
    }

    const pro = await this.deps.pro?.deep?.(q);
    if (pro) return finish(pro);

    const signal = ctx.signal ?? new AbortController().signal;
    const explore = this.reliability.explores(ctx.critical === true);
    const qq = { query: q.query, kind, max: q.max_results };
    const deadline = Math.min(q.deadline_ms ?? WEB_SEARCH_LIMITS.deadlineMs, WEB_SEARCH_LIMITS.deadlineMs);
    const runs: WebEngineRun[] = [...skipped];
    const lists: EngineList[] = [];
    const answers: WebAnswer[] = [];
    const steps: WebRotationStep[] = [];
    const site = (s: string) => this.reliability.siteFactor(s, kind);
    const build = (state: WebSearchReply['state'], note: string | null): WebSearchReply => ({
      query: q.query,
      kind,
      state,
      results: fuse(lists, site).slice(0, q.max_results),
      answers: dedupeAnswers(answers),
      engines: [...runs],
      note,
      steps: [...steps],
      cost_usd: round(steps.reduce((n, s) => n + s.cost_usd, 0)),
      pages: [],
      outgoing: null,
      ms: Math.max(0, this.now() - t0),
    });

    const stream = ctx.onResults
      ? (l: EngineList[], r: WebEngineRun[], a: WebAnswer[]) =>
          ctx.onResults?.({
            ...build('partial', null),
            results: fuse(l, site).slice(0, q.max_results),
            engines: [...skipped, ...r],
            answers: dedupeAnswers(a),
          })
      : undefined;

    const enough = () => fuse(lists, site).length >= ENOUGH;
    const take = (r: { lists: EngineList[]; runs: WebEngineRun[]; answers: WebAnswer[] }) => {
      lists.push(...r.lists);
      runs.push(...r.runs);
      answers.push(...r.answers);
    };
    // One lane, an engine at a time and the next only when what came back was too little (rotation.ts).
    const walk = async (cs: readonly Candidate[], turns: number, step: 'quality' | 'free', label: string) => {
      const before = count(lists);
      let cost = 0;
      let n = 0;
      for (const c of cs) {
        const left = deadline - (this.now() - t0);
        if (n >= turns || enough() || (n > 0 && left < MIN_LEFT_MS)) break;
        const r = await this.fanOut([c], qq, Math.max(left, MIN_LEFT_MS), signal, explore);
        take(r);
        ctx.onResults?.(build('partial', null));
        cost += r.runs.reduce((sum, x) => sum + x.cost_usd, 0);
        n += 1;
      }
      if (n) steps.push({ step, label, cost_usd: round(cost), count: count(lists) - before });
    };
    if (lanes) {
      if (q.fallback)
        await walk(lanes.plan.quality, QUALITY_TURNS, 'quality', 'Engines on your keys, in turn');
      await walk(lanes.plan.free, FREE_TURNS, 'free', 'Free web search, in turn');
      if (!enough() && lanes.plan.niche.length) {
        const r = await this.fanOut(
          lanes.plan.niche,
          qq,
          Math.max(deadline - (this.now() - t0), MIN_LEFT_MS),
          signal,
          explore,
        );
        take(r);
        const f = steps.find((s) => s.step === 'free');
        if (f) f.count += count(r.lists);
        else
          steps.push({ step: 'free', label: 'Free reference sources', cost_usd: 0, count: count(r.lists) });
      }
    } else {
      take(await this.fanOut(free, qq, deadline, signal, explore, stream));
      steps.push({ step: 'free', label: 'Free sources', cost_usd: 0, count: count(lists) });
    }

    // The rest of the rotation, only when the free step found too little (WB2 §6).
    if (q.fallback && !q.engines && !enough()) {
      if (settings.model_search && this.deps.modelSearch) {
        const t = this.now();
        const m = await this.deps.modelSearch(q.query, signal).catch((err) => {
          if (signal.aborted) throw err;
          return null;
        });
        if (m) {
          lists.push({
            engine: 'model',
            weight: 0.9,
            reliability: this.reliability.engineFactor('model', kind, explore),
            results: m.results.slice(0, q.max_results),
          });
          runs.push({
            engine: 'model',
            state: m.results.length ? 'answered' : 'empty',
            ms: this.now() - t,
            count: m.results.length,
            note: m.label,
            cost_usd: round(m.costUsd),
          });
          steps.push({ step: 'model', label: m.label, cost_usd: round(m.costUsd), count: m.results.length });
        }
      }
      // A general or news question has already asked the keyed engines, free allowances first (the quality lane).
      if (!lanes && !enough()) {
        const tier = await this.keyedReady(kind, 'free_tier');
        if (tier.length) {
          const r = await this.fanOut(tier, qq, deadline, signal, explore);
          lists.push(...r.lists);
          runs.push(...r.runs);
          answers.push(...r.answers);
          steps.push({
            step: 'free_tier',
            label: 'Free allowances on your keys',
            cost_usd: 0,
            count: count(r.lists),
          });
        }
      }
      if (!lanes && !enough() && settings.paid) {
        let paid = (await this.keyedReady(kind, 'paid')).sort(
          (a, b) =>
            (a.e.costPerQueryUsd ?? Number.POSITIVE_INFINITY) -
            (b.e.costPerQueryUsd ?? Number.POSITIVE_INFINITY),
        );
        // TODO(phase-6): Pro seam.
        const routed = this.deps.pro?.route?.(
          kind,
          paid.map((p) => p.e),
        );
        if (routed) paid = routed.flatMap((e) => paid.filter((p) => p.e === e));
        const cheapest = paid.slice(0, 1);
        if (cheapest.length) {
          const r = await this.fanOut(cheapest, qq, deadline, signal, explore);
          lists.push(...r.lists);
          runs.push(...r.runs);
          answers.push(...r.answers);
          const cost = r.runs.reduce((n, x) => n + x.cost_usd, 0);
          steps.push({
            step: 'paid',
            label: `${cheapest[0]?.e.name ?? 'A paid engine'} on your key`,
            cost_usd: round(cost),
            count: count(r.lists),
          });
        }
      }
    }

    const asked = runs.filter((r) => r.state !== 'rested');
    const answered = asked.filter(
      (r) => r.state === 'answered' || r.state === 'empty' || r.state === 'cached',
    );
    const results = fuse(lists, site);
    let state: WebSearchReply['state'];
    let note: string | null = null;
    if (!asked.length) {
      state = runs.length ? 'none' : 'off';
      note = runs.length
        ? 'Every web source for this is resting. Try again later, or ask without the web.'
        : 'No web source is ready for this. Turn one on, or add your SearXNG or a key, in Settings › Privacy and permissions › Search the web.';
    } else if (!answered.length) {
      state = 'none';
      note = `No web sources answered in ${Math.round(deadline / 1000)} seconds. Try again, or ask without the web.`;
    } else if (!results.length) {
      state = 'empty';
      note = 'No web source had anything on this.';
    } else if (answered.length < asked.length) {
      state = 'partial';
      note = `${answered.length} of ${asked.length} sources answered.`;
    } else state = 'ok';

    const reply = build(state, note);
    if (q.read > 0 && reply.results.length) {
      ctx.onResults?.(reply);
      reply.pages = await this.readTop(reply.results.slice(0, q.read), signal, ctx.onPage);
    }
    return finish(reply);
  }

  private keyedFree(kind: WebSearchKind): EngineKey[] {
    return (Object.values(this.engines) as Engine[])
      .filter((e) => e.tier === 'free' && e.key === 'required' && e.kinds.includes(kind))
      .map((e) => e.id as EngineKey);
  }

  /** The engines a general or news question may ask now, in the rotation's lanes, and the rows of those resting. */
  private async lanesFor(kind: WebSearchKind): Promise<{ plan: Lanes; skipped: WebEngineRun[] }> {
    const paid = this.deps.settings.now().paid;
    const members = new Set<WebEngineId>([...DEFAULTS_BY_KIND[kind], ...this.keyedFree(kind)]);
    const ready: Candidate[] = [];
    const skipped: WebEngineRun[] = [];
    for (const e of Object.values(this.engines) as Engine[]) {
      const keyed = e.key === 'required' && (e.tier === 'free_tier' || e.tier === 'paid');
      if (keyed ? !e.kinds.includes(kind) || (e.tier === 'paid' && !paid) : !members.has(e.id)) continue;
      const r = await this.readiness(e);
      if (!r.ok) {
        if (r.run) skipped.push(r.run);
      } else ready.push({ e, key: r.key, used: await this.usedFraction(e, !!r.key) });
    }
    return { plan: plan(kind, ready, this.rotation), skipped };
  }

  /** How much of its free allowance an engine has used (0 to 1), so a leaned-on engine goes after the others. */
  private async usedFraction(e: Engine, keyed: boolean): Promise<number> {
    const q = e.quota;
    const limit = q ? (q.month ?? (keyed && q.dayWithKey ? q.dayWithKey : q.day)) : undefined;
    if (!q || !limit || !this.deps.quotas) return 0;
    return Math.min(1, (await this.deps.quotas.used(e.id, q.month ? 'month' : 'day')) / limit);
  }

  /** Settings: the order the next general question asks, and which engine answered last. */
  async rotationView(): Promise<WebRotationView> {
    await Promise.all([this.deps.settings.load(), this.rotation.load()]);
    const [infos, { plan: lanes }] = await Promise.all([this.engineList(), this.lanesFor('general')]);
    const settings = this.deps.settings.now();
    return rotationView({
      infos,
      lanes,
      rot: this.rotation,
      settings,
      searxngUrl: this.deps.settings.searxng().url,
    });
  }

  private async keyedReady(
    kind: WebSearchKind,
    tier: 'free_tier' | 'paid',
  ): Promise<{ e: Engine; key: string | undefined }[]> {
    const out: { e: Engine; key: string | undefined }[] = [];
    for (const e of Object.values(this.engines) as Engine[]) {
      if (e.tier !== tier || !e.kinds.includes(kind)) continue;
      const r = await this.readiness(e);
      if (r.ok && r.key) out.push({ e, key: r.key });
    }
    return out;
  }

  private async readTop(
    results: WebResult[],
    signal: AbortSignal,
    onPage?: (p: WebPage) => void,
  ): Promise<WebPage[]> {
    return Promise.all(
      results.map(async (r) => {
        const page = await this.reader.read(r.url, { opened: false, signal });
        onPage?.(page);
        return page;
      }),
    );
  }

  /* ---- one page, outcomes, the engine list ----------------------------------------- */

  /** Read one page. A private notebook that may not search may not read either. */
  async read(
    input: { url: string; notebook_id?: string | null; thread_id?: string | null; opened?: boolean },
    signal?: AbortSignal,
  ): Promise<WebPage> {
    const privacy = await this.deps.privacy({
      notebookId: input.notebook_id ?? null,
      threadId: input.thread_id ?? null,
    });
    if (!privacy.allowed)
      return {
        url: input.url,
        final_url: input.url,
        state: 'private',
        title: null,
        text: '',
        published: null,
        author: null,
        site: '',
        from: { title: 'none', published: 'none', author: 'none' },
        note:
          privacy.reason ?? 'This notebook keeps everything on this computer, so the page was not fetched.',
        truncated: false,
        cached: false,
      };
    await this.deps.settings.load();
    return this.reader.read(input.url, { opened: input.opened === true, ...(signal && { signal }) });
  }

  outcome(o: WebOutcome): Promise<void> {
    return this.reliability.record(o);
  }

  async engineList(): Promise<WebEngineInfo[]> {
    await Promise.all([this.deps.settings.load(), this.health.load(), this.reliability.load()]);
    const out: WebEngineInfo[] = [];
    for (const e of Object.values(this.engines) as Engine[]) {
      const key = await this.keyFor(e);
      const r = await this.readiness(e);
      const rest = this.health.restOf(e.id);
      const q = e.quota;
      const period: 'day' | 'month' | null = q ? (q.month ? 'month' : 'day') : null;
      const limit = q ? (q.month ?? (key && q.dayWithKey ? q.dayWithKey : q.day) ?? 0) : 0;
      const scores = e.kinds
        .map((k) => this.reliability.engineScore(e.id, k))
        .filter((s): s is number => s !== null);
      out.push({
        id: e.id,
        name: e.name,
        kinds: [...e.kinds],
        tier: e.tier,
        key: e.key,
        credential: ENGINE_CREDENTIAL[e.id] ?? null,
        key_set: !!key,
        enabled:
          !this.deps.settings.now().off.includes(e.id) &&
          (e.id !== 'ddgs' || this.deps.settings.now().free_web),
        state: r.ok ? 'ready' : r.state,
        rested_until: rest ? new Date(rest.until).toISOString() : null,
        rest_reason: rest?.reason ?? null,
        note: this.health.noteOf(e.id),
        terms: e.terms,
        terms_url: e.termsUrl,
        rate: rateWords(e, !!key),
        quota:
          period && limit && this.deps.quotas
            ? { period, used: await this.deps.quotas.used(e.id, period), limit }
            : null,
        cost_per_query_usd: e.tier === 'paid' || e.tier === 'free_tier' ? (e.costPerQueryUsd ?? null) : null,
        reliability: scores.length ? Math.max(...scores) : null,
      });
    }
    return out;
  }
}
