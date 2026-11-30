/**
 * ------------------------------------------------------------------
 *  Title    |  Surfaces: what a run changed, read from the system it worked in
 *  Ref      |  roadmap DI1, GU1 (DI3e) · RP2a, RP2c (worktrees), LB5 (undo)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Fill the `changes` surface the model only named: the
 *           |  files a run changed with lines added and removed, each
 *           |  file's diff on request, and what the person may do now,
 *           |  read fresh every time from the real system and never
 *           |  from anything the model wrote.
 *  How      |  A run that worked in its own folder (RP2) is read from
 *           |  that folder against the commit it started from, so a
 *           |  run still writing adds files as it goes; once it ends,
 *           |  its card says merged, kept or discarded. A run that
 *           |  worked in place is read from the undo store (LB5)
 *           |  against the checkpoint taken before it began; Undo is
 *           |  its action. The buttons are those systems' own routes
 *           |  (POST /worktrees/:id/actions, POST /runs/:id/undo) and
 *           |  are pressed by the person; nothing here presses them.
 *           |  `signatures` is the cheap form of the same read, which
 *           |  the plan uses to tell which files a step wrote.
 *  Note     |  A short cache (1.5 s) keeps two windows from running
 *           |  git twice at once. A run of another thread is refused.
 *           |  Diffs are capped at 64 KB and only for a path the list
 *           |  holds, so a path from outside is never read.
 * ------------------------------------------------------------------
 */

import { readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import type { ChangesDiff, ChangesFile, ChangesLive, Surface, WorktreeCard } from '@nvx/contracts';
import { createTwoFilesPatch, diffLines } from 'diff';
import { parseNameStatus, parseNumstat } from '../../repos/compare';
import type { RunCover } from '../../undo/service';
import type { RawChange } from '../../undo/store';
import * as gw from '../../worktrees/gitwork';

export type RunLife = 'live' | 'completed' | 'ended' | 'unknown';

export interface ChangesDeps {
  /** The worktree service, or null before it is wired. */
  worktrees(): { list(f: { run?: string }): Promise<WorktreeCard[]> } | null;
  /** The undo service, or null before it is wired. */
  undo(): {
    covers(runId: string): Promise<RunCover>;
    diffAgainstBase(
      runId: string,
      folder: string,
    ): Promise<{
      changes: RawChange[];
      store: { blobText(sha: string, limit?: number): Promise<string | null> };
    } | null>;
  } | null;
  runState(runId: string): Promise<RunLife>;
  /** The thread a run belongs to (a run of another thread is not shown here). */
  threadOf(runId: string): Promise<string | null>;
  now?: () => number;
}

interface Read {
  mode: 'worktree' | 'in_place' | 'none';
  files: ChangesFile[];
  more: number;
  card: WorktreeCard | null;
  cover: RunCover | null;
  /** The folder the files were read in (a worktree's folder or the run's own). */
  folder: string | null;
}

const MAX_FILES = 200;
const MAX_UNTRACKED_BYTES = 1024 * 1024;
const DIFF_CAP = 64 * 1024;
const CACHE_MS = 1500;
/** Folders a run links in or fills from a package manager: never listed as the run's own work. */
const DEPS = new Set(['node_modules', '.venv', 'venv', 'target', 'vendor', '__pycache__', '.git']);
const inDeps = (p: string) => p.split('/').some((s) => DEPS.has(s));

const statusOf = (code: string): ChangesFile['status'] =>
  code === 'A' ? 'added' : code === 'D' ? 'deleted' : code === 'R' ? 'renamed' : 'modified';

export const signatureOf = (f: ChangesFile) => `${f.status}:${f.additions ?? '-'}:${f.deletions ?? '-'}`;

const lineCount = (s: string) => (s === '' ? 0 : s.split('\n').length - (s.endsWith('\n') ? 1 : 0));

export class ChangesService {
  private readonly cache = new Map<string, { at: number; read: Read }>();
  private readonly now: () => number;

  constructor(private readonly d: ChangesDeps) {
    this.now = d.now ?? Date.now;
  }

  /** Read what a run changed, from the system it worked in. */
  async read(runId: string): Promise<Read> {
    const hit = this.cache.get(runId);
    if (hit && this.now() - hit.at < CACHE_MS) return hit.read;
    const live = (await this.d.runState(runId)) === 'live';
    const read = await this.fresh(runId, live);
    this.cache.set(runId, { at: this.now(), read });
    if (this.cache.size > 50) this.cache.delete(this.cache.keys().next().value as string);
    return read;
  }

  private async fresh(runId: string, live: boolean): Promise<Read> {
    const cards =
      (await this.d
        .worktrees()
        ?.list({ run: runId })
        .catch(() => [] as WorktreeCard[])) ?? [];
    const card = cards.find((c) => c.mode === 'worktree') ?? cards.find((c) => c.mode === 'snapshot') ?? null;
    if (card?.mode === 'worktree') return { ...(await this.worktreeFiles(card, live)), card, cover: null };
    const undo = this.d.undo();
    if (undo) {
      const cover = await undo.covers(runId).catch(() => null);
      if (cover?.enabled && cover.folders.length) {
        const files: ChangesFile[] = [];
        let folder: string | null = null;
        for (const f of cover.folders) {
          const got = await this.undoFiles(undo, runId, f.path).catch(() => null);
          if (got) {
            folder = folder ?? f.path;
            files.push(...got);
          }
        }
        return {
          mode: 'in_place',
          files: files.slice(0, MAX_FILES),
          more: Math.max(0, files.length - MAX_FILES),
          card: null,
          cover,
          folder,
        };
      }
      return { mode: 'none', files: [], more: 0, card, cover, folder: null };
    }
    return { mode: 'none', files: [], more: 0, card, cover: null, folder: null };
  }

  /* ---- a run in its own folder ------------------------------------------------------------------ */

  private async worktreeFiles(
    card: WorktreeCard,
    live: boolean,
  ): Promise<Pick<Read, 'mode' | 'files' | 'more' | 'folder'>> {
    const base = card.base_sha;
    if (!base) return { mode: 'worktree', files: [], more: 0, folder: null };
    const there = await stat(card.path).then(
      (s) => s.isDirectory(),
      () => false,
    );
    // While the folder is there it is the truth (a run still writing has committed nothing yet); after it is
    // tidied away the branch holds the same work.
    const [cwd, range] = there
      ? [card.path, [base]]
      : card.branch
        ? [card.project_dir, [`${base}..${card.branch}`]]
        : [null, []];
    if (!cwd) return { mode: 'worktree', files: [], more: 0, folder: null };
    const opts = { timeoutMs: 30_000, maxBytes: 4 * 1024 * 1024 };
    const dif = (kind: string) =>
      gw.g(cwd, ['diff', '--no-ext-diff', '--no-color', '--no-renames', '-z', kind, ...range, '--'], opts);
    const [names, nums] = await Promise.all([dif('--name-status'), dif('--numstat')]);
    const out: ChangesFile[] = [];
    if (names.code === 0) {
      const st = parseNameStatus(names.stdout);
      const ct = nums.code === 0 ? parseNumstat(nums.stdout) : [];
      st.forEach((s, i) => {
        if (inDeps(s.path)) return;
        out.push({
          path: s.path,
          status: statusOf(s.status),
          additions: ct[i]?.additions ?? null,
          deletions: ct[i]?.deletions ?? null,
        });
      });
    }
    if (there) {
      // Files the run made that git does not know yet.
      const un = await gw.g(cwd, ['ls-files', '--others', '--exclude-standard', '-z'], opts);
      if (un.code === 0)
        for (const rel of un.stdout.split('\0').filter(Boolean).slice(0, MAX_FILES)) {
          if (inDeps(rel)) continue;
          const text = await readSmall(join(cwd, rel));
          out.push({
            path: rel,
            status: 'added',
            additions: text === null ? null : lineCount(text),
            deletions: text === null ? null : 0,
          });
        }
    }
    void live;
    out.sort((a, b) => (a.path < b.path ? -1 : 1));
    return {
      mode: 'worktree',
      files: out.slice(0, MAX_FILES),
      more: Math.max(0, out.length - MAX_FILES),
      folder: there ? card.path : null,
    };
  }

  /* ---- a run that worked in place ---------------------------------------------------------------- */

  private async undoFiles(
    undo: NonNullable<ReturnType<ChangesDeps['undo']>>,
    runId: string,
    folder: string,
  ): Promise<ChangesFile[] | null> {
    const d = await undo.diffAgainstBase(runId, folder);
    if (!d) return null;
    const out: ChangesFile[] = [];
    for (const c of [...d.changes].sort((a, b) => (a.path < b.path ? -1 : 1)).slice(0, MAX_FILES)) {
      if (inDeps(c.path)) continue;
      const status: ChangesFile['status'] = !c.from ? 'added' : !c.to ? 'deleted' : 'modified';
      const a = c.from ? await d.store.blobText(c.from.sha) : '';
      const b = c.to ? await d.store.blobText(c.to.sha) : '';
      if (a === null || b === null) {
        out.push({ path: c.path, status, additions: null, deletions: null });
        continue;
      }
      let add = 0;
      let del = 0;
      for (const part of diffLines(a, b)) {
        if (part.added) add += part.count ?? 0;
        else if (part.removed) del += part.count ?? 0;
      }
      out.push({ path: c.path, status, additions: add, deletions: del });
    }
    return out;
  }

  /** A run's changed files as `path: signature`, for the plan to tell which files a step wrote. */
  async signatures(runId: string, fresh = true): Promise<Record<string, string>> {
    if (fresh) this.cache.delete(runId);
    const r = await this.read(runId);
    return Object.fromEntries(r.files.map((f) => [f.path, signatureOf(f)]));
  }

  /* ---- the surface ------------------------------------------------------------------------------ */

  /** Does the run belong to the thread? A run of another thread is not shown here. */
  async belongs(runId: string, threadId: string | null): Promise<boolean> {
    return !!threadId && (await this.d.threadOf(runId)) === threadId;
  }

  runIdOf(s: Pick<Surface, 'run_id' | 'spec'>): string | null {
    const named = (s.spec as { run?: string }).run;
    return named ?? s.run_id ?? null;
  }

  async live(s: Pick<Surface, 'id' | 'run_id' | 'spec'>, rev = 0): Promise<ChangesLive> {
    const runId = this.runIdOf(s);
    const empty = (state: ChangesLive['state'], note: string | null = null): ChangesLive => ({
      surface_id: s.id,
      run_id: runId,
      rev,
      mode: 'none',
      state,
      files: [],
      files_more: 0,
      totals: { files: 0, additions: null, deletions: null },
      worktree: null,
      can_undo: false,
      note,
    });
    if (!runId) return empty('gone', 'This surface does not name a run.');
    const life = await this.d.runState(runId);
    const working = life === 'live';
    const r = await this.read(runId);
    const known = r.files.filter((f) => f.additions !== null && f.deletions !== null);
    const totals = {
      files: r.files.length + r.more,
      additions:
        known.length === r.files.length && !r.more ? known.reduce((n, f) => n + (f.additions ?? 0), 0) : null,
      deletions:
        known.length === r.files.length && !r.more ? known.reduce((n, f) => n + (f.deletions ?? 0), 0) : null,
    };
    const base = { surface_id: s.id, run_id: runId, rev, files: r.files, files_more: r.more, totals };

    if (r.mode === 'worktree' && r.card) {
      const c = r.card;
      const offers = c.offers.filter(
        (o): o is 'merge' | 'keep' | 'discard' => o === 'merge' || o === 'keep' || o === 'discard',
      );
      const state: ChangesLive['state'] =
        c.status === 'merged'
          ? 'merged'
          : c.status === 'kept'
            ? 'kept'
            : c.status === 'discarded'
              ? 'discarded'
              : working || c.status === 'running'
                ? 'working'
                : r.files.length === 0
                  ? 'nothing'
                  : 'ready';
      return {
        ...base,
        mode: 'worktree',
        state,
        worktree: {
          id: c.id,
          branch: c.branch,
          base_branch: c.base_branch,
          merge_target: c.merge_target ?? null,
          merge_blocked: c.merge_blocked ?? null,
          overlap: c.changes?.overlap ?? [],
          offers: state === 'working' ? [] : offers,
        },
        can_undo: false,
        note: c.notes[0] ?? null,
      };
    }
    if (r.mode === 'in_place' && r.cover) {
      const cv = r.cover;
      const undone = !!cv.undone && !cv.undone.redone;
      const state: ChangesLive['state'] = undone
        ? 'undone'
        : working
          ? 'working'
          : r.files.length === 0
            ? 'nothing'
            : 'ready';
      return {
        ...base,
        mode: 'in_place',
        state,
        worktree: null,
        can_undo: state === 'ready' && cv.enabled,
        note: cv.line ?? null,
      };
    }
    return {
      ...base,
      mode: 'none',
      state: working ? 'working' : r.card ? 'gone' : 'nothing',
      worktree: null,
      can_undo: false,
      note: r.cover?.line ?? null,
    };
  }

  /** One file's diff, for a path the list holds. */
  async diff(s: Pick<Surface, 'run_id' | 'spec'>, path: string): Promise<ChangesDiff | null> {
    const runId = this.runIdOf(s);
    if (!runId) return null;
    const r = await this.read(runId);
    const f = r.files.find((x) => x.path === path);
    if (!f) return null;
    const cap = (patch: string): ChangesDiff => ({
      path,
      patch: patch.length > DIFF_CAP ? patch.slice(0, DIFF_CAP) : patch,
      truncated: patch.length > DIFF_CAP,
    });
    if (r.mode === 'worktree' && r.card?.base_sha) {
      const c = r.card;
      const opts = { timeoutMs: 30_000, maxBytes: DIFF_CAP * 2 };
      if (r.folder) {
        if (f.status === 'added') {
          const tracked = await gw.g(r.folder, ['ls-files', '--error-unmatch', '--', path], opts);
          if (tracked.code !== 0) {
            const text = await readSmall(join(r.folder, path));
            return cap(
              text === null
                ? '(binary or large file)'
                : createTwoFilesPatch(`a/${path}`, `b/${path}`, '', text, '', '', { context: 3 }),
            );
          }
        }
        const d = await gw.g(
          r.folder,
          ['diff', '--no-ext-diff', '--no-color', '--no-renames', c.base_sha as string, '--', path],
          opts,
        );
        return cap(d.code === 0 && d.stdout ? d.stdout : '(no text diff)');
      }
      const d = await gw.g(
        c.project_dir,
        ['diff', '--no-ext-diff', '--no-color', '--no-renames', `${c.base_sha}..${c.branch}`, '--', path],
        opts,
      );
      return cap(d.code === 0 && d.stdout ? d.stdout : '(no text diff)');
    }
    if (r.mode === 'in_place' && r.cover) {
      const undo = this.d.undo();
      for (const fo of r.cover.folders) {
        const d = await undo?.diffAgainstBase(runId, fo.path).catch(() => null);
        const c = d?.changes.find((x) => x.path === path);
        if (!d || !c) continue;
        const a = c.from ? await d.store.blobText(c.from.sha) : '';
        const b = c.to ? await d.store.blobText(c.to.sha) : '';
        if (a === null || b === null) return cap('(binary or large file)');
        return cap(createTwoFilesPatch(`a/${path}`, `b/${path}`, a, b, '', '', { context: 3 }));
      }
    }
    return null;
  }
}

async function readSmall(abs: string): Promise<string | null> {
  try {
    const s = await stat(abs);
    if (!s.isFile() || s.size > MAX_UNTRACKED_BYTES) return null;
    const b = await readFile(abs);
    return b.includes(0) ? null : b.toString('utf8');
  } catch {
    return null;
  }
}
