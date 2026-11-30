/**
 * ------------------------------------------------------------------
 *  Title    |  Automations runner
 *  Ref      |  DESIGN.md §13.6, config/automations.yaml · ROADMAP Phase 5
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  The quiet work on a schedule (clean-up, memory backup,
 *           |  stale-source checks, model statistics) and the
 *           |  automations you make yourself, with a record a person
 *           |  can read: last run, how long, what went wrong, when
 *           |  next. Run now, edit, reset and switch off from Admin.
 *  How      |  config/automations.yaml lists the built-in jobs and is
 *           |  their default; core.automations keeps their state and
 *           |  any schedule or setting changed in Admin (customised),
 *           |  which wins over the file until Reset to default. Your
 *           |  own automations live in the same table (origin 'user')
 *           |  and run through the same tick, lease and history. A
 *           |  tick every 30 s runs whatever is due, one job at a
 *           |  time, each under a lease row update so two Cores never
 *           |  run the same job twice. A built-in that is not set up
 *           |  (memory backup with no remote) is not run at all and
 *           |  reads as off; Admin says what to do. Jobs without a
 *           |  schedule are event-driven (after a turn, on ingest):
 *           |  switched and set here, run by the features they serve,
 *           |  which read both through BuiltinSettings (settings.ts).
 *           |  A linked job keeps its switch and settings in the
 *           |  feature's own store (memory capture's mode), so there
 *           |  is only ever one of each.
 * ------------------------------------------------------------------
 */

import type {
  AutomationOption,
  AutomationOutcome,
  AutomationTrigger,
  AutomationView,
  ComingUpItem,
  UserAutomationKind,
} from '@nvx/contracts';
import { localZone, runsBetween } from '@nvx/contracts';
import type { Sql } from 'postgres';
import { ulid } from 'ulid';
import { type OwnerAction, requireOwnerAction } from '../http/owner';
import { logFor } from '../obs/logger';
import { withSpan } from '../obs/spans';
import { cronWords, nextRun, parseCron } from './cron';
import { redactRemote } from './jobs';

const log = logFor('automations');

type JobPatch = { enabled?: boolean; cron?: string; config?: Record<string, unknown>; title?: string };

/** What a refusal says when code inside Core, not the person, asks for one of these changes (SC3a). */
export const AUTOMATION_OWNER = 'Automations can only be created, changed or removed by you.';

export interface JobSpec {
  enabled: boolean;
  cron?: string | undefined;
  config: Record<string, unknown>;
}

export interface JobResult {
  status: 'succeeded' | 'skipped';
  /** RL1c: how the firing ended in the run ledger (sent, busy, unchanged, skipped). Default: sent, or skipped. */
  outcome?: AutomationOutcome;
  /** What the run did, in a sentence. */
  detail?: string;
  /** Where to see it in the Cockpit (a thread, a notebook). */
  href?: string;
  /** AU1: what the automation remembers for its next run; replaces what it had. */
  state?: Record<string, unknown>;
  /** AU1: settings the run learned (the thread it made), merged into your own automation's config. */
  config?: Record<string, unknown>;
}

/**
 * A job found that the notebook or flow it works on is gone. The automation is paused with that
 * reason, once, instead of failing at every run until someone notices.
 */
export class TargetGone extends Error {
  readonly pauses = true;
  /** What it was paused for ("notebook:<id>"), so bringing that back can start it again (NB2). */
  constructor(
    message: string,
    readonly target: string | null = null,
  ) {
    super(message);
  }
}

export interface JobContext {
  id: string;
  title: string;
  /** AU1: what the last run left for this one (empty the first time). */
  state?: Record<string, unknown>;
  /** SD1: set when the run is late: the time it was due. The runner says so on the card. */
  late?: { due_at: string } | null;
  /** RL1c: this firing's parent run in the run ledger (null when it is not recorded). */
  run_id?: string | null;
  /** RL1c: the chat turn this firing started is the parent run's child, so its cost rolls up to it. */
  link?: (childRunId: string) => Promise<void>;
  event?: { event: string; notebook_id: string | null; count: number } | null;
}

export type JobHandler = (
  config: Record<string, unknown>,
  signal: AbortSignal,
  ctx: JobContext,
) => Promise<JobResult>;

/** Why a built-in job cannot run yet, and what to do about it. */
export interface SetupNeeded {
  title: string;
  hint: string;
}

/** A built-in whose switch and settings live in its feature's own store. */
export interface LinkedJob {
  read(): Promise<{ enabled: boolean; config: Record<string, unknown> }>;
  write(p: { enabled?: boolean; config?: Record<string, unknown> }): Promise<void>;
}

export interface RunnerExtras {
  /** Handlers for your own automations, by kind. */
  userHandlers?: Partial<Record<UserAutomationKind, JobHandler>>;
  /** Built-in jobs that may need setting up first: null when ready. */
  setup?: Record<string, () => SetupNeeded | null>;
  /** The settings of each built-in job that can be changed from Admin. */
  options?: Record<string, AutomationOption[]>;
  /** Built-ins kept in their feature's own store (memory capture). */
  linked?: Record<string, LinkedJob>;
  /** After a job's switch, schedule or settings changed here (BuiltinSettings.refresh). */
  onChange?: (id: string) => void | Promise<void>;
  /** An automation started, finished or was edited: the Cockpit's list asks again (IB1: automation.changed). */
  announce?: (id: string, what: 'run' | 'config') => void;
  /** An automation was paused because what it works on is gone: tell the person (a notice). */
  onPaused?: (a: { id: string; title: string }, reason: string) => void | Promise<void>;
  /**
   * True while your own scheduled automations should wait (the desktop window
   * is hidden to the tray and Pro's background mode is off). They stay due and
   * run on the first tick after it turns false. Built-in housekeeping (backups,
   * clean-up) never waits.
   */
  hold?: () => boolean;
  /**
   * C2: true while this computer is short of memory or disk and this job can wait (guard/). Built-in housekeeping
   * waits too, unlike `hold`: a job that waits stays due and runs on the first look after the level ends, never
   * once per miss. Every wait is a line in the guard's ledger.
   */
  wait?: (job: { id: string; title: string; kind: 'backup' | 'automation' }) => boolean;
  /**
   * RF1c: when a scheduled automation of yours marked to wait should wait for a provider's off-peak hours: the time
   * (ms) it may run, or null to run now. Only schedules ask; Run now never does. The job stays due and runs on the
   * first look after that time, once (efficiency/offpeak.ts).
   */
  offPeak?: (job: {
    id: string;
    origin: 'builtin' | 'user';
    config: Record<string, unknown>;
    dueAt: number;
  }) => number | null | Promise<number | null>;
  /**
   * RL1b: where "held until Resume" is kept, so a restart does not let automations run again by itself.
   * Without it the hold lasts until Core restarts (tests).
   */
  heldStore?: { read(): Promise<boolean>; write(held: boolean): Promise<void> };
  /** The zone schedules are read in; the computer's own unless a test says otherwise. */
  zone?: string;
  /** RL1c: where each firing of your own automations is recorded as a parent run (the run ledger). */
  firings?: FiringRecorder;
}

/** RL1c: the run ledger as the runner sees it. A fault never stops an automation. */
export interface FiringRecorder {
  beginFiring(f: { automationId: string; trigger: AutomationTrigger }): Promise<string | null>;
  endFiring(runId: string, outcome: AutomationOutcome, errorCode?: string | null): Promise<void>;
  link(childRunId: string, parentRunId: string): Promise<void>;
}

export interface AutomationRow {
  id: string;
  kind: string;
  origin: 'builtin' | 'user';
  title: string | null;
  cron: string | null;
  config: Record<string, unknown>;
  enabled: boolean;
  customised: boolean;
  last_run_at: string | null;
  last_status: AutomationView['last_status'];
  last_error: string | null;
  last_detail: string | null;
  last_href: string | null;
  last_duration_ms: number | null;
  next_run_at: string | null;
  runs: number;
  /** What a job that found its target gone was paused for ("notebook:<id>"); cleared when it is started again. */
  paused_for: string | null;
  /** AU1: what the automation remembers between runs. */
  state: Record<string, unknown>;
}

export interface NewUserAutomation {
  id: string;
  kind: UserAutomationKind;
  title: string;
  cron: string | null;
  config: Record<string, unknown>;
  enabled: boolean;
  next_run_at: string | null;
}

export type RowPatch = Partial<
  Pick<
    AutomationRow,
    | 'enabled'
    | 'cron'
    | 'config'
    | 'title'
    | 'customised'
    | 'next_run_at'
    | 'last_run_at'
    | 'last_status'
    | 'last_error'
    | 'last_detail'
    | 'last_href'
    | 'last_duration_ms'
    | 'runs'
    | 'paused_for'
    | 'state'
  >
>;

export interface AutomationStore {
  /** Make sure each built-in job has a row; on/off choices and Admin changes are kept. */
  ensure(
    jobs: { id: string; cron: string | null; config: Record<string, unknown>; enabled: boolean }[],
  ): Promise<void>;
  list(): Promise<AutomationRow[]>;
  create(a: NewUserAutomation): Promise<void>;
  /** Your own automations only; built-ins cannot be removed. */
  remove(id: string): Promise<boolean>;
  /** Claim a due job: true only for the one caller that moved its next run on. */
  claim(id: string, dueAt: string | null, next: string | null): Promise<boolean>;
  patch(id: string, p: RowPatch): Promise<void>;
}

/** Plain-language names for the jobs in automations.yaml. */
export const CATALOGUE: Record<string, { title: string; description: string }> = {
  auto_title: {
    title: 'Name new threads',
    description: 'Names a new thread from your first message. A name you give it always wins.',
  },
  auto_tag_sources: { title: 'Tag sources', description: 'Adds topic tags to a source when it is read.' },
  stale_sources: {
    title: 'Check links for changes',
    description: 'Looks again at web sources and suggests a refetch when the page changed.',
  },
  draft_autosave: {
    title: 'Save drafts',
    description:
      'Keeps what you are writing in NVX Ancile too, so another window finds it. This device always keeps it.',
  },
  cleanup: {
    title: 'Clean up old records',
    description: 'Drops log lines, spans and run events past their keep-for time.',
  },
  memory_backup: {
    title: 'Back up memory',
    description: 'Pushes your memory files to a git remote you choose. Off until one is set.',
  },
  duplicate_sources: {
    title: 'Spot duplicate sources',
    description: 'Notices when the same document is added twice and offers to merge.',
  },
  chunk_context: {
    title: 'Situate passages',
    description:
      'A small model on this computer writes a line saying where each passage sits in its document, so search finds it better. Runs only when nothing else is, and never for more passages a day than you allow.',
  },
  branch_suggestions: {
    title: 'Suggest a branch',
    description: 'Offers to branch when a conversation changes topic. Never branches by itself.',
  },
  context_overflow_warn: {
    title: 'Watch the context window',
    description: 'Warns as a thread fills its context window and compacts it before it overflows.',
  },
  tidy_storage: {
    title: 'Tidy storage',
    description:
      'When nothing has been running for a while, backs up the database, removes duplicate chunks and identical old versions of sources, and vacuums. Off until you switch it on.',
  },
  memory_capture: {
    title: 'Learn from corrections',
    description: 'Turns corrections and fixed failures into memory, asking first when unsure.',
  },
};

/** What each kind of your own automation does, for its card. */
export const USER_KINDS: Record<UserAutomationKind, string> = {
  ask_model: 'Asks a model and keeps the answer in a new thread.',
  run_flow: 'Sends a message through a flow and keeps the answer in a new thread.',
  recheck_sources: "Checks a notebook's web sources for changes.",
  notify: 'Sends you a reminder.',
  webhook: 'Sends a small message to a web address you chose.',
  append_note: 'Adds a line to a note in a notebook.',
  export: 'Exports a notebook to your exports folder.',
};

/** Stale-link checks and backups are named in "Coming up" apart from other automations. */
const STALE_JOBS = new Set(['stale_sources']);
const BACKUP_JOBS = new Set(['memory_backup', 'tidy_storage']);

const isUserKind = (k: string): k is UserAutomationKind => k in USER_KINDS;

/** A run this much past its time was missed: the computer was asleep or NVX Ancile was closed (SD1). */
export const LATE_MS = 3 * 60_000;
/** While your own schedules are held (the window is hidden), look again this often. */
const HELD_RECHECK_MS = 30_000;
/** How many automations may run at once. */
export const MAX_CONCURRENT = 3;

export class AutomationRunner {
  private timer: NodeJS.Timeout | null = null;
  private running = new Set<string>();
  private stopped = true;
  private armGen = 0;
  private nextDue: number | null = null;
  private maxSleep = 30 * 60_000;
  private readonly zoneName: string;

  constructor(
    private readonly jobs: Record<string, JobSpec>,
    private readonly handlers: Record<string, JobHandler>,
    private readonly store: AutomationStore,
    private readonly now: () => Date = () => new Date(),
    private readonly extras: RunnerExtras = {},
  ) {
    this.zoneName = extras.zone ?? localZone();
  }

  /**
   * Make sure every job has a row and a next run, then sleep until the earliest one is due. Nothing
   * is polled: with nothing scheduled there is no timer at all, and a change to a schedule wakes the
   * sleeper to look again. `maxSleepMs` only bounds one sleep, so a computer that slept wakes the
   * scheduler on time; a wake that finds nothing due costs no database work.
   */
  async start(maxSleepMs = 30 * 60_000): Promise<void> {
    await this.store.ensure(
      Object.entries(this.jobs).map(([id, j]) => ({
        id,
        cron: j.cron ?? null,
        config: j.config,
        enabled: j.enabled,
      })),
    );
    // Any job without a next run gets one.
    for (const row of await this.store.list()) {
      if (!row.cron || row.next_run_at) continue;
      await this.store.patch(row.id, { next_run_at: this.nextFor(row.cron) });
    }
    this.maxSleep = maxSleepMs;
    this.stopped = false;
    this.stopHold = (await this.extras.heldStore?.read().catch(() => false)) ?? false;
    await this.rearm();
  }

  /* ---- RL1b: Stop everything holds your own automations until Resume ------- */

  private stopHold = false;

  /** True while Stop everything is holding your own automations. Built-in housekeeping never waits. */
  get heldByStop(): boolean {
    return this.stopHold;
  }

  /** Your own automations that are running this second (Stop everything counts them; their turns are runs). */
  get runningYours(): number {
    return [...this.running].filter((id) => !Object.hasOwn(this.jobs, id)).length;
  }

  /**
   * Hold (Stop everything) or release (Resume) your own automations. They keep their schedules and are
   * simply not started; a run that came due while held starts on the first look after Resume, once.
   */
  async hold(on: boolean): Promise<void> {
    this.stopHold = on;
    await this.extras.heldStore?.write(on);
    this.extras.announce?.('*', 'config');
    if (!on && !this.stopped) await this.rearm();
  }

  /** C2: should the guard hold this job back now? */
  private guardWaits(row: AutomationRow): boolean {
    if (!this.extras.wait) return false;
    try {
      return this.extras.wait({
        id: row.id,
        title: row.title ?? CATALOGUE[row.id]?.title ?? row.id,
        kind: /backup/i.test(row.id) ? 'backup' : 'automation',
      });
    } catch {
      return false;
    }
  }

  private holding(): boolean {
    return this.stopHold || (this.extras.hold?.() ?? false);
  }

  stop(): void {
    this.stopped = true;
    this.armGen++;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  /** The zone schedules are read in. */
  get zone(): string {
    return this.zoneName;
  }

  /** Look at every schedule again and sleep until the earliest run. */
  private async rearm(): Promise<void> {
    if (this.stopped) return;
    const gen = ++this.armGen;
    const now = this.now().getTime();
    let due: number | null = null;
    let held = false;
    for (const row of await this.store.list()) {
      if (!this.visible(row) || !row.enabled || !row.cron || !row.next_run_at) continue;
      if (this.setupFor(row)) continue;
      const t = Date.parse(row.next_run_at);
      // RF1c: waiting for off-peak hours: sleep until they begin (the one time this job is looked at before then).
      const until = t <= now ? await this.offPeakUntil(row, t) : null;
      if (until !== null) {
        due = due === null ? until : Math.min(due, until);
        continue;
      }
      if ((row.origin === 'user' && t <= now && this.holding()) || (t <= now && this.guardWaits(row))) {
        held = true;
        continue;
      }
      due = due === null ? t : Math.min(due, t);
    }
    if (gen !== this.armGen || this.stopped) return;
    // A due job that is being held (the window is hidden) is looked at again soon; it is the only polling there is.
    this.nextDue = held ? now + HELD_RECHECK_MS : due;
    this.sleepUntil(this.nextDue);
  }

  private sleepUntil(due: number | null): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    if (due === null || this.stopped) return;
    const started = this.now().getTime();
    const wait = Math.min(Math.max(due - started, 50), this.maxSleep);
    const expected = started + wait;
    const timer = setTimeout(() => void this.wake(expected), wait);
    timer.unref?.();
    this.timer = timer;
  }

  private async wake(expected: number): Promise<void> {
    this.timer = null;
    if (this.stopped) return;
    const now = this.now().getTime();
    // Due, or the clock moved a long way while asleep (a closed laptop): look at the schedules.
    if ((this.nextDue !== null && now >= this.nextDue) || now - expected > LATE_MS) {
      // Claimed, not awaited: a slow run must not keep the scheduler from sleeping to the next one.
      await this.dispatchDue().catch((err: unknown) => log.error({ err }, 'automation tick failed'));
      await this.rearm().catch((err: unknown) => log.error({ err }, 'automations could not look ahead'));
      return;
    }
    this.sleepUntil(this.nextDue);
  }

  private nextFor(cron: string, after = this.now()): string | null {
    try {
      return nextRun(parseCron(cron), after, this.zoneName)?.toISOString() ?? null;
    } catch (err) {
      log.warn({ err, cron }, 'an automation schedule could not be read');
      return null;
    }
  }

  /** Why this job cannot run yet, or null. Only built-ins need setting up. */
  setupFor(row: Pick<AutomationRow, 'id' | 'origin'>): SetupNeeded | null {
    if (row.origin !== 'builtin') return null;
    return this.extras.setup?.[row.id]?.() ?? null;
  }

  /** A built-in job's defaults from automations.yaml (undefined for your own). */
  builtin(id: string): JobSpec | undefined {
    return Object.hasOwn(this.jobs, id) ? this.jobs[id] : undefined;
  }

  private visible(r: AutomationRow): boolean {
    return r.origin === 'user' ? isUserKind(r.kind) : Object.hasOwn(this.jobs, r.id);
  }

  /** A linked job's switch and settings, read from its feature. */
  private async withLinked(r: AutomationRow): Promise<AutomationRow> {
    const link = r.origin === 'builtin' ? this.extras.linked?.[r.id] : undefined;
    if (!link) return r;
    const now = await link.read().catch(() => null);
    return now ? { ...r, enabled: now.enabled, config: { ...r.config, ...now.config } } : r;
  }

  private toView(r: AutomationRow): AutomationView {
    const user = r.origin === 'user';
    const setup = this.setupFor(r);
    return {
      id: r.id,
      title: user ? (r.title ?? 'Automation') : (CATALOGUE[r.id]?.title ?? r.id.replace(/_/g, ' ')),
      description: user
        ? (USER_KINDS[r.kind as UserAutomationKind] ?? '')
        : (CATALOGUE[r.id]?.description ?? ''),
      origin: r.origin,
      kind: r.kind,
      trigger: r.cron ? 'schedule' : 'event',
      cron: r.cron,
      schedule_words: r.cron ? cronWords(r.cron) : null,
      default_cron: user ? null : (this.jobs[r.id]?.cron ?? null),
      customised: !user && r.customised,
      config: r.config,
      options: user ? [] : (this.extras.options?.[r.id] ?? []),
      setup,
      // A job that cannot run is off, whatever its switch says, until it is set up.
      enabled: r.enabled && !setup,
      last_run_at: r.last_run_at,
      last_status: this.running.has(r.id) ? 'running' : r.last_status,
      last_error: r.last_error,
      last_detail: r.last_detail,
      last_href: r.last_href,
      last_duration_ms: r.last_duration_ms,
      next_run_at: r.enabled && !setup ? r.next_run_at : null,
      runs: r.runs,
    };
  }

  async views(): Promise<AutomationView[]> {
    const rows = await Promise.all(
      (await this.store.list()).filter((r) => this.visible(r)).map((r) => this.withLinked(r)),
    );
    const order = (v: AutomationView) => (v.origin === 'user' ? 0 : v.trigger === 'schedule' ? 1 : 2);
    return rows
      .map((r) => this.toView(r))
      .sort((a, b) => order(a) - order(b) || a.title.localeCompare(b.title));
  }

  /**
   * SD1: what is due between `from` and `until`, for "Coming up": every switched-on scheduled job
   * that is set up, with its next runs. Stale checks and backups are told apart by their id.
   */
  async upcoming(from: Date, until: Date): Promise<ComingUpItem[]> {
    const out: ComingUpItem[] = [];
    const held = this.holding();
    for (const raw of await this.store.list()) {
      if (!this.visible(raw)) continue;
      const row = await this.withLinked(raw);
      if (!row.enabled || !row.cron || this.setupFor(row)) continue;
      let runs: Date[];
      try {
        runs = runsBetween(row.cron, this.zoneName, new Date(from.getTime() - 1), until, { limit: 500 });
      } catch {
        continue;
      }
      // A run that is due and waiting (held, or about to start) comes first.
      const overdue = !!row.next_run_at && Date.parse(row.next_run_at) <= from.getTime();
      if (overdue) runs.unshift(from);
      if (!runs.length) continue;
      const user = row.origin === 'user';
      const view = this.toView(row);
      const source: ComingUpItem['source'] = user
        ? 'automation'
        : STALE_JOBS.has(row.id)
          ? 'stale_check'
          : BACKUP_JOBS.has(row.id)
            ? 'backup'
            : 'automation';
      out.push({
        id: row.id,
        source,
        title: view.title,
        words: cronWords(row.cron),
        at: (runs[0] as Date).toISOString(),
        later: runs.slice(1, 4).map((d) => d.toISOString()),
        count: runs.length,
        zone: this.zoneName,
        href: '/settings/extensions#automations',
        note:
          user && this.stopHold && overdue
            ? 'Held: it runs after you press Resume.'
            : user && held && overdue
              ? 'Waiting: it runs when the window opens.'
              : overdue
                ? 'Due now.'
                : null,
      });
    }
    return out.sort((a, b) => Date.parse(a.at) - Date.parse(b.at) || a.title.localeCompare(b.title));
  }

  async view(id: string): Promise<AutomationView | undefined> {
    const row = await this.row(id);
    return row ? this.toView(await this.withLinked(row)) : undefined;
  }

  private async row(id: string): Promise<AutomationRow | undefined> {
    return (await this.store.list()).find((r) => r.id === id && this.visible(r));
  }

  async setEnabled(id: string, enabled: boolean, owner: OwnerAction): Promise<boolean> {
    requireOwnerAction(owner, AUTOMATION_OWNER);
    return this.applyEdit(id, { enabled });
  }

  /**
   * Change a job: on/off, schedule, settings, name. A new schedule or
   * switching on moves the next run to the schedule's next slot. The
   * caller checks what is allowed (routes.ts); this only applies it.
   */
  async edit(id: string, p: JobPatch, owner: OwnerAction): Promise<boolean> {
    requireOwnerAction(owner, AUTOMATION_OWNER);
    return this.applyEdit(id, p);
  }

  /** The same change, made by Core itself for a reason of its own (a restored notebook): never reachable from outside. */
  private async applyEdit(id: string, p: JobPatch): Promise<boolean> {
    const row = await this.row(id);
    if (!row) return false;
    const link = row.origin === 'builtin' ? this.extras.linked?.[id] : undefined;
    if (link) {
      // One store for a linked job: its feature's own.
      await link.write({
        ...(p.enabled !== undefined && { enabled: p.enabled }),
        ...(p.config !== undefined && { config: p.config }),
      });
      await this.changed(id);
      return true;
    }
    const cron = p.cron ?? row.cron;
    const enabled = p.enabled ?? row.enabled;
    const rescheduled = p.cron !== undefined && p.cron !== row.cron;
    const switchedOn = p.enabled === true && !row.enabled;
    const patch: RowPatch = {};
    if (p.enabled !== undefined) patch.enabled = p.enabled;
    if (p.cron !== undefined) patch.cron = p.cron;
    if (p.config !== undefined) patch.config = p.config;
    if (p.title !== undefined && row.origin === 'user') patch.title = p.title;
    if (row.origin === 'builtin' && (p.cron !== undefined || p.config !== undefined)) {
      const spec = this.jobs[id];
      const sameCron = (p.cron ?? row.cron) === (spec?.cron ?? null);
      const sameConfig = sameJson(p.config ?? row.config, spec?.config ?? {});
      patch.customised = !(sameCron && sameConfig);
    }
    if (cron && enabled && (rescheduled || switchedOn)) patch.next_run_at = this.nextFor(cron);
    await this.store.patch(id, patch);
    await this.changed(id);
    return true;
  }

  private async changed(id: string): Promise<void> {
    this.extras.announce?.(id, 'config');
    // A new schedule, or a switch, moves the next wake-up.
    void this.rearm().catch((err: unknown) => log.warn({ err }, 'automations could not look ahead'));
    try {
      await this.extras.onChange?.(id);
    } catch (err) {
      log.warn({ err, automation: id }, 'a change to an automation was saved but not passed on yet');
    }
  }

  /**
   * What an automation was paused for has come back (a restored notebook): start those again, on
   * their schedule, with the old reason cleared. Returns how many.
   */
  async resumeFor(target: string): Promise<number> {
    let n = 0;
    for (const row of await this.store.list()) {
      if (row.paused_for !== target || !this.visible(row)) continue;
      await this.applyEdit(row.id, { enabled: true });
      await this.store.patch(row.id, { paused_for: null, last_error: null });
      n++;
    }
    return n;
  }

  /** Put a built-in job's schedule and settings back to automations.yaml. On/off is kept. */
  async reset(id: string, owner: OwnerAction): Promise<boolean> {
    requireOwnerAction(owner, AUTOMATION_OWNER);
    const row = await this.row(id);
    const spec = this.jobs[id];
    if (row?.origin !== 'builtin' || !spec) return false;
    const cron = spec.cron ?? null;
    const link = this.extras.linked?.[id];
    if (link) await link.write({ config: spec.config });
    await this.store.patch(id, {
      cron,
      config: spec.config,
      customised: false,
      next_run_at: cron ? this.nextFor(cron) : null,
    });
    await this.changed(id);
    return true;
  }

  async create(
    a: {
      kind: UserAutomationKind;
      title: string;
      cron: string | null;
      config: Record<string, unknown>;
      enabled: boolean;
    },
    owner: OwnerAction,
  ): Promise<AutomationView> {
    requireOwnerAction(owner, AUTOMATION_OWNER);
    const id = `aut_${ulid()}`;
    await this.store.create({ id, ...a, next_run_at: a.cron ? this.nextFor(a.cron) : null });
    const v = await this.view(id);
    if (!v) throw new Error('the new automation was not saved');
    void this.rearm().catch((err: unknown) => log.warn({ err }, 'automations could not look ahead'));
    log.info({ automation: id, kind: a.kind }, 'automation created');
    return v;
  }

  async remove(id: string, owner: OwnerAction): Promise<boolean> {
    requireOwnerAction(owner, AUTOMATION_OWNER);
    const row = await this.row(id);
    if (row?.origin !== 'user') return false;
    const removed = await this.store.remove(id);
    void this.rearm().catch((err: unknown) => log.warn({ err }, 'automations could not look ahead'));
    return removed;
  }

  /**
   * Claim every due job and start it, at most MAX_CONCURRENT at a time, never the same job twice at once
   * (a run that comes due while the last is still going is skipped, and the schedule moves on). Returns
   * when each has been claimed, not when each has finished, so one slow job never delays another.
   */
  /** Jobs that waited for off-peak hours and have not run yet. */
  private readonly offPeakHeld = new Set<string>();

  /** RF1c: the time a due job may run when it waits for off-peak hours, or null to run now. A fault runs it now. */
  private async offPeakUntil(row: AutomationRow, dueAt: number): Promise<number | null> {
    if (!this.extras.offPeak || row.origin !== 'user') return null;
    try {
      const until = await this.extras.offPeak({ id: row.id, origin: row.origin, config: row.config, dueAt });
      return until !== null && until > this.now().getTime() ? until : null;
    } catch {
      return null;
    }
  }

  private async dispatchDue(): Promise<Promise<unknown>[]> {
    const now = this.now();
    const started: Promise<unknown>[] = [];
    for (const row of await this.store.list()) {
      if (!this.visible(row)) continue;
      if (!row.enabled || !row.cron || !row.next_run_at || Date.parse(row.next_run_at) > now.getTime())
        continue;
      if (row.origin === 'user' && this.holding()) continue;
      if (this.setupFor(row)) continue;
      if (this.guardWaits(row)) continue;
      // RF1c: a job marked to wait stays due (unclaimed) until the provider's off-peak hours begin.
      if ((await this.offPeakUntil(row, Date.parse(row.next_run_at))) !== null) {
        this.offPeakHeld.add(row.id);
        continue;
      }
      const next = this.nextFor(row.cron, now);
      if (!(await this.store.claim(row.id, row.next_run_at, next))) continue;
      if (this.running.has(row.id)) continue;
      // Missed while the computer slept or NVX Ancile was closed: it runs once now, never once per miss. A job that
      // waited on purpose for off-peak hours was not missed, so it carries no late note.
      const waited = this.offPeakHeld.delete(row.id);
      const late =
        !waited && now.getTime() - Date.parse(row.next_run_at) > LATE_MS ? { due_at: row.next_run_at } : null;
      this.running.add(row.id);
      started.push(
        this.limited(() => this.execute(row, late, late ? 'late' : 'schedule')).catch((err: unknown) =>
          log.error({ err }, 'automation run failed'),
        ),
      );
    }
    return started;
  }

  private slots = 0;
  private readonly waiting: (() => void)[] = [];

  /** A place among the MAX_CONCURRENT; a finished run hands its place to the next waiting one. */
  private async limited<T>(fn: () => Promise<T>): Promise<T> {
    if (this.slots >= MAX_CONCURRENT) await new Promise<void>((r) => this.waiting.push(r));
    else this.slots++;
    try {
      return await fn();
    } finally {
      const next = this.waiting.shift();
      if (next) next();
      else this.slots--;
    }
  }

  /** Run every due job once and wait for them. Jobs that are not set up wait, unrun. */
  async tick(): Promise<void> {
    await Promise.all(await this.dispatchDue());
  }

  /** Run one job now (Admin's Run now); scheduled or not, unless it is running or not set up. */
  async runNow(id: string): Promise<AutomationRow['last_status'] | 'unknown' | 'busy' | 'not_set_up'> {
    const row = await this.row(id);
    if (!row) return 'unknown';
    if (this.running.has(id)) return 'busy';
    if (this.setupFor(row)) return 'not_set_up';
    return this.execute(row, null, 'run_now');
  }

  async fire(id: string, event: NonNullable<JobContext['event']>) {
    const row = await this.row(id);
    if (!row) return 'unknown';
    if (!row.enabled || row.origin !== 'user' || this.stopHold || this.extras.hold?.()) return 'off';
    if (this.running.has(id)) return 'busy';
    if (this.setupFor(row)) return 'not_set_up';
    const day = this.now().toISOString().slice(0, 10);
    const prev = (row.state?._ev ?? {}) as { day?: string; n?: number };
    const status = await this.execute(row, null, 'event', event);
    const after = await this.row(id);
    const n = (prev.day === day ? (prev.n ?? 0) : 0) + 1;
    if (after) await this.store.patch(id, { state: { ...(after.state ?? {}), _ev: { day, n } } });
    return status;
  }

  rows = (): Promise<AutomationRow[]> => this.store.list();

  private handlerFor(row: AutomationRow): JobHandler | undefined {
    if (row.origin === 'user') return isUserKind(row.kind) ? this.extras.userHandlers?.[row.kind] : undefined;
    return this.handlers[row.id];
  }

  private lateNote(due: string): string {
    const t = new Date(due).toLocaleTimeString('en-GB', {
      hour: '2-digit',
      minute: '2-digit',
      timeZone: this.zoneName,
    });
    return `Due at ${t} while the computer was off or asleep, so it ran once now.`;
  }

  private async execute(
    row: AutomationRow,
    late: { due_at: string } | null,
    trigger: AutomationTrigger,
    event: JobContext['event'] = null,
  ): Promise<AutomationRow['last_status']> {
    const handler = this.handlerFor(row);
    const started = performance.now();
    const title = row.title ?? CATALOGUE[row.id]?.title ?? row.id;
    this.running.add(row.id);
    this.extras.announce?.(row.id, 'run');
    // RL1c: your own automations get a parent run per firing, even one that starts nothing. Built-in housekeeping
    // is not a run of anything the person asked for and is not recorded. A held automation never reaches here.
    const rec = row.origin === 'user' ? this.extras.firings : undefined;
    const parent = rec ? await rec.beginFiring({ automationId: row.id, trigger }).catch(() => null) : null;
    const end = (outcome: AutomationOutcome, code: string | null = null) =>
      parent && rec ? rec.endFiring(parent, outcome, code).catch(() => undefined) : undefined;
    try {
      const result: JobResult = handler
        ? await withSpan(`automation ${row.kind}`, 'internal', { automation: row.id }, () =>
            handler(row.config, AbortSignal.timeout(10 * 60_000), {
              id: row.id,
              title,
              state: row.state ?? {},
              late,
              event,
              run_id: parent,
              ...(parent &&
                rec && { link: (child: string) => rec.link(child, parent).catch(() => undefined) }),
            }),
          )
        : {
            status: 'skipped',
            detail:
              row.origin === 'user'
                ? 'This kind of automation is not available here.'
                : 'Runs on events, not on a schedule.',
          };
      const ms = Math.round(performance.now() - started);
      const detail = late
        ? [result.detail, this.lateNote(late.due_at)].filter(Boolean).join(' ')
        : (result.detail ?? null);
      await this.store.patch(row.id, {
        last_run_at: this.now().toISOString(),
        last_status: result.status,
        last_error: result.status === 'skipped' ? (detail ?? null) : null,
        last_detail: detail,
        last_href: result.href ?? null,
        last_duration_ms: ms,
        runs: row.runs + 1,
        ...(result.state && { state: result.state }),
        ...(result.config && row.origin === 'user' && { config: { ...row.config, ...result.config } }),
      });
      await end(result.outcome ?? (result.status === 'succeeded' ? 'sent' : 'skipped'));
      // The detail can quote a prompt or a title you wrote; the log keeps only what ran.
      log.info(
        { automation: row.id, kind: row.kind, status: result.status, ms },
        `automation ${row.kind} ${result.status}`,
      );
      return result.status;
    } catch (err) {
      const ms = Math.round(performance.now() - started);
      if (err instanceof TargetGone) {
        await this.store.patch(row.id, {
          enabled: false,
          next_run_at: null,
          last_run_at: this.now().toISOString(),
          last_status: 'skipped',
          last_error: err.message,
          last_detail: null,
          last_href: null,
          last_duration_ms: ms,
          runs: row.runs + 1,
          paused_for: err.target,
        });
        await end('skipped');
        log.warn(
          { automation: row.id, kind: row.kind },
          `automation ${row.kind} paused: what it works on is gone`,
        );
        try {
          await this.extras.onPaused?.({ id: row.id, title }, err.message);
        } catch (e) {
          log.warn(
            { err: e instanceof Error ? e.message : String(e) },
            'could not tell the person an automation was paused',
          );
        }
        return 'skipped';
      }
      // What failed is shown in Admin: no remote's or link's credentials in it.
      const message = redactRemote(err instanceof Error ? err.message : String(err));
      await this.store.patch(row.id, {
        last_run_at: this.now().toISOString(),
        last_status: 'failed',
        last_error: message,
        last_detail: null,
        last_href: null,
        last_duration_ms: ms,
        runs: row.runs + 1,
      });
      await end('failed', 'automation.failed');
      // The log gets the same redacted words as Admin: an error can quote a remote, token and all.
      log.error({ automation: row.id, kind: row.kind, error: message }, `automation ${row.kind} failed`);
      return 'failed';
    } finally {
      this.running.delete(row.id);
      this.extras.announce?.(row.id, 'run');
    }
  }
}

function sameJson(a: unknown, b: unknown): boolean {
  const norm = (v: unknown): unknown =>
    v && typeof v === 'object' && !Array.isArray(v)
      ? Object.fromEntries(
          Object.entries(v as Record<string, unknown>)
            .sort(([x], [y]) => x.localeCompare(y))
            .map(([k, x]) => [k, norm(x)]),
        )
      : v;
  return JSON.stringify(norm(a)) === JSON.stringify(norm(b));
}

/* ---- Stores ------------------------------------------------------------------- */

const blank = {
  last_run_at: null,
  last_status: null,
  last_error: null,
  last_detail: null,
  last_href: null,
  last_duration_ms: null,
  runs: 0,
  paused_for: null,
  state: {},
} as const;

export class MemoryAutomationStore implements AutomationStore {
  rows = new Map<string, AutomationRow>();
  async ensure(
    jobs: { id: string; cron: string | null; config: Record<string, unknown>; enabled: boolean }[],
  ) {
    for (const j of jobs) {
      const prev = this.rows.get(j.id);
      const keep = prev?.customised === true;
      const cron = keep ? (prev?.cron ?? null) : j.cron;
      this.rows.set(j.id, {
        ...blank,
        ...prev,
        id: j.id,
        kind: j.id,
        origin: 'builtin',
        title: null,
        cron,
        config: keep ? (prev?.config ?? {}) : j.config,
        enabled: prev?.enabled ?? j.enabled,
        customised: keep,
        next_run_at: prev && prev.cron === cron ? prev.next_run_at : null,
      });
    }
  }
  async list() {
    return [...this.rows.values()].map((r) => ({ ...r }));
  }
  async create(a: NewUserAutomation) {
    this.rows.set(a.id, { ...blank, ...a, origin: 'user', customised: false });
  }
  async remove(id: string) {
    const r = this.rows.get(id);
    if (r?.origin !== 'user') return false;
    return this.rows.delete(id);
  }
  async claim(id: string, dueAt: string | null, next: string | null) {
    const r = this.rows.get(id);
    if (!r || r.next_run_at !== dueAt) return false;
    r.next_run_at = next;
    return true;
  }
  async patch(id: string, p: RowPatch) {
    const r = this.rows.get(id);
    if (r) Object.assign(r, p);
  }
}

interface Row {
  id: string;
  kind: string;
  origin: string | null;
  title: string | null;
  cron: string | null;
  config: Record<string, unknown>;
  enabled: boolean;
  customised: boolean | null;
  last_run_at: Date | null;
  last_status: string | null;
  last_error: { message?: string } | null;
  last_detail: string | null;
  last_href: string | null;
  last_duration_ms: number | null;
  next_run_at: Date | null;
  runs: number;
  paused_for: string | null;
  state: Record<string, unknown> | null;
}

export class PgAutomationStore implements AutomationStore {
  constructor(private readonly sql: Sql) {}

  async ensure(
    jobs: { id: string; cron: string | null; config: Record<string, unknown>; enabled: boolean }[],
  ) {
    for (const j of jobs) {
      // The file is the default: a schedule or setting changed in Admin is kept
      // (customised). A changed schedule needs a fresh next run; on/off is kept.
      await this.sql`
        insert into core.automations (id, kind, origin, cron, config, enabled)
        values (${j.id}, ${j.id}, 'builtin', ${j.cron}, ${this.sql.json(j.config as never)}, ${j.enabled})
        on conflict (id) do update set
          cron = case when core.automations.customised then core.automations.cron else excluded.cron end,
          config = case when core.automations.customised then core.automations.config else excluded.config end,
          next_run_at = case
            when not core.automations.customised and core.automations.cron is distinct from excluded.cron then null
            else core.automations.next_run_at end
        where core.automations.origin = 'builtin'`;
    }
  }

  async list() {
    const rows = await this.sql<Row[]>`select * from core.automations order by created_at, id`;
    return rows.map(
      (r): AutomationRow => ({
        id: r.id,
        kind: r.kind,
        origin: r.origin === 'user' ? 'user' : 'builtin',
        title: r.title ?? null,
        cron: r.cron,
        config: r.config ?? {},
        enabled: r.enabled,
        customised: r.customised === true,
        last_run_at: r.last_run_at?.toISOString() ?? null,
        last_status: (r.last_status as AutomationRow['last_status']) ?? null,
        last_error: r.last_error?.message ?? null,
        last_detail: r.last_detail ?? null,
        last_href: r.last_href ?? null,
        last_duration_ms: r.last_duration_ms,
        next_run_at: r.next_run_at?.toISOString() ?? null,
        runs: r.runs ?? 0,
        paused_for: r.paused_for ?? null,
        state: r.state ?? {},
      }),
    );
  }

  async create(a: NewUserAutomation) {
    await this.sql`
      insert into core.automations (id, kind, origin, title, cron, config, enabled, next_run_at)
      values (${a.id}, ${a.kind}, 'user', ${a.title}, ${a.cron}, ${this.sql.json(a.config as never)},
              ${a.enabled}, ${a.next_run_at})`;
  }

  async remove(id: string) {
    const res = await this.sql`delete from core.automations where id = ${id} and origin = 'user'`;
    return res.count === 1;
  }

  async claim(id: string, dueAt: string | null, next: string | null) {
    const res = await this.sql`
      update core.automations set next_run_at = ${next}
      where id = ${id} and next_run_at is not distinct from ${dueAt}`;
    return res.count === 1;
  }

  async patch(id: string, p: RowPatch) {
    const sql = this.sql;
    const sets = [];
    if (p.enabled !== undefined) sets.push(sql`enabled = ${p.enabled}`);
    if (p.cron !== undefined) sets.push(sql`cron = ${p.cron}`);
    if (p.config !== undefined) sets.push(sql`config = ${sql.json(p.config as never)}`);
    if (p.title !== undefined) sets.push(sql`title = ${p.title}`);
    if (p.customised !== undefined) sets.push(sql`customised = ${p.customised}`);
    if (p.next_run_at !== undefined) sets.push(sql`next_run_at = ${p.next_run_at}`);
    if (p.last_run_at !== undefined) sets.push(sql`last_run_at = ${p.last_run_at}`);
    if (p.last_status !== undefined) sets.push(sql`last_status = ${p.last_status}`);
    if (p.last_error !== undefined)
      sets.push(sql`last_error = ${p.last_error === null ? null : sql.json({ message: p.last_error })}`);
    if (p.last_detail !== undefined) sets.push(sql`last_detail = ${p.last_detail}`);
    if (p.last_href !== undefined) sets.push(sql`last_href = ${p.last_href}`);
    if (p.last_duration_ms !== undefined) sets.push(sql`last_duration_ms = ${p.last_duration_ms}`);
    if (p.runs !== undefined) sets.push(sql`runs = ${p.runs}`);
    if (p.paused_for !== undefined) sets.push(sql`paused_for = ${p.paused_for}`);
    if (p.state !== undefined) sets.push(sql`state = ${sql.json(p.state as never)}`);
    if (!sets.length) return;
    const assignments = sets.reduce((a, b) => sql`${a}, ${b}`);
    await sql`update core.automations set ${assignments} where id = ${id}`;
  }
}
