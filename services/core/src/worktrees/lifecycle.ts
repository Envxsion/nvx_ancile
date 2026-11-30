/**
 * ------------------------------------------------------------------
 *  Title    |  Run worktrees: a folder's life beyond the card
 *  Ref      |  worktrees/service.ts · RP2c items 2, 4, 6, 8
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  What the service does with a folder that is not the
 *           |  card's own buttons: take up a copy made for a thread's
 *           |  next turn, reserve one, make a run's dependency folders
 *           |  its own, propose a list for the project, and take a
 *           |  folder away. Kept out of service.ts so that file stays
 *           |  under its line limit.
 *  How      |  Plain functions over the service (`s`), the way
 *           |  ops.ts and card.ts are.
 * ------------------------------------------------------------------
 */

import { rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { stopIn } from '../guard/strays';
import { logFor } from '../obs/logger';
import type { SharedFolder } from './copyon';
import { dependencyChange, unshare } from './deps';
import * as gw from './gitwork';
import { exists, fold } from './names';
import { dismiss, hasList, isDismissed, type Proposal, proposeList, writeList } from './propose';
import { removeLinks } from './ready';
import type { Acquired, AcquireRequest, WorktreeService } from './service';
import { worktreeErrors as E, type WorktreeRecord } from './types';

const log = logFor('worktrees');

/** A copy made for this thread's next turn (Continue in a copy) becomes this run's own. */
export async function adopt(
  s: WorktreeService,
  req: AcquireRequest,
  projectDir: string,
): Promise<Acquired | null> {
  if (!req.threadId) return null;
  const f = fold(projectDir);
  const rec = (await s.store.all()).find(
    (r) =>
      r.reserved_for === req.threadId &&
      r.state === 'active' &&
      !r.dir_removed &&
      (f === fold(r.dir) || f.startsWith(`${fold(r.dir)}/`)),
  );
  if (!rec) return null;
  Object.assign(rec, {
    run_id: req.runId,
    reserved_for: null,
    end: null,
    ended_at: null,
    engine: req.engine,
  });
  await s.store.put(rec);
  s.runFolders.set(rec.run_id, rec.folder);
  return { folder: rec.folder, mode: rec.mode, worktree_id: rec.id, notice: null };
}

/** Continue in a copy: a folder made for a thread's next turn, held for it. */
export function reserve(s: WorktreeService, offer: SharedFolder, seam: string): Promise<WorktreeRecord> {
  return s.serial(async () => {
    const projectDir = resolve(offer.folder);
    const root = await s.gitRoot(projectDir);
    const req: AcquireRequest = {
      runId: `reserved_${offer.thread_id}`,
      engine: offer.engine,
      projectDir,
      threadId: offer.thread_id,
      ...(offer.slug && { slug: offer.slug }),
    };
    const got = root
      ? await s.makeWorktree(req, projectDir, root, null)
      : await s.makeSnapshot(req, projectDir);
    const rec = await s.must(got.worktree_id as string);
    rec.reserved_for = offer.thread_id;
    rec.seam = seam;
    rec.notes.push(
      'Made for your next message in this thread. It starts a new session here, given a handoff written from the old one.',
    );
    await s.store.put(rec);
    return rec;
  });
}

/** A call from this run changes its dependencies: its linked dependency folders become its own first. */
export async function unshareFor(
  s: WorktreeService,
  runId: string,
  call: { action: string; resource: string },
): Promise<void> {
  if (!dependencyChange(call) || !(await s.folderOfRun(runId))) return;
  const rec = (await s.store.forRun(runId)).find((r) => r.state === 'active' && !r.dir_removed);
  const change = rec && dependencyChange(call, { folder: rec.folder, project: rec.project_dir });
  if (!rec || !change || !rec.links.length) return;
  await s.exclusive(rec.id, async () => {
    const mine = await s.must(rec.id);
    const said = await unshare(mine, change);
    if (said.length) {
      mine.notes.push(...said);
      await s.store.put(mine);
    }
  });
}

/** What the project's own files suggest for a list, when it has none and the person has not said "not now". */
export async function proposalFor(s: WorktreeService, rec: WorktreeRecord): Promise<Proposal | null> {
  if (rec.state === 'discarded' || rec.reserved_for) return null;
  const hit = s.proposals.get(rec.id);
  if (hit && s.now() - hit.at < 60_000) return hit.p;
  let p: Proposal | null = null;
  try {
    const own = !(await hasList(rec)) && !(await exists(join(rec.dir, '.ancile', 'worktree.json')));
    if (
      own &&
      !(await isDismissed(s.store.root, rec.repo_root ?? rec.project_dir)) &&
      !(await s.deps.tainted?.(rec.run_id))
    )
      p = await proposeList(rec);
  } catch {
    p = null;
  }
  s.proposals.set(rec.id, { at: s.now(), p });
  return p;
}

/** The person's answer to the proposed list. */
export async function answerList(
  s: WorktreeService,
  rec: WorktreeRecord,
  choice: 'use' | 'later',
  config?: unknown,
): Promise<void> {
  s.proposals.delete(rec.id);
  if (choice === 'later') return dismiss(s.store.root, rec.repo_root ?? rec.project_dir);
  if (await hasList(rec)) throw E.listExists();
  const use = config ?? (await proposalFor(s, rec))?.config;
  if (!use) throw E.nothingToPropose();
  await writeList(rec, use);
  s.proposals.delete(rec.id);
}

/** After a folder that was held is finally gone, the discarded run's branch goes too (its tip is kept in the record). */
export async function finishBranch(s: WorktreeService, rec: WorktreeRecord): Promise<void> {
  if (rec.state === 'discarded' && rec.mode === 'worktree' && rec.repo_root && rec.branch)
    await gw.g(rec.repo_root, ['branch', '-D', rec.branch], { timeoutMs: 20_000 });
  void s;
}

/**
 * Take the folder away: what NVX Ancile started in it is stopped first, then our links (never followed), then the
 * worktree, then whatever is left. When files are still held (Windows), nothing fails: the record says it is to be
 * finished on the next daily pass (`cleanup_pending`), and the card says so.
 */
export async function removeFolder(s: WorktreeService, rec: WorktreeRecord): Promise<void> {
  await (s.deps.stopProcesses ?? stopIn)(rec.dir).catch((err: unknown) =>
    log.warn(
      { run_id: rec.run_id, err: String(err).slice(0, 200) },
      'what a run started could not be stopped',
    ),
  );
  await removeLinks(rec.links);
  try {
    if (rec.mode === 'worktree' && rec.repo_root) {
      await gw.g(rec.repo_root, ['worktree', 'remove', '--force', rec.dir], { timeoutMs: 120_000 });
      await gw.g(rec.repo_root, ['worktree', 'prune'], { timeoutMs: 20_000 });
    }
    await (s.deps.removeTree ?? ((d) => rm(d, { recursive: true, force: true, maxRetries: 3 })))(rec.dir);
    if (rec.mode === 'worktree' && rec.repo_root)
      await gw.g(rec.repo_root, ['worktree', 'prune'], { timeoutMs: 20_000 });
  } catch (err) {
    if (await exists(rec.dir)) {
      rec.cleanup_pending = rec.cleanup_pending ?? s.iso();
      log.info(
        { run_id: rec.run_id, err: String(err).slice(0, 200) },
        'a run folder is still in use; its removal is tried again on the next daily pass',
      );
      return;
    }
  }
  rec.cleanup_pending = null;
  rec.dir_removed = true;
  s.runFolders.delete(rec.run_id);
  s.folderEnvs.delete(fold(rec.folder));
}
