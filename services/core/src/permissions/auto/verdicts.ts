/**
 * ------------------------------------------------------------------
 *  Title    |  Auto mode: the run's verdict cache
 *  Ref      |  docs/auto-mode.md (The ladder, rung 3) · SC7 · RL1 §3.3
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Remember what Auto mode decided in a run, so the same
 *           |  call is never judged or asked about twice: one that ran
 *           |  is let through again, one you declined stays declined.
 *  How      |  Keyed on the tool, its normalised real arguments and the
 *           |  scope (a hash; the arguments themselves are never kept).
 *           |  Each entry carries fingerprints of the scope and the
 *           |  grants it was made under; when either has changed, the
 *           |  entry no longer holds and is dropped. Entries are kept
 *           |  with the run record (core.auto_verdicts, migration 0066)
 *           |  so a resumed run starts from them, and read back once
 *           |  per run. Bounded: VERDICT_CACHE_MAX per run (oldest go
 *           |  first), a day at most, and a bounded number of runs held
 *           |  in memory.
 *  Note     |  A cache entry never carries authority. It is consulted
 *           |  only after the floors, the scope and permissions/decide
 *           |  have had their say on the real arguments, and the floors
 *           |  look again after it. A store that cannot be read or
 *           |  written is a cache miss, never an allow.
 * ------------------------------------------------------------------
 */

import { createHash } from 'node:crypto';
import { type DecisionRung, type EffectiveScope, VERDICT_CACHE_MAX } from '@nvx/contracts';
import type { Sql } from 'postgres';
import { canonicalJson } from '../../mcp/fingerprint';
import { logFor } from '../../obs/logger';
import { hashArgs } from '../argsHash';
import type { GrantLike } from '../decide';

/** What the run took in from outside the project and the person (HO2's trust labels). */
export type InputLabel = 'tool' | 'web' | 'extension';

export interface VerdictEntry {
  key: string;
  /** allow: reviewed and allowed. ask: asked the person (a later "no" refuses it for the run). input: outside text came in. */
  kind: 'allow' | 'ask' | 'input';
  rung: DecisionRung;
  action: string;
  /** A short form of what it was on, for the decision model's context. Never the arguments. */
  what: string;
  scopeFp: string;
  grantsFp: string;
  at: number;
}

export interface VerdictStore {
  /** The run's inputs, and its newest `limit` other entries. */
  load(runId: string, limit: number): Promise<VerdictEntry[]>;
  put(runId: string, e: VerdictEntry): Promise<void>;
  drop(runId: string, keys: string[]): Promise<void>;
  /** Keep only the newest `keep` entries of the run. */
  trim(runId: string, keep: number): Promise<void>;
}

const sha = (s: string) => createHash('sha256').update(s).digest('hex');

/** The scope's fingerprint: any change to what the thread may use is a new one. */
export function scopeFingerprint(scope: EffectiveScope | null | undefined): string {
  if (!scope) return 'none';
  return sha(
    canonicalJson({
      private: scope.private,
      scope: scope.scope,
      presets: scope.tool_presets.map((p) => ({ name: p.name, tools_allow: p.tools_allow })),
    }),
  ).slice(0, 32);
}

/** The grants' fingerprint for one principal: a grant made, changed, revoked or run out is a new one. */
export function grantsFingerprint(grants: GrantLike[], now: number): string {
  const live = grants
    .filter((g) => g.revokedAt === null && (g.expiresAt === null || Date.parse(g.expiresAt) > now))
    .map((g) => [g.id, g.actionPattern, g.resourcePattern, g.effect, g.scope, g.scopeRef, g.expiresAt])
    .sort((a, b) => String(a[0]).localeCompare(String(b[0])));
  return sha(canonicalJson(live)).slice(0, 32);
}

/** Text folded the way the floors fold it: NFKC, no invisible characters, one space for a run of spaces. */
const fold = (s: string) =>
  s
    .normalize('NFKC')
    .replace(/[​-‏‪-‮⁠-⁤﻿]/g, '')
    .replace(/[ \t]+/g, ' ')
    .trim();

/**
 * The key: the tool, its action, the normalised resource and the hash of its normalised real arguments,
 * and the scope. Two calls share a key only when they would do the same thing under the same limits.
 */
export function verdictKey(c: {
  tool?: string | undefined;
  action: string;
  resource: string;
  args?: unknown;
  scopeFp: string;
}): string {
  const args = typeof c.args === 'string' ? fold(c.args) : (c.args ?? null);
  return sha(
    canonicalJson({
      tool: c.tool ?? null,
      action: c.action,
      resource: fold(c.resource),
      args: hashArgs(args),
      scope: c.scopeFp,
    }),
  );
}

/** A short form of a resource for the decision model's "earlier in this run" lines. */
export const shortWhat = (resource: string) => {
  const f = fold(resource).replace(/\s+/g, ' ');
  return f.length > 120 ? `${f.slice(0, 117)}…` : f;
};

export interface VerdictCacheOptions {
  store?: VerdictStore;
  now?: () => number;
  /** Entries per run (default VERDICT_CACHE_MAX). */
  maxPerRun?: number;
  /** Runs held in memory at once (default 500); the oldest run is let go first (its store rows stay). */
  maxRuns?: number;
  /** How long an entry holds (default a day). */
  ttlMs?: number;
}

const log = logFor('auto-verdicts');

interface RunCache {
  entries: Map<string, VerdictEntry>;
  /** What outside text the run took in: never evicted, so a long run cannot forget it read a web page. */
  inputs: Set<InputLabel>;
  /** Puts since the last trim of the store. */
  puts: number;
}

const INPUT_KEY = (label: InputLabel) => `input:${label}`;

export class VerdictCache {
  private readonly runs = new Map<string, Promise<RunCache>>();
  private readonly now: () => number;
  readonly maxPerRun: number;
  private readonly maxRuns: number;
  private readonly ttlMs: number;
  /** Entries dropped because the scope or a grant changed, or they ran out (for tests and the trace). */
  dropped = 0;

  constructor(private readonly opts: VerdictCacheOptions = {}) {
    this.now = opts.now ?? Date.now;
    this.maxPerRun = opts.maxPerRun ?? VERDICT_CACHE_MAX;
    this.maxRuns = opts.maxRuns ?? 500;
    this.ttlMs = opts.ttlMs ?? 24 * 60 * 60_000;
  }

  /** The run's entries, read from the run record the first time it is touched. */
  private run(runId: string): Promise<RunCache> {
    const have = this.runs.get(runId);
    if (have) {
      // Most recently used goes to the back, so the run let go first is the one idle longest.
      this.runs.delete(runId);
      this.runs.set(runId, have);
      return have;
    }
    const loading = (async (): Promise<RunCache> => {
      const entries = new Map<string, VerdictEntry>();
      const inputs = new Set<InputLabel>();
      // The store keeps the inputs beside the newest entries (trim never removes them).
      const rows = await (this.opts.store?.load(runId, this.maxPerRun) ?? Promise.resolve([])).catch(
        (err: unknown) => {
          log.warn(
            { run_id: runId, err: (err as Error).message },
            'auto verdicts: could not read the run record',
          );
          // Fail closed: what the run read is unknown, so it counts as having read outside text (an outward
          // call asks), nothing is answered from the cache, and the record is read again next time.
          inputs.add('tool');
          if (this.runs.get(runId) === loading) this.runs.delete(runId);
          return [] as VerdictEntry[];
        },
      );
      // Oldest first into the map, so the map's order is age order.
      for (const e of [...rows].sort((a, b) => a.at - b.at)) {
        if (e.kind === 'input') inputs.add(e.key.slice('input:'.length) as InputLabel);
        else entries.set(e.key, e);
      }
      while (entries.size > this.maxPerRun) entries.delete(entries.keys().next().value as string);
      return { entries, inputs, puts: 0 };
    })();
    this.runs.set(runId, loading);
    while (this.runs.size > this.maxRuns) this.runs.delete(this.runs.keys().next().value as string);
    return loading;
  }

  /**
   * The entry for this call, if it still holds: same scope, same grants, not run out. One that no longer
   * holds is dropped (from memory and the run record).
   */
  async get(
    runId: string,
    key: string,
    now: { scopeFp: string; grantsFp: string },
  ): Promise<VerdictEntry | null> {
    const run = await this.run(runId);
    const e = run.entries.get(key);
    if (!e) return null;
    if (e.scopeFp !== now.scopeFp || e.grantsFp !== now.grantsFp || this.now() - e.at > this.ttlMs) {
      run.entries.delete(key);
      this.dropped++;
      await this.opts.store?.drop(runId, [key]).catch(() => undefined);
      return null;
    }
    return e;
  }

  /** Every entry of the run that still holds, oldest first (the model's "earlier in this run"). */
  async entries(runId: string, now: { scopeFp: string; grantsFp: string }): Promise<VerdictEntry[]> {
    const run = await this.run(runId);
    const out: VerdictEntry[] = [];
    const stale: string[] = [];
    for (const e of run.entries.values()) {
      if (e.scopeFp !== now.scopeFp || e.grantsFp !== now.grantsFp || this.now() - e.at > this.ttlMs)
        stale.push(e.key);
      else out.push(e);
    }
    for (const k of stale) run.entries.delete(k);
    if (stale.length) {
      this.dropped += stale.length;
      await this.opts.store?.drop(runId, stale).catch(() => undefined);
    }
    return out;
  }

  /** The outside text this run has taken in (a web page, a tool's output, a source). */
  async inputs(runId: string): Promise<Set<InputLabel>> {
    return new Set((await this.run(runId)).inputs);
  }

  /** The run took in outside text: kept for the rest of the run, and with the run record. */
  async noteInput(runId: string, label: InputLabel, action: string): Promise<void> {
    const run = await this.run(runId);
    if (run.inputs.has(label)) return;
    run.inputs.add(label);
    await this.opts.store
      ?.put(runId, {
        key: INPUT_KEY(label),
        kind: 'input',
        rung: 'input_source',
        action,
        what: '',
        scopeFp: '',
        grantsFp: '',
        at: this.now(),
      })
      .catch(() => undefined);
  }

  async set(runId: string, e: VerdictEntry): Promise<void> {
    if (e.kind === 'input')
      return this.noteInput(runId, e.key.slice('input:'.length) as InputLabel, e.action);
    const run = await this.run(runId);
    run.entries.delete(e.key);
    run.entries.set(e.key, e);
    while (run.entries.size > this.maxPerRun) run.entries.delete(run.entries.keys().next().value as string);
    const store = this.opts.store;
    if (!store) return;
    await store.put(runId, e).catch((err: unknown) => {
      log.warn({ run_id: runId, err: (err as Error).message }, 'auto verdicts: could not keep an entry');
    });
    run.puts++;
    if (run.puts >= 32) {
      run.puts = 0;
      await store.trim(runId, this.maxPerRun).catch(() => undefined);
    }
  }

  async delete(runId: string, key: string): Promise<void> {
    const run = await this.run(runId);
    run.entries.delete(key);
    await this.opts.store?.drop(runId, [key]).catch(() => undefined);
  }

  /** How many entries the run holds in memory (tests: a long run stays bounded). */
  async size(runId: string): Promise<number> {
    return (await this.run(runId)).entries.size;
  }

  /**
   * Forget entries for actions starting with `actionPrefix` (an MCP server whose tools changed:
   * mcp/guard.ts), in every run held in memory. They are judged afresh.
   */
  async forget(actionPrefix: string): Promise<number> {
    let n = 0;
    for (const [runId, p] of this.runs) {
      const run = await p;
      const keys = [...run.entries.values()]
        .filter((e) => e.action.startsWith(actionPrefix))
        .map((e) => e.key);
      for (const k of keys) run.entries.delete(k);
      n += keys.length;
      if (keys.length) await this.opts.store?.drop(runId, keys).catch(() => undefined);
    }
    return n;
  }
}

/* ---- stores --------------------------------------------------------------------- */

export class MemoryVerdictStore implements VerdictStore {
  readonly rows = new Map<string, Map<string, VerdictEntry>>();
  async load(runId: string, limit: number) {
    const all = [...(this.rows.get(runId)?.values() ?? [])];
    return [
      ...all.filter((e) => e.kind === 'input'),
      ...all
        .filter((e) => e.kind !== 'input')
        .sort((a, b) => b.at - a.at)
        .slice(0, limit),
    ];
  }
  async put(runId: string, e: VerdictEntry) {
    const m = this.rows.get(runId) ?? new Map<string, VerdictEntry>();
    m.set(e.key, { ...e });
    this.rows.set(runId, m);
  }
  async drop(runId: string, keys: string[]) {
    for (const k of keys) this.rows.get(runId)?.delete(k);
  }
  async trim(runId: string, keep: number) {
    const m = this.rows.get(runId);
    if (!m) return;
    const all = [...m.values()];
    const kept = all
      .filter((e) => e.kind !== 'input')
      .sort((a, b) => b.at - a.at)
      .slice(0, keep);
    this.rows.set(runId, new Map([...all.filter((e) => e.kind === 'input'), ...kept].map((e) => [e.key, e])));
  }
}

interface VerdictRow {
  key: string;
  kind: VerdictEntry['kind'];
  rung: string;
  action: string;
  what: string;
  scope_fp: string;
  grants_fp: string;
  at: Date;
}

export class PgVerdictStore implements VerdictStore {
  constructor(private readonly sql: Sql) {}

  async load(runId: string, limit: number) {
    const rows = await this.sql<VerdictRow[]>`
      (select key, kind, rung, action, what, scope_fp, grants_fp, at from core.auto_verdicts
        where run_id = ${runId} and kind = 'input')
      union all
      (select key, kind, rung, action, what, scope_fp, grants_fp, at from core.auto_verdicts
        where run_id = ${runId} and kind <> 'input' order by at desc limit ${limit})`;
    return rows.map(
      (r): VerdictEntry => ({
        key: r.key,
        kind: r.kind,
        rung: r.rung as DecisionRung,
        action: r.action,
        what: r.what,
        scopeFp: r.scope_fp,
        grantsFp: r.grants_fp,
        at: r.at.getTime(),
      }),
    );
  }

  async put(runId: string, e: VerdictEntry) {
    await this.sql`
      insert into core.auto_verdicts (run_id, key, kind, rung, action, what, scope_fp, grants_fp, at)
      values (${runId}, ${e.key}, ${e.kind}, ${e.rung}, ${e.action}, ${e.what}, ${e.scopeFp}, ${e.grantsFp}, ${new Date(e.at)})
      on conflict (run_id, key) do update set kind = excluded.kind, rung = excluded.rung, action = excluded.action,
        what = excluded.what, scope_fp = excluded.scope_fp, grants_fp = excluded.grants_fp, at = excluded.at`;
  }

  async drop(runId: string, keys: string[]) {
    if (!keys.length) return;
    await this.sql`delete from core.auto_verdicts where run_id = ${runId} and key = any(${keys})`;
  }

  async trim(runId: string, keep: number) {
    await this.sql`
      delete from core.auto_verdicts where run_id = ${runId} and kind <> 'input' and key not in (
        select key from core.auto_verdicts where run_id = ${runId} and kind <> 'input' order by at desc limit ${keep})`;
  }
}
