/**
 * ------------------------------------------------------------------
 *  Title    |  The weekly "What I'd change": rules and service
 *  Ref      |  RF1c · contracts/retro.ts
 *           |  DESIGN.md §11.10 · RF1 in _rows-left.md
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Once a week, look at the person's own answers and
 *           |  suggest a few changes, each with the evidence behind
 *           |  it. Apply one only when it is accepted (or in Auto,
 *           |  when it is safe), and take it back by itself if it
 *           |  turns out worse.
 *  How      |  `propose` is a pure function over evidence: answer
 *           |  rows (RF1a's value map reads the same ones), the
 *           |  background spend by purpose, and two settings. It
 *           |  suggests nothing for a dot under 10 tasks, leaves out
 *           |  test notebooks, live tests, Flow lab trials and
 *           |  private notebooks, and never offers again what was
 *           |  rolled back or put off. `Retro` keeps the card (one
 *           |  JSON document in the settings store), runs at most
 *           |  one pass a week, applies through an applier per kind,
 *           |  and judges an applied change once 10 tasks have run
 *           |  with it: cost per task up by 15% or the kept share
 *           |  down by 10 points rolls it back and remembers it.
 *  Note     |  No model is asked: the pass is rules, so it costs
 *           |  nothing (purpose `efficiency` stays reserved for a
 *           |  tiny-tier wording pass, TODO(phase-5)). Kinds with no
 *           |  setting to change yet (drop a model, a stronger model,
 *           |  parallel steps, an answer form) are advice only.
 *           |  TODO(phase-5): detectors for parallel steps and the
 *           |  answer form; TODO(phase-6): Pro seam.
 * ------------------------------------------------------------------
 */

import { createHash } from 'node:crypto';
import {
  AncileError,
  RETRO_RULES,
  type RetroAction,
  type RetroKind,
  type RetroProposal,
  type RetroView,
  TASK_LENGTH_TOKENS,
} from '@nvx/contracts';
import { logFor } from '../obs/logger';
import type { SettingsService } from '../preferences/service';
import type { SettingsStore } from '../settings';
import { type AnswerRow, lengthOf, VALUE_DAYS } from './value-map';

const log = logFor('efficiency.retro');
export const RETRO_SETTING = 'efficiency.retro';
const DAY = 86_400_000;

export interface RetroEvidence {
  answers: readonly AnswerRow[];
  /** Background (non-chat) model spend by purpose over the last 28 days. */
  background: { purpose: string; usd: number; calls: number }[];
  backgroundDays: number;
  prefs: { plannedCompaction: boolean; budgetOn: boolean };
  nameOf?: (modelId: string) => string | null;
}

const usd = (n: number) => `$${n < 10 ? n.toFixed(2) : n.toFixed(0)}`;
const idOf = (kind: RetroKind, subject: string) =>
  `${kind}-${createHash('md5').update(`${kind}|${subject}`).digest('hex').slice(0, 10)}`;
const median = (xs: number[]) => {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? (s[m] as number) : ((s[m - 1] as number) + (s[m] as number)) / 2;
};

/** What counts as evidence: not a test notebook, a live test, a Flow lab trial or a private notebook. */
export const countable = (rows: readonly AnswerRow[]) => rows.filter((r) => !r.excluded && !r.private);

export interface Metrics {
  tasks: number;
  cost_per_task: number;
  kept: number;
}
export function metricsOf(rows: readonly AnswerRow[]): Metrics {
  const n = rows.length;
  return {
    tasks: n,
    cost_per_task: n ? rows.reduce((a, r) => a + r.cost_usd, 0) / n : 0,
    kept: n ? rows.filter((r) => r.kept).length / n : 0,
  };
}

type Draft = Omit<
  RetroProposal,
  'state' | 'created_at' | 'applied_at' | 'rolled_back_because' | 'hidden_until' | 'ask'
>;

/** The rules. Pure: no clock, no settings, no model. */
export function propose(ev: RetroEvidence): Draft[] {
  const R = RETRO_RULES;
  const rows = countable(ev.answers);
  const weeks = Math.max(1, VALUE_DAYS / 7);
  const out: Draft[] = [];
  const name = (id: string) => ev.nameOf?.(id) ?? id;

  // 1. Long tasks that re-read their context at full price: summarise earlier.
  if (!ev.prefs.plannedCompaction) {
    const long = rows.filter((r) => lengthOf(r) === 'long' && r.cache_reported !== false);
    if (long.length >= R.minTasks) {
      const input = long.reduce((a, r) => a + r.input_tokens, 0);
      const cached = long.reduce((a, r) => a + r.cached_tokens, 0);
      const share = input ? cached / input : 0;
      const heavy = median(long.map((r) => r.input_tokens));
      if (share < R.lowCacheShare && heavy >= R.heavyInputTokens) {
        const weekly = long.reduce((a, r) => a + r.cost_usd, 0) / weeks;
        const saves = Math.round(weekly * R.summariseSavingShare * 100) / 100;
        out.push({
          id: idOf('summarise_early', 'advanced.plannedCompaction'),
          kind: 'summarise_early',
          subject: 'advanced.plannedCompaction',
          title: 'Summarise long threads early',
          evidence: {
            tasks: long.length,
            line: `${long.length} long answers carry about ${Math.round(heavy / 1000)}k tokens each and only ${Math.round(share * 100)}% of it was read from the cache. Those cost about ${usd(weekly)} a week; summarising early could save up to about ${usd(saves)}.`,
            saves_usd_week: saves,
          },
          spends_more: false,
          can_apply: true,
        });
      }
    }
  }

  // 2. Background jobs on bigger models: Budget.
  if (!ev.prefs.budgetOn) {
    const total = ev.background.reduce((a, b) => a + b.usd, 0);
    const calls = ev.background.reduce((a, b) => a + b.calls, 0);
    const weekly = total / Math.max(1, ev.backgroundDays / 7);
    if (calls >= R.minTasks && weekly >= R.backgroundUsdWeek) {
      const saves = Math.round(weekly * R.budgetSavingShare * 100) / 100;
      out.push({
        id: idOf('cheaper_background', 'budget'),
        kind: 'cheaper_background',
        subject: 'budget',
        title: 'Put background jobs on cheap models',
        evidence: {
          tasks: calls,
          line: `${calls} background calls (fact checks, memory, titles) cost about ${usd(weekly)} a week. Budget points them at cheap tiers; it could save up to about ${usd(saves)}.`,
          saves_usd_week: saves,
        },
        spends_more: false,
        can_apply: true,
      });
    }
  }

  // 3. A model whose answers are often corrected where another one's are not: advice only.
  const groups = new Map<string, AnswerRow[]>();
  for (const r of rows) {
    const k = `${r.model_id}|${lengthOf(r)}`;
    groups.set(k, [...(groups.get(k) ?? []), r]);
  }
  const stats = [...groups.entries()]
    .map(([k, rs]) => {
      const [model, length] = k.split('|') as [string, string];
      return { model, length, ...metricsOf(rs) };
    })
    .filter((g) => g.tasks >= R.minTasks);
  for (const g of stats) {
    if (g.kept >= R.oftenCorrected) continue;
    const better = stats
      .filter((o) => o.length === g.length && o.model !== g.model && o.kept >= R.clearlyBetter)
      .sort((a, b) => b.kept - a.kept)[0];
    if (!better) continue;
    const kind: RetroKind = g.kept < 0.4 ? 'drop_model' : 'stronger_model';
    const dearer = better.cost_per_task > g.cost_per_task;
    out.push({
      id: idOf(kind, `${g.model}|${g.length}`),
      kind,
      subject: g.model,
      title:
        kind === 'drop_model'
          ? `Stop choosing ${name(g.model)} for ${g.length} tasks`
          : `Use ${name(better.model)} where ${name(g.model)} is often corrected`,
      evidence: {
        tasks: g.tasks,
        line: `${name(g.model)} kept ${Math.round(g.kept * 100)}% of ${g.tasks} ${g.length} answers; ${name(better.model)} kept ${Math.round(better.kept * 100)}% of ${better.tasks}. ${dearer ? `${name(better.model)} costs about ${usd(better.cost_per_task)} a task against ${usd(g.cost_per_task)}.` : 'It costs no more.'}`,
        saves_usd_week: null,
      },
      spends_more: dearer,
      can_apply: false,
    });
  }
  void TASK_LENGTH_TOKENS;
  return out;
}

/* ---- the service -------------------------------------------------------------------------- */

export type Tier = 'manual' | 'balanced' | 'auto';

/** How a kind is applied and taken back. `token` is whatever apply needs to undo itself. */
export interface Applier {
  apply(p: RetroProposal): Promise<unknown>;
  undo(p: RetroProposal, token: unknown): Promise<void>;
}

/**
 * A setting the pass may turn, as an applier: set it everywhere, and on Undo put back what it was, unless you
 * changed it since (yours wins). `prefs` is a getter because main.ts makes the preferences service later.
 */
export function prefApplier(
  prefs: () => Pick<SettingsService, 'get' | 'put'>,
  path: string,
  to: boolean,
): Applier {
  const put = (value: boolean) =>
    prefs().put(
      'everywhere',
      {
        set: { [path]: value },
        author: { kind: 'automatic', name: 'What I’d change' },
        via: 'retro',
        temporary: false,
      },
      { cookie: true },
    );
  return {
    apply: async () => {
      const before = (await prefs().get('everywhere')).values[path];
      await put(to);
      return { before };
    },
    undo: async (_p, token) => {
      // Changed by you since: yours wins, so there is nothing to put back.
      if ((await prefs().get('everywhere')).values[path] !== to) return;
      const before = (token as { before?: unknown } | null)?.before;
      await put(typeof before === 'boolean' ? before : !to);
    },
  };
}

export interface RetroDeps {
  settings: SettingsStore;
  evidence: () => Promise<RetroEvidence>;
  tier: () => Promise<Tier>;
  enabled?: () => Promise<boolean>;
  appliers: Partial<Record<RetroKind, Applier>>;
  now?: () => number;
}

interface Doc {
  proposals: RetroProposal[];
  remembered: string[];
  passes: string[];
  baseline: Record<string, Metrics>;
  tokens: Record<string, unknown>;
}

const empty = (): Doc => ({ proposals: [], remembered: [], passes: [], baseline: {}, tokens: {} });
const bad = (code: string, title: string, hint: string, status: number) =>
  new AncileError({ code, title, hint, status, errorClass: 'permanent' });

export class Retro {
  private doc: Doc = empty();
  private loaded = false;
  private readonly now: () => number;

  constructor(private readonly deps: RetroDeps) {
    this.now = deps.now ?? Date.now;
  }

  async load(): Promise<void> {
    const raw = await this.deps.settings.get<Partial<Doc>>(RETRO_SETTING).catch(() => undefined);
    this.doc = { ...empty(), ...(raw && typeof raw === 'object' ? raw : {}) };
    this.loaded = true;
  }

  private async ready() {
    if (!this.loaded) await this.load();
  }

  private save() {
    return this.deps.settings.set(RETRO_SETTING, this.doc);
  }

  private weekPasses(): string[] {
    const since = this.now() - 7 * DAY;
    return this.doc.passes.filter((p) => Date.parse(p) > since);
  }

  async view(): Promise<RetroView> {
    await this.ready();
    return {
      enabled: this.deps.enabled ? await this.deps.enabled().catch(() => true) : true,
      tier: await this.deps.tier().catch(() => 'balanced' as Tier),
      last_pass_at: this.doc.passes.at(-1) ?? null,
      passes_this_week: this.weekPasses().length,
      passes_per_week: RETRO_RULES.passesPerWeek,
      proposals: this.doc.proposals.filter(
        (p) => p.state === 'proposed' || p.state === 'applied' || p.state === 'rolled_back',
      ),
      remembered: this.doc.remembered.length,
    };
  }

  /** The weekly pass: judge what was applied, then add new suggestions. At most one a week. */
  async pass(): Promise<RetroView> {
    await this.ready();
    if (this.weekPasses().length >= RETRO_RULES.passesPerWeek)
      throw bad(
        'efficiency.retro_capped',
        'This week’s look back has already run',
        'It runs once a week. Open the card again after a week has passed.',
        429,
      );
    const ev = await this.deps.evidence();
    const now = this.now();
    await this.judge(ev, now);
    const tier = await this.deps.tier().catch(() => 'balanced' as Tier);
    // A put-off or taken-back suggestion comes back only after its month.
    this.doc.proposals = this.doc.proposals.filter(
      (p) =>
        !(
          (p.state === 'dismissed' || p.state === 'undone') &&
          p.hidden_until &&
          Date.parse(p.hidden_until) <= now
        ),
    );
    const open = new Set(this.doc.proposals.map((p) => p.id));
    const fresh = propose(ev).filter((d) => !open.has(d.id) && !this.doc.remembered.includes(d.id));
    const room = Math.max(
      0,
      RETRO_RULES.maxOnCard - this.doc.proposals.filter((p) => p.state === 'proposed').length,
    );
    for (const d of fresh.slice(0, room)) {
      const p: RetroProposal = {
        ...d,
        state: 'proposed',
        ask: tier === 'manual',
        created_at: new Date(now).toISOString(),
        applied_at: null,
        rolled_back_because: null,
        hidden_until: null,
      };
      this.doc.proposals.push(p);
      // Auto applies a safe change with Undo; a change that spends more or has no setting waits for you.
      if (tier === 'auto' && p.can_apply && !p.spends_more)
        await this.applyOne(p, ev, now).catch(() => undefined);
    }
    this.doc.proposals = this.doc.proposals.slice(-20);
    this.doc.passes = [...this.doc.passes, new Date(now).toISOString()].slice(-8);
    await this.save();
    return this.view();
  }

  /** Called on a timer: runs the pass when it is due and the switch is on. Quiet about faults. */
  async tick(): Promise<void> {
    await this.ready();
    if (this.deps.enabled && !(await this.deps.enabled().catch(() => true))) return;
    if (this.weekPasses().length >= RETRO_RULES.passesPerWeek) return;
    try {
      await this.pass();
    } catch (err) {
      log.warn({ err }, 'the weekly look back could not run');
    }
  }

  private async applyOne(p: RetroProposal, ev: RetroEvidence, now: number) {
    const applier = this.deps.appliers[p.kind];
    if (!p.can_apply || !applier)
      throw bad(
        'efficiency.retro_cannot_apply',
        'That suggestion cannot be applied from here',
        'It is advice: there is no setting to change yet. Make the change yourself in Settings or Flows.',
        409,
      );
    const token = await applier.apply(p);
    this.doc.tokens[p.id] = token ?? null;
    this.doc.baseline[p.id] = metricsOf(countable(ev.answers));
    p.state = 'applied';
    p.applied_at = new Date(now).toISOString();
  }

  /** Judge each applied change once enough tasks ran after it; worse means rolled back and remembered. */
  private async judge(ev: RetroEvidence, now: number) {
    for (const p of this.doc.proposals) {
      if (p.state !== 'applied' || !p.applied_at) continue;
      const before = this.doc.baseline[p.id];
      const after = metricsOf(
        countable(ev.answers).filter((r) => r.at && Date.parse(r.at) > Date.parse(p.applied_at as string)),
      );
      if (!before || before.tasks < RETRO_RULES.minTasks || after.tasks < RETRO_RULES.judgeAfterTasks)
        continue;
      const dearer =
        before.cost_per_task > 0 && after.cost_per_task > before.cost_per_task * (1 + RETRO_RULES.worseCost);
      const worse = after.kept < before.kept - RETRO_RULES.worseKeptPoints;
      if (!dearer && !worse) continue;
      const applier = this.deps.appliers[p.kind];
      await applier
        ?.undo(p, this.doc.tokens[p.id])
        .catch((err: unknown) => log.warn({ err }, 'a rolled-back change could not be undone'));
      p.state = 'rolled_back';
      p.rolled_back_because = dearer
        ? `Answers cost more per task (${usd(after.cost_per_task)} against ${usd(before.cost_per_task)}) over ${after.tasks} tasks.`
        : `Fewer answers were kept (${Math.round(after.kept * 100)}% against ${Math.round(before.kept * 100)}%) over ${after.tasks} tasks.`;
      if (!this.doc.remembered.includes(p.id)) this.doc.remembered.push(p.id);
      delete this.doc.tokens[p.id];
      void now;
    }
  }

  async act(a: RetroAction): Promise<RetroView> {
    await this.ready();
    if (a.action === 'run') return this.pass();
    const p = this.doc.proposals.find((x) => x.id === a.id);
    if (!p)
      throw bad(
        'efficiency.retro_not_found',
        'That suggestion is no longer there',
        'Open the card again to see the current ones.',
        404,
      );
    const now = this.now();
    if (a.action === 'accept') {
      if (p.state !== 'proposed')
        throw bad(
          'efficiency.retro_cannot_apply',
          'That suggestion was already answered',
          'Open the card again to see where it stands.',
          409,
        );
      await this.applyOne(p, await this.deps.evidence(), now);
    } else if (a.action === 'dismiss') {
      if (p.state === 'proposed') {
        p.state = 'dismissed';
        p.hidden_until = new Date(now + RETRO_RULES.dismissDays * DAY).toISOString();
      }
    } else if (p.state === 'applied') {
      await this.deps.appliers[p.kind]?.undo(p, this.doc.tokens[p.id]);
      delete this.doc.tokens[p.id];
      p.state = 'undone';
      // Taking it back is an answer: it is not offered again for a month.
      p.hidden_until = new Date(now + RETRO_RULES.dismissDays * DAY).toISOString();
    }
    await this.save();
    return this.view();
  }
}
