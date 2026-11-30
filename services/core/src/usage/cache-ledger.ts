/**
 * ------------------------------------------------------------------
 *  Title    |  Cache ledger: one row per model call, and why it missed
 *  Ref      |  ROADMAP.md CA7 · docs/prompt-caching.md (The cache ledger) · migration 0059
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Say what a provider's cache saved on every call, and,
 *           |  when a call read less than it could, why, from the
 *           |  evidence rather than a guess.
 *  How      |  The gateway hands over each finished call (gateway.ts):
 *           |  its usage, the chain position, when it started, whether
 *           |  another call on its line was still running, and the
 *           |  fingerprint of what it sent (`fingerprintOf`: hashes of
 *           |  the tools, the system prompt's rules and snapshot, and
 *           |  each message as converted for that model). `classify`
 *           |  compares it with the previous row on the same line
 *           |  (thread, branch, shard and purpose; a call outside a
 *           |  thread is on its task's line: purpose, notebook, rules)
 *           |  in a fixed order and names the first cause the evidence
 *           |  shows, else `unexplained`.
 *           |  Calls on one line are recorded one after another, so
 *           |  each is compared with the one before it.
 *  Note     |  Prices come from the one price lookup (gateway/usage.ts
 *           |  priceOf), never a copy: the cost is what the provider
 *           |  billed when it says, else the list price; the cold cost
 *           |  is the same lookup with nothing read or written from
 *           |  cache. Rows are kept 90 days and pruned by the cleanup
 *           |  job (automations/jobs.ts), never a timer of its own.
 * ------------------------------------------------------------------
 */

import { createHash } from 'node:crypto';
import type {
  CacheMissReason,
  CacheOutcome,
  CacheReport,
  CacheSaved,
  CacheTotals,
  CallPriceSource,
  ModelConfig,
  PrefixBreakDetail,
  UsageRange,
} from '@nvx/contracts';
import type { Sql } from 'postgres';
import { anthropicMinTokens, warmWindow } from '../gateway/cache';
import { toSdkMessages } from '../gateway/convert';
import { profileFor } from '../gateway/profiles';
import { replayFor } from '../gateway/replay';
import type { ModelRequest } from '../gateway/types';
import { type CallUsage, priceOf } from '../gateway/usage';

/** How long ledger rows are kept. */
export const CACHE_LEDGER_DAYS = 90;

/** A call "hit" when it read at least this share of what the line's last call had sent. */
export const HIT_SHARE = 0.5;

/* ---- What a call sent ---------------------------------------------------- */

/** Hashes of the request's layers, top to bottom. 16 hex characters each: enough to tell bytes apart on one line. */
export interface Fingerprint {
  tools: string;
  rules: string;
  /** The frozen snapshot, when the system prompt goes as two blocks; else null. */
  snapshot: string | null;
  msgs: string[];
}

const h = (s: string) => createHash('sha256').update(s).digest('hex').slice(0, 16);

/**
 * The fingerprint of a request as this model is sent it. Messages are converted with the model's own
 * rules (tools, reasoning replay) so a change only the provider would see still counts, and a field
 * the provider never sees (a step's duration) does not.
 */
export function fingerprintOf(model: ModelConfig, req: ModelRequest): Fingerprint {
  const tools = model.capabilities.includes('tools');
  const sdk = toSdkMessages(req.messages, {
    tools,
    reasoning: replayFor(model, {
      tools: !!(req.tools?.length && tools),
      epochId: req.cache?.epochId,
    }),
  });
  const [rules, snapshot] = req.systemBlocks ?? [req.system ?? '', null];
  return {
    tools: h(JSON.stringify(tools ? (req.tools ?? []) : [])),
    rules: h(rules),
    snapshot: snapshot === null ? null : h(snapshot),
    msgs: sdk.map((m) => h(JSON.stringify(m))),
  };
}

/** The line a call belongs to: thread, branch and shard (not the epoch: a new epoch is compared with the last). */
export function lineOf(req: ModelRequest, purpose: string): string {
  const s = req.cache;
  if (s) return `t:${h([s.threadId, s.branch, s.shard ?? '', purpose].join('\n'))}`;
  // A call outside a thread (a title, a fact-check step) is compared only with earlier calls of the same
  // task: its purpose, notebook and rules. Two different tasks are two prefixes, not one that changed.
  const rules = req.systemBlocks?.[0] ?? req.system ?? '';
  return `p:${purpose}:${req.meta?.notebookId ?? ''}:${h(rules)}`;
}

/* ---- The evidence and the verdict ---------------------------------------- */

/** A finished call, as the gateway hands it over. */
export interface CacheCall {
  line: string;
  startedAt: number;
  finishedAt: number;
  threadId: string | null;
  notebookId: string | null;
  epochId: string | null;
  purpose: string;
  runId: string | null;
  traceId: string | null;
  model: ModelConfig;
  servedProvider: string | null;
  chainIndex: number;
  usage: CallUsage;
  /** What the provider billed, when it says (OpenRouter). */
  billedUsd?: number;
  /** The call left its cache pin on purpose (OpenRouter's pinned upstream was down). */
  cacheReset?: boolean;
  /** Another call on this line had started and not finished when this one started. */
  overlapped: boolean;
  fingerprint: Fingerprint;
  saved?: CacheSaved;
  /** CA6a: the start of this request was not the bytes the line's last request sent (cache/prefix/guard.ts). */
  prefixBreak?: PrefixBreakDetail;
}

/** The previous row on the line, as much as the verdict needs. */
export interface PrevCall {
  id: number;
  finishedAt: number;
  modelId: string;
  servedProvider: string | null;
  epochId: string | null;
  inputTokens: number;
  fingerprint: Fingerprint | null;
}

export interface Verdict {
  outcome: CacheOutcome;
  reason: CacheMissReason | null;
  /** What the reason was read from (shown in the trace, and to CA6 later). */
  evidence: Record<string, unknown>;
}

/** The shortest prompt the provider caches, from its published figures; null when it publishes none. */
export function minimumFor(model: ModelConfig): number | null {
  if (model.provider === 'anthropic') return anthropicMinTokens(model.provider_model);
  return profileFor(model.provider).cache.minTokens;
}

/** Is `prefix` the start of `of`? */
const startsWith = (of: readonly string[], prefix: readonly string[]) =>
  prefix.length <= of.length && prefix.every((x, i) => of[i] === x);

/**
 * How the history differs from the last call's: appended (the last call's messages are this one's
 * start), moved (the last call's messages from some point on are this one's start: older turns were
 * dropped or summarised, at least one message still shared), or rewritten.
 */
export function historyChange(
  prev: readonly string[],
  now: readonly string[],
): 'same' | 'moved' | 'rewritten' {
  if (startsWith(now, prev)) return 'same';
  for (let j = 1; j < prev.length; j++) if (startsWith(now, prev.slice(j))) return 'moved';
  return 'rewritten';
}

/** The first layer, from the top, that is not what the last call sent; null when the start is the same. */
export function layerChanged(prev: Fingerprint, now: Fingerprint): CacheMissReason | null {
  if (prev.tools !== now.tools) return 'tools_changed';
  if (prev.rules !== now.rules) return 'system_changed';
  if (prev.snapshot !== now.snapshot) return 'snapshot_changed';
  const hist = historyChange(prev.msgs, now.msgs);
  if (hist === 'moved') return 'window_moved';
  if (hist === 'rewritten') return 'history_rewritten';
  return null;
}

/**
 * The verdict on one call. Outcome from the figures; for a partial or a miss, the first cause in
 * CACHE_MISS_REASONS order that the evidence shows. Nothing is guessed: no cause, `unexplained`.
 */
export function classify(call: CacheCall, prev: PrevCall | null): Verdict {
  const u = call.usage;
  if (!u.cacheReported) return { outcome: 'not_reported', reason: null, evidence: {} };
  const hit = Math.max(0, u.cachedTokens ?? 0);
  const evidence: Record<string, unknown> = {};
  if (prev) {
    evidence.prev = prev.id;
    if (prev.epochId !== call.epochId) evidence.prev_epoch = prev.epochId;
  }
  // What the cache could have served: everything the line's last call sent (it is this call's start).
  const expected = prev ? prev.inputTokens : 0;
  if (hit > 0 && (!prev || hit >= expected * HIT_SHARE)) return { outcome: 'hit', reason: null, evidence };
  const outcome: CacheOutcome = hit > 0 ? 'partial' : 'miss';
  const verdict = (reason: CacheMissReason, more: Record<string, unknown> = {}): Verdict => ({
    outcome,
    reason,
    evidence: { ...evidence, ...more },
  });

  if (!prev) return verdict('cold');
  const min = minimumFor(call.model);
  if (min !== null && u.inputTokens < min) return verdict('below_minimum', { min_tokens: min });
  const idle = call.startedAt - prev.finishedAt;
  const ttl = warmWindow(call.model.provider);
  if (idle > ttl.ms) return verdict('expired', { idle_ms: idle, ttl_ms: ttl.ms, ttl_assumed: ttl.assumed });
  if (prev.modelId !== call.model.id)
    return verdict(call.chainIndex > 0 ? 'fallback' : 'model_switched', { prev_model: prev.modelId });
  // Both upstreams known and different: a call whose upstream was not reported is not evidence of a change.
  const moved =
    prev.servedProvider !== null &&
    call.servedProvider !== null &&
    call.servedProvider !== prev.servedProvider;
  if (call.cacheReset || moved)
    return verdict('upstream_changed', { prev_upstream: prev.servedProvider, upstream: call.servedProvider });
  if (prev.fingerprint) {
    const layer = layerChanged(prev.fingerprint, call.fingerprint);
    if (layer) return verdict(layer);
  }
  if (call.overlapped || prev.finishedAt > call.startedAt) return verdict('concurrent');
  return verdict(
    'unexplained',
    prev.fingerprint ? { idle_ms: idle } : { idle_ms: idle, no_fingerprint: true },
  );
}

/* ---- Price ------------------------------------------------------------------ */

export interface CallPrice {
  costUsd: number;
  coldUsd: number;
  source: CallPriceSource;
}

/** What the call cost, and what it would have cost with no cache, from the one price lookup at the call's time. */
export function priceCall(model: ModelConfig, u: CallUsage, at: number, billedUsd?: number): CallPrice {
  const list = priceOf(model, u, at);
  return {
    costUsd: billedUsd ?? list,
    coldUsd: priceOf(model, { inputTokens: u.inputTokens, outputTokens: u.outputTokens }, at),
    source: billedUsd !== undefined ? 'provider' : 'list',
  };
}

/* ---- Rows and where they live ---------------------------------------------- */

export interface CacheEntry {
  at: Date;
  startedAt: Date;
  line: string;
  threadId: string | null;
  notebookId: string | null;
  epochId: string | null;
  purpose: string;
  runId: string | null;
  traceId: string | null;
  modelId: string;
  provider: string;
  servedProvider: string | null;
  chainIndex: number;
  inputTokens: number;
  outputTokens: number;
  hitTokens: number | null;
  writeTokens: number | null;
  write1hTokens: number | null;
  missTokens: number | null;
  outcome: CacheOutcome;
  reason: CacheMissReason | null;
  evidence: Record<string, unknown>;
  costUsd: number;
  coldUsd: number;
  priceSource: CallPriceSource;
  priceVersion: string | null;
  fingerprint: Fingerprint | null;
  saved: CacheSaved | null;
}

/** One group of rows, summed (by notebook, model, outcome and reason). */
export interface CacheGroup {
  notebookId: string | null;
  title: string | null;
  modelId: string;
  outcome: CacheOutcome;
  reason: CacheMissReason | null;
  calls: number;
  inputTokens: number;
  hitTokens: number;
  writeTokens: number;
  costUsd: number;
  coldUsd: number;
  /** TX1: tokens the Saver kept out of these calls (folding and read-once). */
  savedTokens?: number;
  /** CA6a: calls whose start moved with nothing to explain it (a prefix break that was not expected). */
  prefixBreaks?: number;
}

/** CA6a: does this row's evidence hold a prefix break that nothing explained? */
export const unexplainedBreak = (evidence: Record<string, unknown> | null | undefined): boolean => {
  const b = evidence?.prefix_break as { expected?: unknown } | undefined;
  return !!b && b.expected === false;
};

export interface CacheLedgerStore {
  /** The newest row on a line. */
  last(line: string): Promise<(CacheEntry & { id: number }) | null>;
  insert(e: CacheEntry): Promise<number>;
  /** Remove rows older than `before`; how many went. */
  prune(before: Date): Promise<number>;
  groups(from: Date, to: Date): Promise<CacheGroup[]>;
}

const asPrev = (e: CacheEntry & { id: number }): PrevCall => ({
  id: e.id,
  finishedAt: e.at.getTime(),
  modelId: e.modelId,
  servedProvider: e.servedProvider,
  epochId: e.epochId,
  inputTokens: e.inputTokens,
  fingerprint: e.fingerprint,
});

/** Takes finished calls from the gateway, works out each verdict and keeps the row. */
export class CacheLedger {
  /** Calls on one line are recorded in turn, so each is compared with the one before. */
  private readonly chains = new Map<string, Promise<unknown>>();
  /** The newest row per line, so most calls need no read. Bounded. */
  private readonly lastByLine = new Map<string, CacheEntry & { id: number }>();

  constructor(readonly store: CacheLedgerStore) {}

  /** Every row handed over so far is written (tests, and a clean shutdown). */
  async settled(): Promise<void> {
    while (this.chains.size) await Promise.allSettled([...this.chains.values()]);
  }

  record(call: CacheCall): Promise<CacheEntry> {
    const before = this.chains.get(call.line) ?? Promise.resolve();
    const run = before.catch(() => undefined).then(() => this.recordNow(call));
    this.chains.set(call.line, run);
    void run
      .finally(() => {
        if (this.chains.get(call.line) === run) this.chains.delete(call.line);
      })
      .catch(() => undefined);
    return run;
  }

  private async recordNow(call: CacheCall): Promise<CacheEntry> {
    const prevRow = this.lastByLine.get(call.line) ?? (await this.store.last(call.line));
    const verdict = classify(call, prevRow ? asPrev(prevRow) : null);
    const u = call.usage;
    const reported = u.cacheReported === true;
    const hit = reported ? Math.max(0, u.cachedTokens ?? 0) : null;
    const write = reported ? Math.max(0, u.cacheWriteTokens ?? 0) : null;
    const price = priceCall(call.model, u, call.startedAt, call.billedUsd);
    const entry: CacheEntry = {
      at: new Date(call.finishedAt),
      startedAt: new Date(call.startedAt),
      line: call.line,
      threadId: call.threadId,
      notebookId: call.notebookId,
      epochId: call.epochId,
      purpose: call.purpose,
      runId: call.runId,
      traceId: call.traceId,
      modelId: call.model.id,
      provider: call.model.provider,
      servedProvider: call.servedProvider,
      chainIndex: call.chainIndex,
      inputTokens: u.inputTokens,
      outputTokens: u.outputTokens,
      hitTokens: hit,
      writeTokens: write,
      // CA13: one-hour writes are kept apart once CA11 asks for them; none are asked for now.
      write1hTokens: reported ? 0 : null,
      missTokens: hit === null || write === null ? null : Math.max(0, u.inputTokens - hit - write),
      outcome: verdict.outcome,
      reason: verdict.reason,
      // CA6a: a break found before the send stays on this call's row, whatever the provider's figures said.
      evidence: call.prefixBreak ? { ...verdict.evidence, prefix_break: call.prefixBreak } : verdict.evidence,
      costUsd: price.costUsd,
      coldUsd: price.coldUsd,
      priceSource: price.source,
      // TODO(phase-0.2.0): CA13 records the price list's version once the catalogue carries one (SB10, PV5).
      priceVersion: null,
      fingerprint: call.fingerprint,
      saved: call.saved ?? null,
    };
    const id = await this.store.insert(entry);
    this.lastByLine.delete(call.line);
    this.lastByLine.set(call.line, { ...entry, id });
    if (this.lastByLine.size > 1000) {
      const oldest = this.lastByLine.keys().next().value;
      if (oldest !== undefined) this.lastByLine.delete(oldest);
    }
    return entry;
  }

  /** The cleanup job's part: rows older than 90 days go. */
  async prune(now: number = Date.now()): Promise<number> {
    const n = await this.store.prune(new Date(now - CACHE_LEDGER_DAYS * 86_400_000));
    if (n > 0) this.lastByLine.clear();
    return n;
  }
}

/* ---- Postgres and memory ---------------------------------------------------- */

export class PgCacheLedgerStore implements CacheLedgerStore {
  constructor(
    private readonly sql: Sql,
    private readonly workspaceId: string,
  ) {}

  async last(line: string) {
    const [r] = await this.sql<Record<string, unknown>[]>`
      select id, at, started_at, model_id, provider, served_provider, epoch_id, input_tokens, fingerprint
        from core.cache_ledger
       where workspace_id = ${this.workspaceId} and line = ${line}
       order by at desc, id desc limit 1`;
    if (!r) return null;
    return {
      id: Number(r.id),
      at: new Date(r.at as string),
      startedAt: new Date(r.started_at as string),
      line,
      modelId: r.model_id as string,
      provider: r.provider as string,
      servedProvider: (r.served_provider as string | null) ?? null,
      epochId: (r.epoch_id as string | null) ?? null,
      inputTokens: Number(r.input_tokens),
      fingerprint: (r.fingerprint as Fingerprint | null) ?? null,
    } as CacheEntry & { id: number };
  }

  async insert(e: CacheEntry): Promise<number> {
    const [r] = await this.sql<{ id: string }[]>`
      insert into core.cache_ledger
        (workspace_id, at, started_at, line, thread_id, notebook_id, epoch_id, purpose, run_id, trace_id,
         model_id, provider, served_provider, chain_index, input_tokens, output_tokens, hit_tokens,
         write_tokens, write_1h_tokens, miss_tokens, outcome, reason, evidence, cost_usd, cost_if_cold_usd,
         price_source, price_version, fingerprint, saved)
      values
        (${this.workspaceId}, ${e.at}, ${e.startedAt}, ${e.line}, ${e.threadId}, ${e.notebookId}, ${e.epochId},
         ${e.purpose}, ${e.runId}, ${e.traceId}, ${e.modelId}, ${e.provider}, ${e.servedProvider}, ${e.chainIndex},
         ${e.inputTokens}, ${e.outputTokens}, ${e.hitTokens}, ${e.writeTokens}, ${e.write1hTokens}, ${e.missTokens},
         ${e.outcome}, ${e.reason}, ${this.sql.json(e.evidence as never)}, ${e.costUsd}, ${e.coldUsd},
         ${e.priceSource}, ${e.priceVersion}, ${e.fingerprint ? this.sql.json(e.fingerprint as never) : null},
         ${e.saved ? this.sql.json(e.saved as never) : null})
      returning id`;
    return Number(r?.id);
  }

  async prune(before: Date): Promise<number> {
    const res = await this
      .sql`delete from core.cache_ledger where workspace_id = ${this.workspaceId} and at < ${before}`;
    return res.count;
  }

  async groups(from: Date, to: Date): Promise<CacheGroup[]> {
    const rows = await this.sql<Record<string, unknown>[]>`
      select l.notebook_id, n.title, l.model_id, l.outcome, l.reason, count(*)::bigint as calls,
             coalesce(sum(l.input_tokens), 0) as input_tokens,
             coalesce(sum(l.hit_tokens), 0) as hit_tokens,
             coalesce(sum(l.write_tokens), 0) as write_tokens,
             coalesce(sum(l.cost_usd), 0) as cost_usd,
             coalesce(sum(l.cost_if_cold_usd), 0) as cold_usd,
             coalesce(sum(coalesce((l.saved->>'input_folding')::bigint, 0) + coalesce((l.saved->>'read_once')::bigint, 0) + coalesce((l.saved->>'memory_index')::bigint, 0) + coalesce((l.saved->>'output_style')::bigint, 0)), 0) as saved_tokens,
             count(*) filter (where l.evidence->'prefix_break'->>'expected' = 'false')::bigint as prefix_breaks
        from core.cache_ledger l
        left join core.notebooks n on n.id = l.notebook_id
       where l.workspace_id = ${this.workspaceId} and l.at >= ${from} and l.at < ${to}
       group by l.notebook_id, n.title, l.model_id, l.outcome, l.reason`;
    return rows.map((r) => ({
      notebookId: (r.notebook_id as string | null) ?? null,
      title: (r.title as string | null) ?? null,
      modelId: r.model_id as string,
      outcome: r.outcome as CacheOutcome,
      reason: (r.reason as CacheMissReason | null) ?? null,
      calls: Number(r.calls),
      inputTokens: Number(r.input_tokens),
      hitTokens: Number(r.hit_tokens),
      writeTokens: Number(r.write_tokens),
      costUsd: Number(r.cost_usd),
      coldUsd: Number(r.cold_usd),
      savedTokens: Number(r.saved_tokens ?? 0),
      prefixBreaks: Number(r.prefix_breaks ?? 0),
    }));
  }
}

/** In memory: tests, the gallery's figures and the offline harness. */
export class MemoryCacheLedgerStore implements CacheLedgerStore {
  readonly rows: (CacheEntry & { id: number })[] = [];
  private next = 1;

  constructor(private readonly titles: Record<string, string> = {}) {}

  async last(line: string) {
    let best: (CacheEntry & { id: number }) | null = null;
    for (const r of this.rows)
      if (r.line === line && (!best || r.at > best.at || (+r.at === +best.at && r.id > best.id))) best = r;
    return best;
  }

  async insert(e: CacheEntry): Promise<number> {
    const id = this.next++;
    this.rows.push({ ...e, id });
    return id;
  }

  async prune(before: Date): Promise<number> {
    const keep = this.rows.filter((r) => r.at >= before);
    const gone = this.rows.length - keep.length;
    this.rows.splice(0, this.rows.length, ...keep);
    return gone;
  }

  async groups(from: Date, to: Date): Promise<CacheGroup[]> {
    const out = new Map<string, CacheGroup>();
    for (const r of this.rows) {
      if (r.at < from || r.at >= to) continue;
      const key = [r.notebookId, r.modelId, r.outcome, r.reason].join('\n');
      const g =
        out.get(key) ??
        ({
          notebookId: r.notebookId,
          title: r.notebookId ? (this.titles[r.notebookId] ?? null) : null,
          modelId: r.modelId,
          outcome: r.outcome,
          reason: r.reason,
          calls: 0,
          inputTokens: 0,
          hitTokens: 0,
          writeTokens: 0,
          costUsd: 0,
          coldUsd: 0,
          savedTokens: 0,
          prefixBreaks: 0,
        } satisfies CacheGroup);
      g.calls += 1;
      if (unexplainedBreak(r.evidence)) g.prefixBreaks = (g.prefixBreaks ?? 0) + 1;
      g.inputTokens += r.inputTokens;
      g.hitTokens += r.hitTokens ?? 0;
      g.writeTokens += r.writeTokens ?? 0;
      g.costUsd += r.costUsd;
      g.coldUsd += r.coldUsd;
      g.savedTokens =
        (g.savedTokens ?? 0) +
        (r.saved?.input_folding ?? 0) +
        (r.saved?.read_once ?? 0) +
        (r.saved?.memory_index ?? 0) +
        (r.saved?.output_style ?? 0);
      out.set(key, g);
    }
    return [...out.values()];
  }
}

/* ---- The report --------------------------------------------------------------- */

const zero = (): CacheTotals => ({
  calls: 0,
  reported_calls: 0,
  input_tokens: 0,
  reported_input_tokens: 0,
  hit_tokens: 0,
  write_tokens: 0,
  hit_rate: null,
  cost_usd: 0,
  cost_if_cold_usd: 0,
  saved_usd: 0,
  misses: 0,
});

function add(t: CacheTotals, g: CacheGroup): void {
  t.calls += g.calls;
  t.input_tokens += g.inputTokens;
  if (g.outcome !== 'not_reported') {
    t.reported_calls += g.calls;
    t.reported_input_tokens += g.inputTokens;
  }
  t.hit_tokens += g.hitTokens;
  t.write_tokens += g.writeTokens;
  t.cost_usd += g.costUsd;
  t.cost_if_cold_usd += g.coldUsd;
  if (g.outcome === 'partial' || g.outcome === 'miss') t.misses += g.calls;
  if (g.savedTokens) t.saver_saved_tokens = (t.saver_saved_tokens ?? 0) + g.savedTokens;
  if (g.prefixBreaks) t.prefix_breaks = (t.prefix_breaks ?? 0) + g.prefixBreaks;
}

function done(t: CacheTotals): CacheTotals {
  const round = (n: number) => Math.round(n * 1e6) / 1e6;
  return {
    ...t,
    hit_rate: t.reported_input_tokens > 0 ? Math.min(1, t.hit_tokens / t.reported_input_tokens) : null,
    cost_usd: round(t.cost_usd),
    cost_if_cold_usd: round(t.cost_if_cold_usd),
    saved_usd: round(t.cost_if_cold_usd - t.cost_usd),
  };
}

/** Busiest rows shown by notebook and by model; the rest are left to the totals. */
export const CACHE_TOP = 8;

export function buildCacheReport(
  range: UsageRange,
  tz: string,
  w: { from: Date | number; to: Date | number },
  groups: readonly CacheGroup[],
): CacheReport {
  const totals = zero();
  const byNotebook = new Map<string, CacheTotals & { notebook_id: string | null; title: string | null }>();
  const byModel = new Map<string, CacheTotals & { model_id: string }>();
  const reasons = new Map<CacheMissReason, { calls: number; cost: number }>();
  for (const g of groups) {
    add(totals, g);
    const nk = g.notebookId ?? '';
    const n = byNotebook.get(nk) ?? { ...zero(), notebook_id: g.notebookId, title: g.title };
    add(n, g);
    byNotebook.set(nk, n);
    const m = byModel.get(g.modelId) ?? { ...zero(), model_id: g.modelId };
    add(m, g);
    byModel.set(g.modelId, m);
    if (g.reason && (g.outcome === 'partial' || g.outcome === 'miss')) {
      const r = reasons.get(g.reason) ?? { calls: 0, cost: 0 };
      r.calls += g.calls;
      r.cost += g.costUsd;
      reasons.set(g.reason, r);
    }
  }
  const busiest = <T extends CacheTotals>(xs: T[]) =>
    xs.sort((a, b) => b.input_tokens - a.input_tokens || b.calls - a.calls).slice(0, CACHE_TOP);
  return {
    range,
    tz,
    from: new Date(w.from).toISOString(),
    to: new Date(w.to).toISOString(),
    totals: done(totals),
    by_notebook: busiest([...byNotebook.values()]).map((n) => ({
      ...done(n),
      notebook_id: n.notebook_id,
      title: n.title,
    })),
    by_model: busiest([...byModel.values()]).map((m) => ({ ...done(m), model_id: m.model_id })),
    top_reasons: [...reasons.entries()]
      .sort((a, b) => b[1].calls - a[1].calls || b[1].cost - a[1].cost)
      .slice(0, 5)
      .map(([reason, r]) => ({ reason, calls: r.calls, cost_usd: Math.round(r.cost * 1e6) / 1e6 })),
  };
}
