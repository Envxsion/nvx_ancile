/**
 * ------------------------------------------------------------------
 *  Title    |  Run worktrees
 *  Ref      |  DESIGN.md §17 · RP2a
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Give each parallel run its own folder: a git worktree
 *           |  on a branch named for the run (a copy for a folder
 *           |  without git), made ready to work in, and, when the run
 *           |  ends, review the diff, merge, keep or discard it.
 *  How      |  An engine asks `acquire` for its working folder when a
 *           |  run starts. A run alone in a project folder gets that
 *           |  folder, as before. A run that would share it with
 *           |  another live run, or that was started as parallel, gets
 *           |  a worktree under <data>/worktrees (never inside the
 *           |  project) from the current head. Which runs are live is
 *           |  asked of `runState`, never remembered, so a run that
 *           |  ended in any way frees its folder. When a run is over,
 *           |  the first read of its card saves what it left as a
 *           |  commit on its branch (run, engine and model trailers):
 *           |  Interrupted when it did not finish, with everything
 *           |  kept. Merge uses RP1a's preview and merge; Discard
 *           |  refuses while there is work in no other branch.
 *  Note     |  A worktree is a separate folder, not a sandbox. The
 *           |  setup command goes through the gate on its real
 *           |  arguments; an ask waits for the person's click. Any
 *           |  failure to make a separate folder falls back to the
 *           |  shared one with a notice, never to a failed run.
 *           |  TODO(phase-5): the operation lock between the person
 *           |  and an agent (RP1), a Job Object kill order (C1).
 * ------------------------------------------------------------------
 */

import { mkdir, realpath, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import type {
  WorktreeAction,
  WorktreeActionResult,
  WorktreeCard,
  WorktreeChanges,
  WorktreeConfig,
  WorktreeLayout,
  WorktreeMergePreview,
  WorktreeReview,
} from '@nvx/contracts';
import { logFor } from '../obs/logger';
import * as card from './card';
import { type CopyDeps, continueInCopy, offersFor, type SharedFolder } from './copyon';
import * as extras from './extras';
import * as gw from './gitwork';
import * as lifecycle from './lifecycle';
import {
  exists,
  fold,
  newDefaultId,
  plainDependencyDirs,
  runShell,
  SETUP_NONE,
  shortOf,
  slugOf,
  TIDY_AFTER_DAYS,
} from './names';
import * as ops from './ops';
import { type Claim, commitFor, exclusiveBusy, giveResources, plan as planLayout } from './place';
import type { Proposal } from './propose';
import { bringAcross, ignoredDependencyDirs, readConfig, relativeInside, removeLinks } from './ready';
import { copyTree, TooBig } from './snapshot';
import { WorktreeStore } from './store';
import { strayFolders, tidyWorktrees } from './tidy';
import { worktreeErrors as E, type RunState, type WorktreeRecord } from './types';
import { watchOnce } from './watch';

const log = logFor('worktrees');

/** How long a copy made for a thread's next turn waits for that turn. */
const RESERVED_MS = 24 * 3_600_000;

export interface SetupGateCall {
  command: string;
  cwd: string;
  runId: string;
  notebookId: string | null;
  /** The person pressed Run setup: an ask is answered, a refusal stands. */
  confirmed: boolean;
}

export interface WorktreeDeps {
  dataDir: string;
  /** Which runs are working right now. Asked each time; never remembered here. */
  runState(runId: string): Promise<RunState>;
  /** permissions/decide on the command's real text and folder. */
  gate(c: SetupGateCall): Promise<{ outcome: 'allow' | 'ask' | 'deny'; reason?: string }>;
  /** Runs the setup command (after the gate allowed it). */
  runCommand?(c: { command: string; cwd: string }): Promise<{ code: number; output: string }>;
  /** A checkpoint of a folder in the undo store, before a snapshot is taken or merged back. */
  checkpoint?(c: { runId: string; folder: string; engine: string; model: string | null }): Promise<void>;
  /** The model a run answered with, when it is not known at the start. */
  modelOf?(runId: string): Promise<string | null>;
  now?(): number;
  newId?(): string;
  /** How long a merged or kept worktree's folder stays before the daily pass tidies it. */
  tidyAfterDays?: number;
  /** How long a run the run store does not know yet still counts as live (default one minute). */
  graceMs?: number;
  /** How often a run that waits looks again, and how long it waits (defaults 1 s and 10 minutes). */
  pollMs?: number;
  waitMs?: number;
  /** Is this port free on this computer? (default: not asked) */
  portFree?(port: number): Promise<boolean>;
  /** Stop a run where it is (Pause this run): its work is kept. */
  pauseRun?(runId: string): Promise<unknown>;
  /** The test commands a run ran itself, when the project's list names none. */
  ranChecks?(runId: string): Promise<string[]>;
  /** Continue in a copy (RP2c): the handoff pack builder and Claude Code's folder. Bound after start-up by the wiring. */
  copy?: CopyDeps;
  /** Has this run (or its thread) read anything from outside? Then nothing is proposed from what it touched. */
  tainted?(runId: string): Promise<boolean>;
  /** RP2c: stop what NVX Ancile started in a folder before it is removed (default: guard/strays.ts). */
  stopProcesses?(folder: string): Promise<{ stopped: number; left: number }>;
  /** Remove a folder and everything in it (default `rm -r` with retries); a test makes it fail the way Windows does. */
  removeTree?(dir: string): Promise<void>;
  /** How long a run that was asked to stop has to do so before Continue in a copy gives up (default 10 s). */
  stopMs?: number;
}

export interface AcquireRequest {
  runId: string;
  engine: string;
  model?: string | null;
  projectDir: string;
  /** Words for the branch name: the first line of the prompt, or a title. */
  slug?: string;
  /** The person started this run as a parallel one. */
  parallel?: boolean;
  /** The engine cannot move (Claude Code resumes a session by its folder): hold the folder, never split. */
  inPlaceOnly?: boolean;
  /** Files the run names (from the person's words or its plan): they decide split, stack or serial. */
  names?: string[];
  /** The person's own choice of layout; `after` is the run it is about. */
  layout?: 'split' | 'stacked' | 'serial';
  after?: string;
  /** Set by acquire itself after a wait. */
  waited?: boolean;
  notebookId?: string | null;
  /** The thread the run belongs to: a copy reserved for it is taken up here, and a bound session's offer is kept for it (RP2c). */
  threadId?: string | null;
  /** The engine resumes a session by its folder (Claude Code): when the folder is shared it is offered a copy. */
  bound?: boolean;
}

export interface Acquired {
  folder: string;
  mode: 'in_place' | 'worktree' | 'snapshot';
  worktree_id: string | null;
  /** How it was placed next to the other runs (when there were others). */
  layout?: WorktreeLayout;
  /** Said to the person when the run did not get what was asked (a folder gone, a copy too big). */
  notice: string | null;
}

export class WorktreeService {
  readonly store: WorktreeStore;
  /** The project folders a run holds in place, by repository root (or folder, without git). */
  readonly claims = new Map<string, Claim>();
  /** Where each run with a worktree works, for the gate (read at every tool call, so kept in memory). */
  readonly runFolders = new Map<string, string>();
  /** Each worktree folder's own variables, for a child process that is started in it. */
  readonly folderEnvs = new Map<string, Record<string, string>>();
  private loaded = false;
  /** Bound sessions that share a folder with a live run, by run: what Continue in a copy is offered for (RP2c). */
  readonly offers = new Map<string, SharedFolder>();
  copy: CopyDeps | null;
  private chain: Promise<unknown> = Promise.resolve();
  private readonly locks = new Map<string, Promise<unknown>>();

  constructor(readonly deps: WorktreeDeps) {
    this.store = new WorktreeStore(deps.dataDir);
    this.copy = deps.copy ?? null;
  }

  now(): number {
    return this.deps.now?.() ?? Date.now();
  }
  iso(): string {
    return new Date(this.now()).toISOString();
  }
  get scratch(): string {
    return join(this.store.root, 'scratch');
  }

  get emptyHooks(): string {
    return join(this.store.root, 'no-hooks');
  }

  /** A run an engine has asked a folder for may not be in the run store yet: it counts as live for a minute. */
  private inGrace(since: number): boolean {
    return this.now() - since < (this.deps.graceMs ?? 60_000);
  }

  async isLive(runId: string, since: number): Promise<boolean> {
    const st = await this.deps.runState(runId);
    return st === 'live' || (st === 'unknown' && this.inGrace(since));
  }

  /** One acquire at a time, so two runs starting together cannot both take the folder. */
  serial<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.chain.then(fn, fn);
    this.chain = next.catch(() => undefined);
    return next;
  }

  /** One operation on a record at a time (a card read and a click at once). */
  async exclusive<T>(id: string, fn: () => Promise<T>): Promise<T> {
    const prev = this.locks.get(id) ?? Promise.resolve();
    const next = prev.then(fn, fn);
    const tail = next.catch(() => undefined);
    this.locks.set(id, tail);
    try {
      return await next;
    } finally {
      if (this.locks.get(id) === tail) this.locks.delete(id);
    }
  }

  /* ---- when ------------------------------------------------------------------------------------ */

  async acquire(req: AcquireRequest): Promise<Acquired> {
    const first = await this.serial(() => this.acquireNow(req));
    if (!('wait' in first)) return first;
    // It waits outside the lock, so the others are not held up; then it asks again, once.
    await this.waitFor(first.wait);
    const again = (await this.serial(() => this.acquireNow({ ...req, waited: true }))) as Acquired;
    return again.layout ? again : { ...again, layout: first.layout };
  }

  /** Until a run is no longer live (or the wait is over). */
  private async waitFor(runId: string): Promise<void> {
    const until = this.now() + (this.deps.waitMs ?? 10 * 60_000);
    while (this.now() < until && (await this.isLive(runId, 0)))
      await new Promise((r) => setTimeout(r, this.deps.pollMs ?? 1_000));
  }

  /** The folder is held in place by this run, with the files it names and the exclusive things it needs. */
  private claim(key: string, req: AcquireRequest, folder: string, locks: string[]): void {
    this.claims.set(key, { runId: req.runId, folder, at: this.now(), names: req.names ?? [], locks });
  }

  private async acquireNow(
    req: AcquireRequest,
  ): Promise<Acquired | { wait: string; layout: WorktreeLayout }> {
    const projectDir = resolve(req.projectDir);
    const mine = (await this.store.forRun(req.runId)).find((r) => r.state === 'active' && !r.dir_removed);
    if (mine && (await exists(mine.folder))) {
      // The run came back (retried, or resumed after a review): its folder is its own again.
      if (mine.end !== null) {
        mine.end = null;
        mine.ended_at = null;
        await this.store.put(mine);
      }
      this.runFolders.set(mine.run_id, mine.folder);
      return { folder: mine.folder, mode: mine.mode, worktree_id: mine.id, notice: null };
    }
    for (const c of this.claims.values())
      if (c.runId === req.runId)
        return { folder: c.folder, mode: 'in_place', worktree_id: null, notice: null };
    const taken = await lifecycle.adopt(this, req, projectDir);
    if (taken) return taken;
    if (!(await exists(projectDir)))
      return {
        folder: projectDir,
        mode: 'in_place',
        worktree_id: null,
        notice: `The folder ${projectDir} is not there. If it is on a drive that is disconnected, reconnect it.`,
      };

    const found = await gw.rootAndHead(projectDir); // the head is read once for a run's start
    const root = found?.root ?? null;
    const key = fold(root ?? projectDir);
    const held = this.claims.get(key);
    let shared = false;
    if (held && held.runId !== req.runId) {
      if (await this.isLive(held.runId, held.at)) shared = true;
      else this.claims.delete(key);
    }
    const cfg = (await readConfig(root ?? projectDir)).config;
    const busy = req.waited ? null : await exclusiveBusy(this, cfg.resources.exclusive, req.runId);
    if (busy)
      return {
        wait: busy.holder,
        layout: {
          kind: 'serial',
          on: busy.holder,
          why: `It needs ${busy.name}, which another run is using, so it waits.`,
        },
      };
    const placed =
      root && (shared || req.parallel) && !req.inPlaceOnly
        ? await planLayout(this, root, key, req, commitFor(this))
        : null;
    if (placed?.layout.kind === 'serial' && !req.waited && !req.parallel && placed.layout.on)
      return { wait: placed.layout.on, layout: placed.layout };
    if (req.inPlaceOnly || (!shared && !req.parallel) || (placed?.layout.kind === 'serial' && !shared)) {
      if (!shared) this.claim(key, req, projectDir, cfg.resources.exclusive);
      else if (req.bound && req.threadId && held)
        this.offers.set(req.runId, {
          run_id: req.runId,
          thread_id: req.threadId,
          engine: req.engine,
          folder: projectDir,
          ...(req.slug && { slug: req.slug }),
          other_run: held.runId,
          at: this.now(),
        });
      return {
        folder: projectDir,
        mode: 'in_place',
        worktree_id: null,
        notice: shared
          ? 'This session is bound to its folder, so it shares it with another run that is working there.'
          : null,
        ...(placed && { layout: placed.layout }),
      };
    }
    try {
      return root
        ? await this.makeWorktree(req, projectDir, root, placed, found?.head)
        : await this.makeSnapshot(req, projectDir);
    } catch (err) {
      const why =
        err instanceof TooBig ? 'it is too large to copy' : err instanceof Error ? err.message : 'unknown';
      log.warn(
        { run_id: req.runId, err: why },
        'a separate folder could not be made; sharing the project folder',
      );
      if (!shared) this.claim(key, req, projectDir, []);
      return {
        folder: projectDir,
        mode: 'in_place',
        worktree_id: null,
        notice: `A separate folder could not be made (${why.slice(0, 120)}), so this run shares the project folder.`,
      };
    }
  }

  /** Continue in a copy (lifecycle.ts): a folder made for a thread's next turn, held for it. */
  reserve(offer: SharedFolder, seam: string): Promise<WorktreeRecord> {
    return lifecycle.reserve(this, offer, seam);
  }

  async discardReserved(rec: WorktreeRecord): Promise<void> {
    return this.exclusive(rec.id, async () => ops.discard(this, await this.must(rec.id), true));
  }

  /** The offers for a run that are still true. */
  sharedOffers(runId: string) {
    return offersFor(this, runId);
  }

  /** Continue in a copy: see copyon.ts. */
  async continueInCopy(runId: string) {
    const done = await continueInCopy(this, runId);
    return { card: await this.card(done.id), seam: done.seam };
  }

  /** The repository root of a folder, only when the repository has a commit to start from. */
  async gitRoot(dir: string): Promise<string | null> {
    return (await gw.rootAndHead(dir))?.root ?? null;
  }

  private base(req: AcquireRequest, projectDir: string, mode: 'worktree' | 'snapshot'): WorktreeRecord {
    const id = (this.deps.newId ?? newDefaultId)();
    return {
      id,
      run_id: req.runId,
      engine: req.engine,
      model: req.model ?? null,
      mode,
      branch: null,
      base_branch: null,
      base_sha: null,
      repo_root: null,
      project_dir: projectDir,
      rel: '',
      dir: join(this.store.root, `${shortOf(req.runId)}-${id.slice(3, 7)}`),
      folder: '',
      links: [],
      notes: [],
      setup: SETUP_NONE,
      state: 'active',
      end: null,
      created_at: this.iso(),
      ended_at: null,
      decided_at: null,
      dir_removed: false,
      manifest: null,
      discarded_tip: null,
      notebook_id: req.notebookId ?? null,
      layout: { kind: 'split', on: null, why: 'It has its own folder.' },
      names: req.names ?? [],
      env: {},
      locks: [],
      overlaps: [],
      queue: null,
      checks: [],
    };
  }

  async makeWorktree(
    req: AcquireRequest,
    projectDir: string,
    root: string,
    placed: { layout: WorktreeLayout; from: string | null } | null,
    known?: { sha: string; branch: string | null },
  ): Promise<Acquired> {
    const head = known ?? (await gw.headOf(root));
    if (!head) throw new Error('the project has no commit yet');
    const rec = this.base(req, projectDir, 'worktree');
    rec.repo_root = root;
    rec.base_sha = placed?.from ?? head.sha;
    rec.base_branch = head.branch;
    if (placed)
      rec.layout =
        placed.layout.kind === 'serial'
          ? {
              kind: 'split',
              on: null,
              why: 'The run it waited for was still working, so it has its own folder.',
            }
          : placed.layout;
    rec.rel = relativeInside(root, await realpath(projectDir).catch(() => projectDir)) ?? '';
    rec.branch = await gw.uniqueBranch(root, `ancile/${shortOf(req.runId)}-${slugOf(req.slug)}`);
    await mkdir(this.store.root, { recursive: true });
    await gw.addWorktree(root, rec.dir, rec.branch, rec.base_sha);
    rec.folder = rec.rel ? join(rec.dir, ...rec.rel.split('/')) : rec.dir;
    await this.store.put(rec);
    try {
      // Read beside the status below rather than after it (each git call is a process start); awaited in order.
      const ignored = ignoredDependencyDirs(root);
      ignored.catch(() => undefined);
      const dirty = await gw.g(root, ['status', '--porcelain', '--untracked-files=no'], {
        timeoutMs: 30_000,
      });
      if (dirty.code === 0 && dirty.stdout.trim())
        rec.notes.push(
          'Started from your last commit. Changes you have not committed are not in this folder.',
        );
      if (await exists(join(rec.dir, '.gitmodules')))
        rec.notes.push(
          'This project has submodules. They are not set up in this folder: add "git submodule update --init" as its setup command.',
        );
      // The list checked in with the project; else the one in the project folder (a list the person just said yes to).
      const checkedIn = await exists(join(rec.dir, '.ancile', 'worktree.json'));
      const { config, problem } = await readConfig(checkedIn ? rec.dir : root);
      if (problem) rec.notes.push(problem);
      const across = await bringAcross(root, rec.dir, config, await ignored);
      rec.notes.push(...across.notes);
      rec.links = across.links;
      await this.giveOwn(rec, config);
      await this.store.put(rec);
      if (config.setup) await this.runSetup(rec, config.setup, false);
    } catch (err) {
      rec.notes.push(`Getting the folder ready stopped early: ${(err as Error).message.slice(0, 120)}`);
    }
    await this.store.put(rec);
    this.runFolders.set(rec.run_id, rec.folder);
    return { folder: rec.folder, mode: 'worktree', worktree_id: rec.id, notice: null, layout: rec.layout };
  }

  /** What this run gets of its own (ports, names, folders), the exclusive things it holds, and its checks. */
  private async giveOwn(rec: WorktreeRecord, config: WorktreeConfig): Promise<void> {
    const got = await giveResources(this, config.resources, rec, this.store.root);
    rec.env = got.env;
    if (Object.keys(got.env).length) this.folderEnvs.set(fold(rec.folder), got.env);
    rec.notes.push(...got.notes);
    if (Object.keys(got.env).length) rec.notes.push(`Gave it ${Object.keys(got.env).join(', ')} of its own`);
    rec.locks = config.resources.exclusive;
    rec.checks = config.checks;
  }

  async makeSnapshot(req: AcquireRequest, projectDir: string): Promise<Acquired> {
    const rec = this.base(req, projectDir, 'snapshot');
    await mkdir(this.store.root, { recursive: true });
    // The undo store keeps the original as it is now, so a merge back can be undone with one click.
    await this.deps.checkpoint?.({
      runId: req.runId,
      folder: projectDir,
      engine: req.engine,
      model: req.model ?? null,
    });
    try {
      rec.manifest = await copyTree(projectDir, rec.dir);
    } catch (err) {
      await rm(rec.dir, { recursive: true, force: true }).catch(() => undefined);
      throw err;
    }
    rec.folder = rec.dir;
    rec.notes.push('This folder has no git, so the run works on a copy. Merge copies its changes back.');
    const { config, problem } = await readConfig(projectDir);
    if (problem) rec.notes.push(problem);
    const across = await bringAcross(projectDir, rec.dir, config, await plainDependencyDirs(projectDir));
    rec.notes.push(...across.notes);
    rec.links = across.links;
    await this.giveOwn(rec, config);
    await this.store.put(rec);
    if (config.setup) await this.runSetup(rec, config.setup, false);
    await this.store.put(rec);
    this.runFolders.set(rec.run_id, rec.folder);
    return { folder: rec.folder, mode: 'snapshot', worktree_id: rec.id, notice: null };
  }

  /** The setup command, through the gate on its real text and folder. An ask waits for the person's click. */
  private async runSetup(rec: WorktreeRecord, command: string, confirmed: boolean): Promise<void> {
    const answer = await this.deps.gate({
      command,
      cwd: rec.folder,
      runId: rec.run_id,
      notebookId: rec.notebook_id,
      confirmed,
    });
    if (answer.outcome === 'deny') {
      rec.setup = {
        ...SETUP_NONE,
        state: 'refused',
        command,
        reason: answer.reason ?? 'The gate refused it.',
      };
      return;
    }
    if (answer.outcome === 'ask' && !confirmed) {
      rec.setup = { ...SETUP_NONE, state: 'needs_approval', command, reason: 'It needs your yes first.' };
      return;
    }
    const done = await (this.deps.runCommand ?? runShell)({ command, cwd: rec.folder });
    rec.setup =
      done.code === 0
        ? { ...SETUP_NONE, state: 'done', command, exit_code: 0 }
        : {
            ...SETUP_NONE,
            state: 'failed',
            command,
            exit_code: done.code,
            output_tail: done.output.slice(-1_500),
          };
  }

  /* ---- reading ------------------------------------------------------------------------------- */

  async must(id: string): Promise<WorktreeRecord> {
    const rec = await this.store.get(id);
    if (!rec) throw E.notFound();
    return rec;
  }

  /** The card for a worktree; the first read after its run ended saves what the run left. */
  async card(id: string): Promise<WorktreeCard> {
    return this.exclusive(id, async () => {
      const rec = await this.settle(await this.must(id));
      const [shown, proposal] = await Promise.all([this.toCard(rec), lifecycle.proposalFor(this, rec)]);
      return { ...shown, proposal };
    });
  }

  readonly proposals = new Map<string, { at: number; p: Proposal | null }>();

  /** Cards, newest first; `run` or `project` narrow them. */
  async list(filter: { run?: string; project?: string; limit?: number } = {}): Promise<WorktreeCard[]> {
    const wanted = (await this.store.all())
      .filter(
        (r) =>
          (!filter.run || r.run_id === filter.run) &&
          (!filter.project || fold(r.project_dir) === fold(filter.project)),
      )
      .filter((r) => r.state !== 'discarded' || filter.run)
      .slice(0, filter.limit ?? 50);
    const out: WorktreeCard[] = [];
    for (const r of wanted) out.push(await this.card(r.id));
    return out;
  }

  /** The worktree folder a run works in, or null when it works in the project folder itself. */
  async folderOfRun(runId: string): Promise<string | null> {
    if (!this.loaded) {
      for (const r of await this.store.all()) {
        if (r.state !== 'active' || r.dir_removed || r.end !== null) continue;
        this.runFolders.set(r.run_id, r.folder);
        if (Object.keys(r.env).length) this.folderEnvs.set(fold(r.folder), r.env);
      }
      this.loaded = true;
    }
    return this.runFolders.get(runId) ?? null;
  }

  /** The worktree's root when `folder` is inside a run's own copy of the repository at `repoRoot` (RP2c). */
  async copyOfFolder(folder: string, repoRoot: string): Promise<string | null> {
    const f = fold(folder);
    for (const r of await this.store.all()) {
      if (r.mode !== 'worktree' || r.dir_removed || !r.repo_root) continue;
      if (fold(r.repo_root) !== fold(repoRoot)) continue;
      const d = fold(r.dir);
      if (f === d || f.startsWith(`${d}/`)) return r.dir;
    }
    return null;
  }

  /** A call from this run changes its dependencies: its linked dependency folders become its own first (RP2c). */
  unshareFor(runId: string, call: { action: string; resource: string }): Promise<void> {
    return lifecycle.unshareFor(this, runId, call);
  }

  /** The run's working folder relative to its project folder, as the run record keeps it. */
  async relativeFor(runId: string, absolute: string): Promise<string | null> {
    const rec = (await this.store.forRun(runId)).find((r) => r.state !== 'discarded');
    return rec ? relativeInside(rec.folder, absolute) : null;
  }

  /** Save the work of a run that is over, and notice a merge that was finished by hand. */
  async settle(rec: WorktreeRecord): Promise<WorktreeRecord> {
    if (rec.state === 'discarded') return rec;
    // A copy made for a thread's next turn waits for it (a day), then is an ordinary finished one.
    if (rec.reserved_for) {
      if (this.now() - Date.parse(rec.created_at) < RESERVED_MS) return rec;
      rec.reserved_for = null;
    }
    if (rec.state === 'active' && rec.end === null) {
      const st = await this.deps.runState(rec.run_id);
      if (st === 'live' || (st === 'unknown' && this.inGrace(Date.parse(rec.created_at)))) return rec;
      rec.end = st === 'completed' ? 'finished' : 'interrupted';
      rec.ended_at = this.iso();
      this.runFolders.delete(rec.run_id);
      if (rec.mode === 'worktree' && !rec.dir_removed && (await exists(rec.dir))) {
        rec.model = rec.model ?? (await this.deps.modelOf?.(rec.run_id).catch(() => null)) ?? null;
        const words = (rec.branch ?? '').replace(/^ancile\/[a-z0-9]+-/, '').replace(/-/g, ' ');
        await gw
          .commitWork(
            rec.dir,
            rec.links,
            rec.end === 'interrupted' ? `Interrupted: work in progress (${words})` : `Run work: ${words}`,
            { run: rec.run_id, engine: rec.engine, model: rec.model },
            this.emptyHooks,
          )
          .catch((err: unknown) => {
            rec.notes.push('The run ended, but its changes could not be saved to the branch.');
            log.warn(
              { run_id: rec.run_id, err: String(err).slice(0, 200) },
              'saving the work of a run failed',
            );
          });
      }
      await this.store.put(rec);
    }
    if (
      rec.mode === 'worktree' &&
      rec.branch &&
      rec.repo_root &&
      (rec.state === 'active' || rec.state === 'kept')
    ) {
      const tip = await gw.tipOf(rec.repo_root, rec.branch);
      if (
        tip &&
        rec.base_sha &&
        // The count first: a branch with no commits of its own skips the merged question (one to three git calls).
        (await gw.countBetween(rec.repo_root, rec.base_sha, tip)) > 0 &&
        (await this.isMerged(rec, tip))
      ) {
        rec.state = 'merged';
        rec.decided_at = this.iso();
        await this.store.put(rec);
      }
    }
    return rec;
  }

  private isMerged(rec: WorktreeRecord, tip: string): Promise<boolean> {
    return card.isMerged(rec, tip);
  }

  changesOf(rec: WorktreeRecord): Promise<WorktreeChanges | null> {
    return card.changesOf(rec);
  }

  snapshotOverlap(rec: WorktreeRecord, mine: string[]): Promise<string[]> {
    return card.snapshotOverlap(rec, mine);
  }

  private toCard(rec: WorktreeRecord): Promise<WorktreeCard> {
    return card.toCard(rec);
  }

  /* ---- what the card's buttons do ----------------------------------------------------------- */

  async act(id: string, action: WorktreeAction): Promise<WorktreeActionResult> {
    return this.exclusive(id, async () => {
      let rec = await this.settle(await this.must(id));
      if (
        !['review', 'setup', 'pause', 'stack', 'confirm', 'list'].includes(action.op) &&
        rec.end === null &&
        (await this.isLive(rec.run_id, Date.parse(rec.created_at)))
      )
        throw E.running();
      switch (action.op) {
        case 'review':
          return { card: await this.toCard(rec), review: await this.review(rec) };
        case 'keep':
          if (rec.state === 'active') {
            rec.state = 'kept';
            rec.decided_at = this.iso();
            await this.store.put(rec);
          }
          return { card: await this.toCard(rec) };
        case 'setup': {
          const command = rec.setup.command;
          if (!command || rec.setup.state === 'none') throw E.noSetup();
          if (!(await exists(rec.folder))) throw E.gone(rec.folder);
          await this.runSetup(rec, command, true);
          await this.store.put(rec);
          return { card: await this.toCard(rec) };
        }
        case 'merge': {
          const merge = await this.merge(rec, action.acknowledge_overlap === true, action.into);
          rec = await this.must(id);
          return { card: await this.toCard(rec), merge };
        }
        case 'discard':
          await this.discard(rec, action.confirm_unmerged === true);
          return { card: await this.toCard(await this.must(id)) };
        case 'list':
          await lifecycle.answerList(this, rec, action.choice, action.config);
          return { card: { ...(await this.toCard(rec)), proposal: await lifecycle.proposalFor(this, rec) } };
        case 'pause':
        case 'stack':
        case 'queue':
        case 'confirm':
          await extras.run(this, rec, action);
          return { card: await this.toCard(await this.must(id)) };
      }
    });
  }

  review(rec: WorktreeRecord): Promise<WorktreeReview> {
    return ops.review(this, rec);
  }

  mergePreview(id: string, into?: string): Promise<WorktreeMergePreview> {
    return ops.mergePreview(this, id, into);
  }

  private merge(rec: WorktreeRecord, acknowledge: boolean, into?: string) {
    return ops.merge(this, rec, acknowledge, into);
  }

  private discard(rec: WorktreeRecord, confirm: boolean): Promise<void> {
    return ops.discard(this, rec, confirm);
  }

  /** Take the folder away (lifecycle.ts): what was started in it is stopped first; files still held finish later. */
  removeFolder(rec: WorktreeRecord): Promise<void> {
    return lifecycle.removeFolder(this, rec);
  }

  /** Look for overlaps between live runs (watch.ts); the wiring calls it every so often. */
  watch(): Promise<number> {
    return watchOnce(this);
  }

  /** The variables a run's commands get, by the folder the run works in (read when an engine's process starts). */
  envForFolder(folder: string): Record<string, string> {
    const f = fold(folder);
    for (const [dir, env] of this.folderEnvs) if (f === dir || f.startsWith(`${dir}/`)) return env;
    return {};
  }

  /** The variables a run's commands get: its port, name and folders. */
  async envOf(runId: string): Promise<Record<string, string>> {
    return (await this.store.forRun(runId)).find((r) => r.state === 'active')?.env ?? {};
  }

  /** The daily pass (see tidy.ts). */
  tidy(): Promise<{ removed: number; kept: number }> {
    const days = (this.deps.tidyAfterDays ?? TIDY_AFTER_DAYS) * 86_400_000;
    return tidyWorktrees(
      {
        store: this.store,
        now: () => this.now(),
        iso: () => this.iso(),
        settle: (r) => this.settle(r),
        changes: (r) => this.changesOf(r),
        removeFolder: (r) => this.removeFolder(r),
        finishBranch: (r) => lifecycle.finishBranch(this, r),
      },
      days,
    );
  }

  /** Folders in the store that no record owns. */
  strays(): Promise<string[]> {
    return strayFolders(this.store);
  }
}
