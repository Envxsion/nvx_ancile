/**
 * ------------------------------------------------------------------
 *  Title    |  Repositories
 *  Ref      |  DESIGN.md §17 · docs/repos.md
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  The git folders NVX Ancile works with: which exist,
 *           |  which notebook or thread each belongs to, what state
 *           |  each is in, and the operations a person (or a tool,
 *           |  after the permission gate) may run on them.
 *  How      |  The list and links live in the settings store (one
 *           |  record, single user). A poll every few seconds reads
 *           |  each repository's status and publishes repo.changed
 *           |  when the branch, ahead/behind or changed count moves;
 *           |  a branch switch made outside NVX Ancile also raises a
 *           |  notification, the way an editor notices `git switch`.
 *  Note     |  Links are kept in memory too, so a tool's permission
 *           |  resource (a synchronous function) can name the repo a
 *           |  thread uses without a database round trip.
 * ------------------------------------------------------------------
 */

import { realpath } from 'node:fs/promises';
import { basename } from 'node:path';
import {
  AncileError,
  type BranchCompare,
  type BranchInfo,
  type CommitInfo,
  type FileHunks,
  type MergePreview,
  type PushCheck,
  type RepoActionRequest,
  type RepoInfo,
  type RepoStatus,
  type RepoSync,
  type StashEntry,
  type UndoCommitInfo,
} from '@nvx/contracts';
import { ulid } from 'ulid';
import type { EventBus } from '../events/bus';
import { isSamePath } from '../files/pathrules';
import { logFor } from '../obs/logger';
import type { SettingsStore } from '../settings';
import { type CompareLimits, compareBranches } from './compare';
import { continueResolution } from './conflicts';
import { RepoExtras } from './extras';
import {
  git,
  type gitVersion,
  lastFetchedAt,
  readBranches,
  readLog,
  readStatus,
  repoRootOf,
  runGit,
  safePath,
  safeRef,
} from './git';
import { abortMerge, finishMerge, mergeInto, previewMerge } from './merge';
import { checkPush, describeFindings } from './prepush';
import { fileHunks, stagePatch } from './staging';
import { applyLeftBehind, leftBehind, switchWithChanges } from './stash';
import { publishRemote, syncAction } from './sync';
import { agentTrailers, withTrailers } from './trailers';
import { type Undone, undoInfo, undoLastCommit } from './undo';

const log = logFor('repos');
export const REPOS_SETTING = 'repos.registry';

export interface RepoRecord {
  id: string;
  name: string;
  root: string;
  created_at: string;
}

/** RP1a: a branch NVX Ancile itself rewrote, which is the only time a force push is offered. */
export interface RewriteRecord {
  op: string;
  at: string;
  /** The branch tip right after the rewrite. */
  sha: string | null;
}

interface Registry {
  repos: RepoRecord[];
  links: { notebook: Record<string, string>; thread: Record<string, string> };
  /** repo id → branch → the rewrite not yet pushed. */
  rewrites?: Record<string, Record<string, RewriteRecord>>;
}

/** What `act` returns: the output, plus what an operation that can stop half way needs to say. */
export interface ActResult {
  ok: true;
  output: string;
  /** A merge that stopped on these files: the repository is mid-merge, Abort is available. */
  conflicts?: string[];
  /** An undone commit: its message goes back to the commit box. */
  undone?: Undone;
}

const EMPTY: Registry = { repos: [], links: { notebook: {}, thread: {} } };

export interface RepoScope {
  threadId?: string | null;
  notebookId?: string | null;
  /** An @repo on the message beats the thread's and notebook's links. */
  repoId?: string | null;
}

const MAX_DIFF = 400 * 1024;

export class RepoService {
  /** RP1bc: what the branch tree and the conflict resolver read from elsewhere, filled by wiring/rp1bc.ts. */
  readonly extras = new RepoExtras();
  private reg: Registry = structuredClone(EMPTY);
  private loaded = false;
  private readonly statuses = new Map<string, { status: RepoStatus | null; error: string | null }>();
  private timer: ReturnType<typeof setInterval> | null = null;
  private polling = false;

  constructor(
    private readonly deps: {
      settings: SettingsStore;
      bus?: EventBus;
      /** How often to look at each repository; 0 turns the watcher off (tests). */
      pollMs?: number;
      /** Tests: pretend to be another git version (the merge preview needs 2.38). */
      gitVersion?: typeof gitVersion;
      /** The size over which a file in a push is flagged (50 MB). A test sets it small. */
      largeFileBytes?: number;
      /** How much patch text the push check reads before it says it read only part. A test sets it small. */
      checkScanBytes?: number;
      /** The model a run answered with, from the run records (RP1a: names it on an agent's commit and in history). */
      modelOfRun?: (runId: string) => Promise<string | null>;
    },
  ) {}

  async load(): Promise<void> {
    const saved = await this.deps.settings.get<Registry>(REPOS_SETTING);
    this.reg = {
      repos: saved?.repos ?? [],
      links: { notebook: saved?.links?.notebook ?? {}, thread: saved?.links?.thread ?? {} },
      rewrites: saved?.rewrites ?? {},
    };
    this.loaded = true;
  }

  private async ensure() {
    if (!this.loaded) await this.load();
  }

  private async save() {
    await this.deps.settings.set(REPOS_SETTING, this.reg);
  }

  start(): void {
    const ms = this.deps.pollMs ?? 5_000;
    if (ms <= 0 || this.timer) return;
    this.timer = setInterval(() => void this.pollAll(), ms);
    this.timer.unref?.();
    void this.pollAll();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  /** Read every repository once; publish what moved. */
  async pollAll(): Promise<void> {
    if (this.polling) return;
    this.polling = true;
    try {
      await this.ensure();
      for (const r of this.reg.repos) await this.refresh(r.id).catch(() => undefined);
    } finally {
      this.polling = false;
    }
  }

  async list(): Promise<RepoInfo[]> {
    await this.ensure();
    return this.reg.repos.map((r) => this.info(r));
  }

  private info(r: RepoRecord): RepoInfo {
    const s = this.statuses.get(r.id);
    return { ...r, status: s?.status ?? null, error: s?.error ?? null };
  }

  /** A repository by id or by name (models are told names). */
  async get(idOrName: string): Promise<RepoRecord> {
    await this.ensure();
    const want = idOrName.trim().toLowerCase();
    const r =
      this.reg.repos.find((x) => x.id === idOrName) ??
      this.reg.repos.find((x) => x.name.toLowerCase() === want);
    if (!r)
      throw new AncileError({
        code: 'repo.not_found',
        title: `There is no repository called ${idOrName.slice(0, 80)}`,
        hint: 'Add the folder in the Repo panel first, or check the name.',
        status: 404,
        errorClass: 'permanent',
      });
    return r;
  }

  async add(path: string, name?: string): Promise<RepoInfo> {
    await this.ensure();
    const root = await repoRootOf(path.trim());
    if (!root)
      throw new AncileError({
        code: 'repo.not_a_repo',
        title: 'That folder is not a git repository',
        hint: 'Choose the folder you cloned (the one with a .git folder), or run `git init` in it first.',
        status: 400,
        errorClass: 'permanent',
        detail: path.slice(0, 300),
      });
    const real = await realpath(root).catch(() => root);
    const existing = this.reg.repos.find((r) => samePath(r.root, real));
    if (existing) return this.info(existing);
    const base = (name?.trim() || basename(real)).slice(0, 80);
    let unique = base;
    for (let i = 2; this.reg.repos.some((r) => r.name.toLowerCase() === unique.toLowerCase()); i++)
      unique = `${base}-${i}`;
    const rec: RepoRecord = {
      id: `repo_${ulid()}`,
      name: unique,
      root: real,
      created_at: new Date().toISOString(),
    };
    this.reg.repos.push(rec);
    await this.save();
    await this.refresh(rec.id, { quiet: true }).catch(() => undefined);
    return this.info(rec);
  }

  async remove(id: string): Promise<void> {
    await this.ensure();
    const r = await this.get(id);
    this.reg.repos = this.reg.repos.filter((x) => x.id !== r.id);
    for (const scope of ['notebook', 'thread'] as const)
      for (const [k, v] of Object.entries(this.reg.links[scope]))
        if (v === r.id) delete this.reg.links[scope][k];
    if (this.reg.rewrites) delete this.reg.rewrites[r.id];
    this.statuses.delete(r.id);
    await this.save();
  }

  async link(scope: 'notebook' | 'thread', ref: string, repoId: string | null): Promise<void> {
    await this.ensure();
    if (repoId === null) delete this.reg.links[scope][ref];
    else this.reg.links[scope][ref] = (await this.get(repoId)).id;
    await this.save();
  }

  /** Whether any repository is registered. */
  hasAny(): boolean {
    return this.reg.repos.length > 0;
  }

  /** The repository a thread works in: its own link, else its notebook's. Synchronous for permission resources. */
  linkedId(scope: RepoScope | undefined): string | null {
    if (!scope) return null;
    if (scope.repoId && this.reg.repos.some((r) => r.id === scope.repoId)) return scope.repoId;
    const t = scope.threadId ? this.reg.links.thread[scope.threadId] : undefined;
    const n = scope.notebookId ? this.reg.links.notebook[scope.notebookId] : undefined;
    const id = t ?? n ?? null;
    return id && this.reg.repos.some((r) => r.id === id) ? id : null;
  }

  async linkedFor(scope: RepoScope): Promise<RepoInfo | null> {
    await this.ensure();
    const id = this.linkedId(scope);
    const r = id ? this.reg.repos.find((x) => x.id === id) : undefined;
    return r ? this.info(r) : null;
  }

  /** The notebooks and threads linked to a repository: a private notebook's repository is never sent to a cloud model. */
  linksOf(id: string): { notebooks: string[]; threads: string[] } {
    const pick = (m: Record<string, string>) =>
      Object.entries(m)
        .filter(([, v]) => v === id)
        .map(([k]) => k);
    return { notebooks: pick(this.reg.links.notebook), threads: pick(this.reg.links.thread) };
  }

  /** Synchronous name lookup for permission resources. */
  nameOf(id: string): string | null {
    return this.reg.repos.find((r) => r.id === id)?.name ?? null;
  }

  /** The repository a tool call means: the one it names, else the thread's linked one. */
  async resolve(named: unknown, scope?: RepoScope): Promise<RepoRecord> {
    if (typeof named === 'string' && named.trim()) return this.get(named);
    await this.ensure();
    const id = this.linkedId(scope);
    if (id) return this.get(id);
    if (this.reg.repos.length === 1) return this.reg.repos[0] as RepoRecord;
    throw new AncileError({
      code: 'repo.not_linked',
      title: 'Which repository?',
      hint:
        this.reg.repos.length === 0
          ? 'Add a repository first: open the Repo panel, or Link a repository in the palette.'
          : `Link this thread to one, or name it: ${this.reg.repos.map((r) => r.name).join(', ')}.`,
      status: 400,
      errorClass: 'permanent',
    });
  }

  /** Synchronous best guess of the repo name a call will act on, for its permission resource. */
  resourceName(named: unknown, scope?: RepoScope): string {
    if (typeof named === 'string' && named.trim()) {
      const want = named.trim().toLowerCase();
      const r = this.reg.repos.find((x) => x.id === named || x.name.toLowerCase() === want);
      return r?.name ?? named.trim();
    }
    const id = this.linkedId(scope);
    if (id) return this.nameOf(id) ?? id;
    if (this.reg.repos.length === 1) return (this.reg.repos[0] as RepoRecord).name;
    return 'unknown';
  }

  async status(id: string): Promise<RepoStatus> {
    const s = await this.refresh(id);
    if (!s) throw this.gone(id);
    return s;
  }

  private gone(id: string): AncileError {
    return new AncileError({
      code: 'repo.unavailable',
      title: 'That repository cannot be read now',
      hint: 'The folder may have moved or been deleted. Remove it and add it again.',
      status: 409,
      errorClass: 'permanent',
      detail: this.statuses.get(id)?.error ?? undefined,
    });
  }

  /** Read status now; publish repo.changed (and a notice on a branch switch) when it moved. */
  async refresh(id: string, opts: { quiet?: boolean } = {}): Promise<RepoStatus | null> {
    const r = await this.get(id);
    const prev = this.statuses.get(r.id)?.status ?? null;
    let next: RepoStatus | null = null;
    try {
      next = await readStatus(r.root);
      this.statuses.set(r.id, { status: next, error: null });
    } catch (err) {
      this.statuses.set(r.id, { status: null, error: (err as Error).message.slice(0, 300) });
      if (prev) log.warn({ repo: r.name, err }, 'repository could not be read');
      return null;
    }
    const moved =
      !prev ||
      prev.branch !== next.branch ||
      prev.ahead !== next.ahead ||
      prev.behind !== next.behind ||
      prev.files.length !== next.files.length ||
      prev.head !== next.head ||
      // A merge that stopped, or was aborted in a terminal, changes what the panel offers (RP1a).
      prev.operation !== next.operation;
    if (moved && !opts.quiet) {
      await this.deps.bus
        ?.publish({
          type: 'repo.changed',
          repo_id: r.id,
          branch: next.branch,
          ...(prev && prev.branch !== next.branch && { previous_branch: prev.branch }),
          ahead: next.ahead,
          behind: next.behind,
          changed: next.files.length,
        })
        .catch(() => undefined);
      if (prev && prev.branch !== next.branch)
        await this.deps.bus
          ?.publish({
            type: 'notification',
            id: `ntf_${ulid()}`,
            level: 'info',
            title: next.branch ? `${r.name} is on ${next.branch} now` : `${r.name} is on a detached commit`,
            body: prev.branch ? `It was on ${prev.branch}.` : undefined,
          })
          .catch(() => undefined);
    }
    return next;
  }

  async log(id: string, limit?: number): Promise<CommitInfo[]> {
    const r = await this.get(id);
    return this.withModels(await readLog(r.root, { ...(limit && { limit }) }));
  }

  /** The model of a run, from the run records; null when they have none (yet) or cannot be read. */
  private async modelOf(run: string): Promise<string | null> {
    return (await this.deps.modelOfRun?.(run).catch(() => null)) ?? null;
  }

  /** An agent's commit whose trailer has no model is filled in from the run record, so History can name it. */
  private async withModels(commits: CommitInfo[]): Promise<CommitInfo[]> {
    const seen = new Map<string, string | null>();
    return Promise.all(
      commits.map(async (c) => {
        const a = c.authorship;
        if (!a?.run || a.model) return c;
        if (!seen.has(a.run)) seen.set(a.run, await this.modelOf(a.run));
        const model = seen.get(a.run) ?? null;
        return model ? { ...c, authorship: { ...a, model } } : c;
      }),
    );
  }

  async branches(id: string): Promise<BranchInfo[]> {
    const r = await this.get(id);
    return readBranches(r.root);
  }

  /** The diff of the work tree (or of what is staged), for one file or all, capped. */
  async diff(
    id: string,
    opts: { path?: string; staged?: boolean } = {},
  ): Promise<{ diff: string; truncated: boolean }> {
    const r = await this.get(id);
    const args = ['diff', '--no-ext-diff', '--no-color'];
    if (opts.staged) args.push('--cached');
    args.push('--');
    if (opts.path) args.push(safePath(opts.path));
    const res = await runGit(r.root, args, { maxBytes: MAX_DIFF, timeoutMs: 20_000 });
    let text = res.stdout;
    // An untracked file has no diff against the index: show it as new.
    if (!text && opts.path && !opts.staged) {
      const s = await this.status(r.id);
      const f = s.files.find((x) => x.path === opts.path && x.staged === '?');
      if (f) {
        const nf = await runGit(
          r.root,
          ['diff', '--no-index', '--no-color', '--', nullDevice(), safePath(f.path)],
          {
            maxBytes: MAX_DIFF,
          },
        );
        text = nf.stdout;
      }
    }
    return { diff: text, truncated: res.truncated };
  }

  /** A short summary of what a commit would contain, for an approval or a suggested message. */
  async stagedSummary(id: string): Promise<{ files: string[]; stat: string }> {
    const r = await this.get(id);
    const stat = await git(r.root, ['diff', '--cached', '--stat', '--no-color'], { timeoutMs: 10_000 });
    const names = await git(r.root, ['diff', '--cached', '--name-only', '-z'], { timeoutMs: 10_000 });
    return { files: names.split('\0').filter(Boolean), stat: stat.trim() };
  }

  /** Run one operation a person chose in the Repo panel, or a tool after its approval. */
  async act(
    id: string,
    req: RepoActionRequest,
    signal?: AbortSignal,
    /** Set when an agent makes the commit through a tool: the trailers name it. A person's commit has none. */
    who?: { run: string | null },
  ): Promise<ActResult> {
    const r = await this.get(id);
    const net = { timeoutMs: 120_000, ...(signal && { signal }) };
    let out = '';
    let extra: Partial<ActResult> = {};
    const stopped = (m: { output: string; conflicts: string[] }) => {
      out = m.output;
      if (m.conflicts.length) extra = { conflicts: m.conflicts };
    };
    switch (req.op) {
      case 'stage':
        out = await git(r.root, ['add', '--', ...req.paths.map(safePath)]);
        break;
      case 'unstage':
        out = await git(r.root, ['restore', '--staged', '--', ...req.paths.map(safePath)]);
        break;
      case 'commit': {
        if (req.all) await git(r.root, ['add', '--all']);
        // The message goes in on stdin: no quoting, no shell, any text. An agent's commit names its run and model.
        const message = who
          ? withTrailers(
              req.message,
              agentTrailers({ run: who.run, model: who.run ? await this.modelOf(who.run) : null }),
            )
          : req.message;
        out = await git(r.root, ['commit', '--file=-', '--cleanup=strip'], { input: message });
        break;
      }
      case 'switch':
        out = await switchWithChanges(r.root, await this.status(r.id), req);
        break;
      case 'stash_apply':
        stopped(await applyLeftBehind(r.root, req.sha));
        break;
      case 'stage_patch':
        out = await stagePatch(r.root, await this.status(r.id), req);
        break;
      case 'pull':
        // Never a surprise merge commit: fast-forward only, and say so when it cannot.
        out = await git(r.root, ['pull', '--ff-only'], net);
        break;
      case 'fetch':
        out = await git(r.root, ['fetch', '--prune'], net);
        break;
      case 'push':
        out = await this.pushNow(
          r.id,
          r.root,
          { setUpstream: req.set_upstream === true, acknowledged: req.acknowledge === true },
          net,
        );
        break;
      case 'sync': {
        const s = await this.status(r.id);
        const plan = syncAction(s, {
          rewritten: !!this.rewriteOf(r.id, s.branch),
          lastFetched: null,
        });
        if (plan.action === 'none')
          throw new AncileError({
            code: 'repo.sync_nothing',
            title: 'There is nothing to sync',
            hint: plan.disabled_reason ?? 'Check the branch and its remote.',
            status: 409,
            errorClass: 'permanent',
          });
        if (plan.action === 'fetch') out = await git(r.root, ['fetch', '--prune'], net);
        else if (plan.action === 'pull') {
          // Behind only: a fast-forward. Both sides moved: a merge, which can stop on conflicts and be aborted.
          if (!plan.merge_pull) out = await git(r.root, ['pull', '--ff-only'], net);
          else {
            const args = ['pull', '--no-rebase', '--no-edit'];
            stopped(await finishMerge(r.root, args, await runGit(r.root, args, net)));
          }
        } else
          out = await this.pushNow(
            r.id,
            r.root,
            { setUpstream: plan.action === 'publish', acknowledged: req.acknowledge === true },
            net,
          );
        break;
      }
      case 'force_push':
        out = await this.forcePushWithLease(r.id, signal, req.acknowledge === true);
        break;
      case 'merge':
        stopped(await mergeInto(r.root, req.branch));
        break;
      case 'merge_abort':
        out = await abortMerge(r.root);
        break;
      case 'merge_continue':
        stopped(await continueResolution(r.root, await this.status(r.id), req.resolutions));
        break;
      case 'undo_commit': {
        const undone = await undoLastCommit(r.root, await this.status(r.id));
        out = `Undid "${undone.subject}". Its changes are back in the folder.`;
        extra = { undone };
        break;
      }
      case 'stash':
        out = await git(r.root, [
          'stash',
          'push',
          '--include-untracked',
          ...(req.message ? ['-m', req.message] : []),
        ]);
        break;
      case 'stash_pop':
        out = await git(r.root, ['stash', 'pop']);
        break;
    }
    await this.refresh(r.id).catch(() => undefined);
    return { ok: true, output: out.trim().slice(0, 4_000), ...extra };
  }

  /** A plain push, or the first push of a branch that has no upstream. Never forces. */
  private async pushNow(
    id: string,
    root: string,
    opts: { setUpstream: boolean; acknowledged: boolean },
    net: { timeoutMs: number; signal?: AbortSignal },
  ): Promise<string> {
    const s = await this.status(id);
    if (!s.branch)
      throw new AncileError({
        code: 'repo.detached',
        title: 'There is no branch to push',
        hint: 'Switch to a branch (or create one) first.',
        status: 409,
        errorClass: 'permanent',
      });
    await this.checkBeforePush(id, s, opts.acknowledged);
    const remote = publishRemote(s) ?? 'origin';
    const args =
      s.upstream && !opts.setUpstream ? ['push'] : ['push', '--set-upstream', remote, safeRef(s.branch)];
    const out = await git(root, args, net);
    await this.clearRewrite(id, s.branch);
    return out;
  }

  /** What the commits a push would send hold: secrets and files over 50 MB, by file, commit and line. */
  async pushCheck(id: string): Promise<PushCheck> {
    const r = await this.get(id);
    return checkPush(r.root, await this.status(r.id), {
      ...(this.deps.largeFileBytes !== undefined && { largeBytes: this.deps.largeFileBytes }),
      ...(this.deps.checkScanBytes !== undefined && { scanBytes: this.deps.checkScanBytes }),
    });
  }

  /** Ask before a push that would send what looks like a secret or a very large file, unless it was seen. */
  private async checkBeforePush(id: string, s: RepoStatus, acknowledged: boolean): Promise<void> {
    if (acknowledged) return;
    const found = await this.pushCheck(id).catch((err) => {
      log.warn({ err }, 'push check failed; pushing without it');
      return null;
    });
    if (!found?.findings.length) return;
    const n = found.findings.length;
    throw new AncileError({
      code: 'repo.push_findings',
      title: `${n === 1 ? 'One thing' : `${n} things`} to check before pushing${s.branch ? ` ${s.branch}` : ''}`,
      hint: 'Look at what was found. Remove it from the commits, or push anyway if it is meant to be shared.',
      status: 409,
      errorClass: 'permanent',
      detail: describeFindings(found.findings),
    });
  }

  /** Note that NVX Ancile rewrote a branch's history, so a force push is offered for it until it is pushed. */
  async recordRewrite(id: string, branch: string, op: string): Promise<void> {
    const r = await this.get(id);
    const head = await runGit(r.root, ['rev-parse', 'HEAD'], { timeoutMs: 5_000 });
    const rewrites = this.reg.rewrites ?? {};
    const mine = rewrites[r.id] ?? {};
    mine[branch] = { op, at: new Date().toISOString(), sha: head.code === 0 ? head.stdout.trim() : null };
    rewrites[r.id] = mine;
    this.reg.rewrites = rewrites;
    await this.save();
  }

  rewriteOf(id: string, branch: string | null): RewriteRecord | null {
    return branch ? (this.reg.rewrites?.[id]?.[branch] ?? null) : null;
  }

  private async clearRewrite(id: string, branch: string): Promise<void> {
    const per = this.reg.rewrites?.[id];
    if (!per?.[branch]) return;
    delete per[branch];
    await this.save();
  }

  /** The single next action of the Sync button, from the repository's state now. */
  async syncOf(id: string): Promise<RepoSync> {
    const r = await this.get(id);
    const s = await this.status(r.id);
    return syncAction(s, {
      rewritten: !!this.rewriteOf(r.id, s.branch),
      lastFetched: await lastFetchedAt(r.root),
    });
  }

  /** One file's hunks and numbered lines, for staging by part or line. */
  async hunks(id: string, path: string, staged: boolean): Promise<FileHunks> {
    const r = await this.get(id);
    return fileHunks(r.root, await this.status(r.id), path, staged);
  }

  /** Two branches compared: commits each way, and the files the head changed since it left the base. */
  async compare(id: string, base: string, head: string, limits?: CompareLimits): Promise<BranchCompare> {
    return compareBranches((await this.get(id)).root, base, head, limits);
  }

  /** Changes left on a branch when the person switched away (the current branch by default), newest first. */
  async leftBehind(id: string, branch?: string): Promise<StashEntry[]> {
    const r = await this.get(id);
    return leftBehind(r.root, branch ?? (await this.status(r.id)).branch);
  }

  /** Whether the top commit can be undone (it is on this computer alone), and if not, why. */
  async undoInfo(id: string): Promise<UndoCommitInfo> {
    const r = await this.get(id);
    return undoInfo(r.root, await this.status(r.id));
  }

  /** The files a merge of `branch` into the current branch would conflict on, before anything is touched. */
  async mergePreview(id: string, branch: string): Promise<MergePreview> {
    const r = await this.get(id);
    const s = await this.status(r.id);
    return previewMerge(r.root, s.branch, branch, this.deps.gitVersion);
  }

  /**
   * Push with --force-with-lease. Offered only after NVX Ancile itself rewrote the branch and it has diverged
   * from the remote (a rewrite is recorded when Ancile does one); anything else is refused, whoever asks.
   */
  async forcePushWithLease(id: string, signal?: AbortSignal, acknowledged = false): Promise<string> {
    const r = await this.get(id);
    const s = await this.status(r.id);
    if (!s.branch || !s.upstream)
      throw new AncileError({
        code: 'repo.detached',
        title: 'There is no tracked branch to push',
        hint: 'Push it normally first, so it has an upstream.',
        status: 409,
        errorClass: 'permanent',
      });
    const plan = syncAction(s, { rewritten: !!this.rewriteOf(r.id, s.branch), lastFetched: null });
    if (!plan.force.available)
      throw new AncileError({
        code: 'repo.force_not_offered',
        title: 'A force push is not offered for this branch',
        hint: plan.force.reason ?? 'Pull the remote commits in, then push.',
        status: 409,
        errorClass: 'permanent',
      });
    await this.checkBeforePush(r.id, s, acknowledged);
    const out = await git(r.root, ['push', '--force-with-lease'], {
      timeoutMs: 120_000,
      ...(signal && { signal }),
    });
    await this.clearRewrite(r.id, s.branch);
    await this.refresh(r.id).catch(() => undefined);
    return out;
  }

  async root(id: string): Promise<string> {
    return (await this.get(id)).root;
  }
}

/** Is this the same folder as one already added? Compared the way the disk does (files/pathrules.ts). */
export function samePath(a: string, b: string, platform: NodeJS.Platform = process.platform): boolean {
  const n = (p: string) => p.replace(/\\/g, '/').replace(/\/$/, '');
  return isSamePath(n(a), n(b), platform);
}

/** git treats this name as "no file" on every platform, Windows included. */
function nullDevice(): string {
  return '/dev/null';
}
