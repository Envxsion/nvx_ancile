/**
 * ------------------------------------------------------------------
 *  Title    |  The signal layer: one record of what worked, for all
 *  Ref      |  IL1a · DESIGN.md §11.7 · docs/models.md (What NVX
 *           |  Ancile learns) · contracts/signals.ts
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Every part of NVX Ancile writes what happened (a check
 *           |  passed, an answer asked again, a pick that held up, a
 *           |  tool that failed, how long and how much) and reads one
 *           |  record back: routing within a tier, judges for fact
 *           |  checks, decision models, Keystone, the Why line.
 *  How      |  record() only pushes to a queue: nothing on a turn's
 *           |  path waits. flush() (a timer, or the queue filling)
 *           |  works out where each signal belongs and writes the
 *           |  batch in one statement:
 *           |  - poisoning: a test notebook, a live test (LT1) or a
 *           |    Flow lab trial is not counted at all, and one day
 *           |    adds at most SIGNAL_DAILY_CAP of one signal;
 *           |  - privacy: a private notebook's signals stay in its own
 *           |    scope unless Settings › Private notebooks › Share
 *           |    what NVX Ancile learns is on; every other notebook
 *           |    counts both here and everywhere;
 *           |  - decay: counts halve every SIGNAL_HALF_LIFE_DAYS.
 *           |  Readers ask the record in memory (loaded once): under
 *           |  SIGNAL_MIN_SAMPLE outcomes the prior decides (tier and
 *           |  published price); above it, the Wilson lower bound of
 *           |  good over good plus bad. Drift (the model watch saw a
 *           |  model change under its id) resets the record: the old
 *           |  record described another model. Your override always
 *           |  wins: readers never reorder pins, and an override is
 *           |  counted. Exploration sends a few per cent of eligible
 *           |  routine turns to a model the router stopped picking,
 *           |  capped per day, never critical, never private.
 *  Note     |  No model is called here and no text is kept: inputs
 *           |  are validated against SignalInput and dropped if they
 *           |  do not fit. TODO(phase-6): Pro seam.
 * ------------------------------------------------------------------
 */

import {
  BAD_SIGNALS,
  GOOD_SIGNALS,
  type ModelConfig,
  type ModelTier,
  SIGNAL_DAILY_CAP,
  SIGNAL_EXPLORE_DAILY_CAP,
  SIGNAL_EXPLORE_SHARE,
  SIGNAL_HALF_LIFE_DAYS,
  SIGNAL_MIN_SAMPLE,
  type SignalEvidence,
  SignalInput,
  type SignalKind,
  type SignalRecord,
  type SignalSubjectKind,
  type SignalsView,
  type SignalTaskKind,
  taskWords,
} from '@nvx/contracts';
import { logFor } from '../obs/logger';
import { wilsonLower } from '../search/reliability';
import { priorFor } from './priors';
import { resetKey, rowKey, type SignalReset, type SignalRow, type SignalStore } from './store';

const log = logFor('signals');

const DAY_MS = 86_400_000;
const GOOD = new Set<SignalKind>(GOOD_SIGNALS);
const BAD = new Set<SignalKind>(BAD_SIGNALS);
/** Outcome signals and overrides are held to the daily cap; latency and cost are measurements. */
const CAPPED = new Set<SignalKind>([...GOOD_SIGNALS, ...BAD_SIGNALS, 'override']);
/** Rates closer than this are a tie: the next rule (price) decides. */
const TIE = 0.02;
/** Corrections on one task kind that make a pattern worth a lesson (MM1). */
export const PATTERN_AT = 5;
/** A decision model's pick nobody overturned in this long has held up. */
export const PICK_SETTLES_MS = 10 * 60_000;
/** The task kinds whose turns are routine enough to explore on. */
const ROUTINE = /^(utility|factcheck|knowledge)(\.|$)/;
const TASK_SHAPE = /^[a-z_]{1,40}(\.[a-z_]{1,40}){0,3}$/;

/** What a notebook says about the signals made in it. */
export interface NotebookSay {
  private: boolean;
  /** Settings › Private notebooks › Share what NVX Ancile learns (only read when private). */
  shared: boolean;
  /** A test notebook (the live tests' "Live tests (safe to delete)"): nothing in it is counted. */
  test: boolean;
}

export interface ModelFacts {
  name: string;
  tier: ModelTier;
  outputPerMtok: number;
}

export interface SignalServiceDeps {
  store: SignalStore;
  now?: () => number;
  random?: () => number;
  notebook?: (id: string) => Promise<NotebookSay | null>;
  /** The notebook a run belongs to, for producers that know only the run. */
  runNotebook?: (runId: string) => Promise<string | null>;
  /** A live test (pnpm test:live) is running: nothing it does moves a score. */
  liveTest?: () => boolean;
  /** A model's name, tier and price, for priors and words. */
  model?: (id: string) => ModelFacts | null;
  /** MM1: corrections on one task kind reached PATTERN_AT (or another multiple of it). Proposal only. */
  onPattern?: (p: { scope: string; subject: string; task: string; corrected: number }) => void;
  /** Milliseconds between flushes; 0 flushes only when asked (tests). */
  flushMs?: number;
  /** A queue this long flushes at once. */
  flushAt?: number;
  /** The most of one signal counted per subject, task and day (SIGNAL_DAILY_CAP; tests may raise it). */
  dailyCap?: number;
}

export interface ExploreContext {
  critical?: boolean;
  private?: boolean;
  traceId?: string | null;
}

/** What readers outside this file depend on (RF1 Reflect and Beam read through it). */
export interface SignalReader {
  recordOf(kind: SignalSubjectKind, subject: string, task: string, notebookId?: string | null): SignalRecord;
  compareFor(task: string, notebookId?: string | null): (a: ModelConfig, b: ModelConfig) => number;
  explore(task: string, candidates: readonly ModelConfig[], ctx: ExploreContext): ModelConfig | null;
  bestFor(task: string, kind?: SignalSubjectKind): SignalRecord[];
}

type Parsed = ReturnType<typeof SignalInput.parse>;

const utcDay = (t: number) => new Date(t).toISOString().slice(0, 10);

export class SignalService implements SignalReader {
  private readonly rows = new Map<string, SignalRow>();
  private readonly resetRows = new Map<string, SignalReset>();
  private queue: Parsed[] = [];
  private loaded: Promise<void> | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;
  private flushing: Promise<void> | null = null;
  private readonly now: () => number;
  private readonly random: () => number;
  private explored = { day: '', count: 0 };
  /** Traces whose model was tried on purpose (exploration), for the Why line. Bounded. */
  private readonly exploredTraces = new Map<string, string>();
  /** Decision picks waiting to be overturned or to settle, by trace. Bounded. */
  private readonly picks = new Map<
    string,
    { model: string; task: string; at: number; notebook: string | null; trial: boolean }[]
  >();

  constructor(private readonly deps: SignalServiceDeps) {
    this.now = deps.now ?? Date.now;
    this.random = deps.random ?? Math.random;
    const every = deps.flushMs ?? 2_000;
    if (every > 0) {
      this.timer = setInterval(() => void this.flush().catch(() => undefined), every);
      this.timer.unref?.();
    }
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  load(): Promise<void> {
    this.loaded ??= Promise.all([this.deps.store.all(), this.deps.store.resets()])
      .then(([rows, resets]) => {
        for (const r of rows) this.rows.set(rowKey(r), r);
        for (const r of resets) this.resetRows.set(resetKey(r), r);
      })
      .catch((err) => log.warn({ err }, 'could not read the learned records; starting empty'));
    return this.loaded;
  }

  /* ---- writing ------------------------------------------------------------------ */

  /** Count one signal. Never throws, never waits: a signal that does not fit the contract is dropped. */
  count(input: SignalInput): void {
    const parsed = SignalInput.safeParse(input);
    if (!parsed.success || !TASK_SHAPE.test(parsed.data.task)) return;
    this.queue.push(parsed.data);
    if (this.queue.length >= (this.deps.flushAt ?? 200)) void this.flush().catch(() => undefined);
  }

  /** Write what is queued. Safe to call at any time; concurrent calls share one flush. */
  async flush(): Promise<void> {
    if (this.flushing) return this.flushing;
    this.flushing = this.doFlush().finally(() => {
      this.flushing = null;
    });
    return this.flushing;
  }

  private async doFlush(): Promise<void> {
    await this.load();
    this.settlePicks();
    if (this.queue.length === 0) return;
    const batch = this.queue;
    this.queue = [];
    const changed = new Map<string, SignalRow>();
    const live = this.deps.liveTest?.() === true;
    const say = new Map<string, NotebookSay | null>();
    for (const s of batch) {
      if (s.trial || live) continue;
      let nb = s.notebook_id;
      if (!nb && s.run_id && this.deps.runNotebook)
        nb = await this.deps.runNotebook(s.run_id).catch(() => null);
      let scopes: string[] = ['global'];
      if (nb) {
        if (!say.has(nb)) say.set(nb, (await this.deps.notebook?.(nb).catch(() => null)) ?? null);
        const n = say.get(nb);
        if (n?.test) continue;
        // A notebook that cannot be read is treated as private: its signals stay with it (fail closed).
        scopes = !n || (n.private && !n.shared) ? [nb] : ['global', nb];
      }
      for (const scope of scopes) {
        const row = this.bump(scope, s);
        if (row) changed.set(rowKey(row), row);
      }
    }
    if (changed.size === 0) return;
    await this.deps.store
      .putMany([...changed.values()])
      .catch((err) => log.warn({ err, rows: changed.size }, 'could not save learned records'));
  }

  /** Add one signal to one scope's row, decayed to now and held to the daily cap. Null when capped. */
  private bump(scope: string, s: Parsed): SignalRow | null {
    const now = this.now();
    const key = rowKey({
      scope,
      subject_kind: s.subject_kind,
      subject: s.subject,
      task: s.task,
      signal: s.signal,
    });
    const prev = this.rows.get(key);
    const f = prev ? 0.5 ** (Math.max(0, now - prev.updated_at) / (SIGNAL_HALF_LIFE_DAYS * DAY_MS)) : 1;
    const today = utcDay(now);
    const dayCount = prev && prev.day === today ? prev.day_count : 0;
    if (CAPPED.has(s.signal) && dayCount >= (this.deps.dailyCap ?? SIGNAL_DAILY_CAP)) return null;
    const measured = s.signal === 'latency' || s.signal === 'cost';
    const before = prev ? prev.value * f : 0;
    const row: SignalRow = {
      scope,
      subject_kind: s.subject_kind,
      subject: s.subject,
      task: s.task,
      signal: s.signal,
      value: before + (measured ? s.value : 1),
      n: (prev ? prev.n * f : 0) + 1,
      updated_at: now,
      day: today,
      day_count: dayCount + 1,
    };
    this.rows.set(key, row);
    if (s.signal === 'corrected' && this.deps.onPattern) {
      const crossed = Math.floor(row.value / PATTERN_AT) > Math.floor(before / PATTERN_AT);
      if (crossed)
        try {
          this.deps.onPattern({ scope, subject: s.subject, task: s.task, corrected: Math.round(row.value) });
        } catch {
          /* a lesson is a bonus: the count stands either way */
        }
    }
    return row;
  }

  /* ---- decision picks (DM1) ----------------------------------------------------- */

  /** A decision model answered for this trace: its pick holds up unless overturned within PICK_SETTLES_MS. */
  notePick(
    traceId: string | null | undefined,
    pick: { model: string; task: string; notebookId?: string | null; trial?: boolean },
  ) {
    if (!traceId) return;
    if (this.picks.size > 2_000) this.picks.delete(this.picks.keys().next().value as string);
    const list = this.picks.get(traceId) ?? [];
    list.push({
      model: pick.model,
      task: pick.task,
      at: this.now(),
      notebook: pick.notebookId ?? null,
      trial: pick.trial === true,
    });
    this.picks.set(traceId, list);
  }

  /** The outcome of a trace went against its picks (the person routed again, or asked again). */
  overturnPicks(traceId: string | null | undefined, tasks?: readonly string[]) {
    if (!traceId) return;
    const list = this.picks.get(traceId);
    if (!list) return;
    const left = list.filter((p) => {
      if (tasks && !tasks.includes(p.task)) return true;
      this.count({
        subject_kind: 'decision_model',
        subject: p.model,
        task: p.task,
        signal: 'pick_overturned',
        notebook_id: p.notebook,
        trial: p.trial,
      });
      return false;
    });
    if (left.length) this.picks.set(traceId, left);
    else this.picks.delete(traceId);
  }

  private settlePicks() {
    const cut = this.now() - PICK_SETTLES_MS;
    for (const [trace, list] of this.picks) {
      const left = list.filter((p) => {
        if (p.at > cut) return true;
        this.queue.push(
          SignalInput.parse({
            subject_kind: 'decision_model',
            subject: p.model,
            task: p.task,
            signal: 'pick_held_up',
            notebook_id: p.notebook,
            trial: p.trial,
          }),
        );
        return false;
      });
      if (left.length) this.picks.set(trace, left);
      else this.picks.delete(trace);
    }
  }

  /* ---- resets and drift ------------------------------------------------------- */

  /** Start a subject's record again, in one scope or all of them. */
  async reset(
    kind: SignalSubjectKind,
    subject: string,
    opts: { scope?: string; reason?: 'person' | 'drift' } = {},
  ): Promise<{ cleared: number; at: string }> {
    await this.load();
    await this.flush();
    const at = this.now();
    let cleared = 0;
    const scopes = new Set<string>();
    for (const [k, r] of this.rows)
      if (r.subject_kind === kind && r.subject === subject && (!opts.scope || r.scope === opts.scope)) {
        this.rows.delete(k);
        scopes.add(r.scope);
        cleared++;
      }
    if (opts.scope) scopes.add(opts.scope);
    if (scopes.size === 0) scopes.add('global');
    await this.deps.store.clear(kind, subject, opts.scope);
    for (const scope of scopes) {
      const r: SignalReset = { scope, subject_kind: kind, subject, reason: opts.reason ?? 'person', at };
      this.resetRows.set(resetKey(r), r);
      await this.deps.store.putReset(r).catch(() => undefined);
    }
    return { cleared, at: new Date(at).toISOString() };
  }

  /**
   * The model watch saw this model change under the same id (its window or abilities moved). Its record
   * resets rather than decaying fast: the evidence described a different model, and a fast decay would
   * still lean on it for weeks. The prior takes over until new evidence builds.
   */
  drift(modelId: string): Promise<{ cleared: number; at: string }> {
    return this.reset('model', modelId, { reason: 'drift' });
  }

  /* ---- reading ------------------------------------------------------------------ */

  private decayed(r: SignalRow | undefined): { value: number; n: number } {
    if (!r) return { value: 0, n: 0 };
    const f = 0.5 ** (Math.max(0, this.now() - r.updated_at) / (SIGNAL_HALF_LIFE_DAYS * DAY_MS));
    return { value: r.value * f, n: r.n * f };
  }

  private recordIn(scope: string, kind: SignalSubjectKind, subject: string, task: string): SignalRecord {
    const counts: Partial<Record<SignalKind, number>> = {};
    let good = 0;
    let bad = 0;
    let last = 0;
    let latency: number | null = null;
    let cost: number | null = null;
    for (const r of this.rows.values()) {
      if (r.scope !== scope || r.subject_kind !== kind || r.subject !== subject || r.task !== task) continue;
      const d = this.decayed(r);
      counts[r.signal] = Math.round(d.value * 100) / 100;
      if (GOOD.has(r.signal)) good += d.value;
      if (BAD.has(r.signal)) bad += d.value;
      if (r.signal === 'latency' && d.n > 0) latency = Math.round(d.value / d.n);
      if (r.signal === 'cost' && d.n > 0) cost = d.value / d.n;
      last = Math.max(last, r.updated_at);
    }
    const sample = good + bad;
    const facts = kind === 'model' ? this.deps.model?.(subject) : null;
    const reset = this.resetRows.get(resetKey({ scope, subject_kind: kind, subject })) ?? null;
    return {
      scope,
      subject_kind: kind,
      subject,
      name: facts?.name ?? subject,
      task: task as SignalTaskKind,
      task_words: taskWords(task),
      counts,
      rate: sample > 0 ? good / sample : null,
      sample: Math.round(sample * 100) / 100,
      prior: priorFor(facts ?? null),
      state: sample < 0.5 ? 'no_evidence' : sample < SIGNAL_MIN_SAMPLE ? 'learning' : 'enough',
      latency_ms: latency,
      cost_usd: cost,
      last_at: last ? new Date(last).toISOString() : null,
      reset: reset ? { at: new Date(reset.at).toISOString(), reason: reset.reason } : null,
    };
  }

  /** A subject's record: this notebook's own when it has enough, else the one shared across notebooks. */
  recordOf(kind: SignalSubjectKind, subject: string, task: string, notebookId?: string | null): SignalRecord {
    if (notebookId) {
      const here = this.recordIn(notebookId, kind, subject, task);
      if (here.state === 'enough') return here;
    }
    return this.recordIn('global', kind, subject, task);
  }

  /** The number a reader compares: the Wilson lower bound with enough evidence, else the prior. */
  private score(r: SignalRecord): { enough: boolean; score: number } {
    if (r.state !== 'enough' || r.rate === null) return { enough: false, score: r.prior };
    return { enough: true, score: wilsonLower(r.rate * r.sample, r.sample) };
  }

  /**
   * Order two models by their record for this task (better first); 0 when neither has enough evidence, so
   * the price order stays as it was until there is something to go on.
   */
  compareFor(task: string, notebookId?: string | null) {
    // One routing decision sorts a handful of models many times: read each record once.
    const seen = new Map<string, { enough: boolean; score: number }>();
    const scoreOf = (id: string) => {
      let s = seen.get(id);
      if (!s) {
        s = this.score(this.recordOf('model', id, task, notebookId));
        seen.set(id, s);
      }
      return s;
    };
    return (a: ModelConfig, b: ModelConfig): number => {
      const ra = scoreOf(a.id);
      const rb = scoreOf(b.id);
      if (!ra.enough && !rb.enough) return 0;
      const d = rb.score - ra.score;
      return Math.abs(d) < TIE ? 0 : d;
    };
  }

  /**
   * Should this turn try a model the router stopped picking? Returns the candidate, or null. Only
   * routine task kinds, never a critical turn, never a private notebook; a few per cent, capped per day.
   * The candidate with the least evidence goes first.
   */
  explore(task: string, candidates: readonly ModelConfig[], ctx: ExploreContext = {}): ModelConfig | null {
    if (ctx.critical || ctx.private || !ROUTINE.test(task) || candidates.length === 0) return null;
    const today = utcDay(this.now());
    if (this.explored.day !== today) this.explored = { day: today, count: 0 };
    if (this.explored.count >= SIGNAL_EXPLORE_DAILY_CAP) return null;
    if (this.random() >= SIGNAL_EXPLORE_SHARE) return null;
    const pick = [...candidates].sort(
      (a, b) =>
        this.recordOf('model', a.id, task).sample - this.recordOf('model', b.id, task).sample ||
        a.id.localeCompare(b.id),
    )[0] as ModelConfig;
    this.explored.count++;
    if (ctx.traceId) {
      if (this.exploredTraces.size > 500)
        this.exploredTraces.delete(this.exploredTraces.keys().next().value as string);
      this.exploredTraces.set(ctx.traceId, pick.id);
    }
    return pick;
  }

  /** Was this trace's model tried on purpose? */
  exploredIn(traceId: string | null | undefined): string | null {
    return traceId ? (this.exploredTraces.get(traceId) ?? null) : null;
  }

  exploredToday(): number {
    return this.explored.day === utcDay(this.now()) ? this.explored.count : 0;
  }

  /**
   * The records for a task, best first (enough evidence before learning), for Keystone. Beam's defaults hook:
   * TODO(phase-6): Pro seam.
   */
  bestFor(task: string, kind: SignalSubjectKind = 'model'): SignalRecord[] {
    const subjects = new Set<string>();
    for (const r of this.rows.values())
      if (r.scope === 'global' && r.subject_kind === kind && r.task === task) subjects.add(r.subject);
    return [...subjects]
      .map((s) => this.recordIn('global', kind, s, task))
      .sort((a, b) => this.score(b).score - this.score(a).score || b.sample - a.sample);
  }

  /** Every record, for Settings (each scope separately: a private notebook's own records are listed there). */
  records(): SignalRecord[] {
    const keys = new Map<string, [string, SignalSubjectKind, string, string]>();
    for (const r of this.rows.values())
      keys.set(`${r.scope}|${r.subject_kind}|${r.subject}|${r.task}`, [
        r.scope,
        r.subject_kind,
        r.subject,
        r.task,
      ]);
    const out = [...keys.values()].map(([s, k, sub, t]) => this.recordIn(s, k, sub, t));
    // A subject reset with nothing new yet still shows, so the person sees the reset took.
    for (const r of this.resetRows.values())
      if (
        !out.some((o) => o.scope === r.scope && o.subject_kind === r.subject_kind && o.subject === r.subject)
      )
        out.push(
          this.recordIn(
            r.scope,
            r.subject_kind,
            r.subject,
            r.subject_kind === 'decision_model' ? 'auto_review' : 'chat.default',
          ),
        );
    return out.sort(
      (a, b) =>
        a.subject_kind.localeCompare(b.subject_kind) ||
        a.name.localeCompare(b.name) ||
        a.task.localeCompare(b.task),
    );
  }

  async view(privateShared: boolean): Promise<SignalsView> {
    await this.load();
    await this.flush();
    return {
      records: this.records(),
      min_sample: SIGNAL_MIN_SAMPLE,
      half_life_days: SIGNAL_HALF_LIFE_DAYS,
      daily_cap: SIGNAL_DAILY_CAP,
      private_shared: privateShared,
      explored_today: this.exploredToday(),
      explore_cap: SIGNAL_EXPLORE_DAILY_CAP,
    };
  }

  /**
   * The Why line for an answer. `routed`: routing chose it by record (say "Chosen because"); otherwise the
   * record is told as what it is. `chosen`: the person picked the model (their choice wins, and says so).
   */
  evidence(input: {
    modelId: string;
    task: string;
    notebookId?: string | null;
    traceId?: string | null;
    routed?: boolean;
    chosen?: boolean;
  }): SignalEvidence | null {
    const r = this.recordOf('model', input.modelId, input.task, input.notebookId);
    const here = !!input.notebookId && r.scope === input.notebookId;
    const where = here ? ' here' : '';
    const words = taskWords(input.task);
    const base = {
      subject: input.modelId,
      task: input.task as SignalTaskKind,
      rate: r.rate,
      sample: r.sample,
      scope: here ? 'here' : 'everywhere',
    } as const;
    const n = Math.round(r.sample);
    const answers = `${n} ${n === 1 ? 'answer' : 'answers'}`;
    if (this.exploredIn(input.traceId) === input.modelId)
      return {
        ...base,
        basis: 'exploration',
        line: 'Tried on purpose: a small share of routine work goes to models routing stopped picking, so their records stay fair.',
      };
    const passed = r.counts.passed_check ?? 0;
    const failed = r.counts.failed_check ?? 0;
    const checks = passed + failed;
    const what =
      checks >= Math.min(SIGNAL_MIN_SAMPLE, r.sample) && checks > 0
        ? `passed ${Math.round((passed / checks) * 100)}% of checks on ${words}${where} (${Math.round(checks)} ${Math.round(checks) === 1 ? 'answer' : 'answers'})`
        : r.rate !== null
          ? `held up in ${Math.round(r.rate * 100)}% of ${words}${where} (${answers})`
          : null;
    if (input.chosen)
      return {
        ...base,
        basis: 'override',
        line: what
          ? `You chose this model, and your choice always wins. Its record: ${what}.`
          : 'You chose this model, and your choice always wins.',
      };
    if (r.state === 'no_evidence' || !what) return null;
    if (r.state === 'learning')
      return {
        ...base,
        basis: 'prior',
        line: `Still learning how it does on ${words}${where}: ${n} of ${SIGNAL_MIN_SAMPLE} answers so far, so its tier and price decide for now.`,
      };
    return {
      ...base,
      basis: 'evidence',
      line: input.routed ? `Chosen because it ${what}.` : `Its record: ${what}.`,
    };
  }
}
