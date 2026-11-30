/**
 * ------------------------------------------------------------------
 *  Title    |  Run worktrees: the merge queue
 *  Ref      |  RP2a item 9
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Finished runs merge one at a time into the branch the
 *           |  run started from (as the card's Merge does), or the one
 *           |  the person chose when the folder has moved to another.
 *           |  Each run first takes that branch's newest head into its
 *           |  own worktree, runs its checks again there, and only then
 *           |  merges; after the merge the checks run once more on the
 *           |  merged result.
 *  How      |  `enqueue` puts a finished run in line and `drain`
 *           |  walks the line, oldest first, stopping at the first
 *           |  run that needs a person: a conflict that is not
 *           |  merely both sides adding lines (it goes to the
 *           |  repository panel's side-by-side resolver, nothing is
 *           |  resolved for it), joined files waiting for a yes
 *           |  (join.ts), a check the gate asked about, or a failed
 *           |  check. Checks come from `.ancile/worktree.json`, else
 *           |  from what the run ran itself, and go through the gate
 *           |  on their real text, as the setup command does.
 *  Note     |  The merge into the project folder is RP1a's own
 *           |  (repos/merge.ts). A merge made in a worktree is a
 *           |  merge, never a rebase: nothing is rewritten.
 * ------------------------------------------------------------------
 */

import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { AncileError } from '@nvx/contracts';
import { mergeInto } from '../repos/merge';
import { withTrailers } from '../repos/trailers';
import * as gw from './gitwork';
import { joinAppends } from './join';
import { lockCommand } from './lockfile';
import { fold, runShell } from './names';
import type { SetupGateCall, WorktreeDeps } from './service';
import type { WorktreeStore } from './store';
import { mergeIntoOther, pickTarget, type TargetPlan } from './target';
import { worktreeErrors as E, type QueueRecord, type WorktreeRecord } from './types';

export interface QueueHost {
  store: WorktreeStore;
  deps: WorktreeDeps;
  emptyHooks: string;
  iso(): string;
  settle(rec: WorktreeRecord): Promise<WorktreeRecord>;
}

const ID = ['-c', 'user.name=NVX Ancile', '-c', 'user.email=ancile@localhost', '-c', 'commit.gpgsign=false'];
const NOTE_JOIN =
  'Both sides added lines in the same place. Both are kept, with the branch you are merging into first.';

const blank = (h: QueueHost): QueueRecord => ({
  state: 'waiting',
  queued_at: h.iso(),
  joins: [],
  conflicts: [],
  approval: null,
  output_tail: null,
  note: null,
});

/** Put a finished run in line, and see how far the line can go. */
export async function enqueue(h: QueueHost, rec: WorktreeRecord, into?: string): Promise<void> {
  if (rec.mode !== 'worktree' || !rec.repo_root) throw new Error('only a run with a branch can be queued');
  // A branch that is neither where the run started nor where the folder is now is refused before anything moves.
  if (into) await pickTarget(rec, rec.repo_root, into);
  // Asking again for one that stopped is a retry; one still in line keeps its place.
  if (!rec.queue || ['needs_resolution', 'checks_failed', 'merged_checks_failed'].includes(rec.queue.state))
    rec.queue = blank(h);
  if (into) rec.queue.into = into;
  await h.store.put(rec);
  await drain(h, rec.repo_root);
}

/** The person said yes to what the queue was waiting on (joined files, or a check the gate asked about). */
export async function confirm(h: QueueHost, rec: WorktreeRecord): Promise<void> {
  if (rec.queue?.state !== 'needs_confirm' || !rec.repo_root) return;
  await drain(h, rec.repo_root, rec.id);
}

/** Walk the line for one repository, oldest first, until a run needs a person. */
export async function drain(h: QueueHost, root: string, confirmed?: string): Promise<void> {
  for (let guard = 0; guard < 50; guard += 1) {
    const line = (await h.store.all())
      .filter((r) => r.repo_root && fold(r.repo_root) === fold(root) && r.queue && r.queue.state !== 'merged')
      .sort((a, b) => (a.queue?.queued_at ?? '').localeCompare(b.queue?.queued_at ?? ''));
    const head = line[0];
    if (!head || !head.queue) return;
    if (['needs_resolution', 'checks_failed', 'merged_checks_failed'].includes(head.queue.state)) return;
    if (head.queue.state === 'needs_confirm' && confirmed !== head.id) return;
    await step(h, head, confirmed === head.id);
    if (head.queue.state !== 'merged') return;
    // A run that is merged stays on the card as Merged; the line moves on to the next.
  }
}

async function step(h: QueueHost, rec: WorktreeRecord, confirmed: boolean): Promise<void> {
  const q = rec.queue as QueueRecord;
  const root = rec.repo_root as string;
  const stop = async (state: QueueRecord['state'], note: string, extra: Partial<QueueRecord> = {}) => {
    Object.assign(q, { state, note, ...extra });
    await h.store.put(rec);
  };
  q.state = 'working';
  q.approval = null;
  await h.store.put(rec);

  const op = await gw.currentOperation(root);
  if (op)
    return stop(
      'needs_resolution',
      `A ${op} is half done in your folder. Finish or abort it, then queue this again.`,
    );
  // Where it goes: the branch the run started from, or the one the person chose; the folder having moved asks.
  let plan: TargetPlan;
  try {
    plan = await pickTarget(rec, root, q.into ?? undefined);
  } catch (err) {
    if (!(err instanceof AncileError)) throw err;
    const started = rec.base_branch && (await gw.tipOf(root, rec.base_branch)) ? rec.base_branch : null;
    // A folder on no branch, with a branch the run started from: name it, so the card can offer it.
    const e = err.code === 'worktree.no_branch' && started ? E.chooseTarget(started, null) : err;
    return stop('needs_resolution', `${e.title}${/[.?!]$/.test(e.title) ? '' : '.'} ${e.hint}`);
  }
  const into = plan.branch;
  const who = { run: rec.run_id, engine: rec.engine, model: rec.model };
  await gw
    .commitWork(rec.dir, rec.links, 'Run work: ready to merge', who, h.emptyHooks)
    .catch(() => undefined);

  // 1. The branch takes the newest head of the target, in its own worktree.
  const taken = await g(rec.dir, ['-c', 'merge.conflictStyle=diff3', ...ID, 'merge', '--no-edit', into]);
  if (taken.code !== 0) {
    const files = (await g(rec.dir, ['diff', '--name-only', '--diff-filter=U', '-z'])).stdout
      .split('\0')
      .filter(Boolean);
    // RP2c: a conflict only in lockfiles is not text-merged: the target's is taken and the lock is made again.
    const onlyLocks = files.length > 0 && files.every((f) => lockCommand(f));
    const out = onlyLocks
      ? await regenerate(h, rec, into, files, confirmed)
      : await joinOrStop(h, rec, into, files, confirmed);
    if (out) return stop(out.state, out.note, out.extra);
    q.joins = [];
  }

  // 2. Its checks, again, on that.
  const checks = rec.checks.length
    ? rec.checks
    : ((await h.deps.ranChecks?.(rec.run_id).catch(() => [])) ?? []);
  const failed = await runChecks(h, rec, checks, rec.folder, confirmed);
  if (failed) return stop(failed.state, failed.note, { approval: failed.approval, output_tail: failed.tail });

  // 3. The merge. Into the branch the folder is on: RP1a's plain merge. Into the other one: in a short-lived folder of
  // its own, so the person's folder, branch and uncommitted files are not touched.
  const merged = await (plan.current
    ? mergeInto(root, rec.branch as string)
    : mergeIntoOther(root, into, rec.branch as string, h.store.root, rec.id)
  ).catch((e: Error) => e);
  if (merged instanceof Error)
    return stop('needs_resolution', `The merge into ${into} did not go through: ${merged.message}`);
  if (merged.conflicts.length) {
    if (plan.current) await g(root, ['merge', '--abort']);
    return plan.current
      ? stop('waiting', `${into} moved while this was merging; it takes the new head and tries again.`)
      : stop('needs_resolution', merged.output, { conflicts: merged.conflicts });
  }
  rec.state = 'merged';
  rec.decided_at = h.iso();
  q.state = 'merged';
  q.note = `Merged into ${into}.`;
  await h.store.put(rec);

  // 4. The checks, once more, on the merged result: in the project folder when it is on the target, else in the run's own
  // folder, which takes the target (now holding the merge) by a fast-forward so it holds exactly the merged result.
  if (!plan.current) await g(rec.dir, [...ID, 'merge', '--ff-only', into]);
  const after = await runChecks(h, rec, checks, plan.current ? root : rec.folder, true);
  if (after) {
    q.state = 'merged_checks_failed';
    q.note = `Merged into ${into}, but a check failed on the result: ${after.note}`;
    q.output_tail = after.tail;
    await h.store.put(rec);
  }
}

const g = gw.g;

type Stopped = { state: QueueRecord['state']; note: string; extra: Partial<QueueRecord> };

/** Both sides only added lines: join them (once the person has said yes); anything else is left for the person. */
async function joinOrStop(
  h: QueueHost,
  rec: WorktreeRecord,
  into: string,
  files: string[],
  confirmed: boolean,
): Promise<Stopped | null> {
  const q = rec.queue as QueueRecord;
  const joined: QueueRecord['joins'] = [];
  let all = files.length > 0;
  for (const f of files) {
    const j = joinAppends(await readFile(join(rec.dir, f), 'utf8').catch(() => ''), 'theirs');
    if (j) joined.push({ path: f, hunks: j.hunks, text: j.text });
    else all = false;
  }
  if (!all) {
    await g(rec.dir, ['merge', '--abort']);
    return {
      state: 'needs_resolution',
      note: `${files.length ? files.join(', ') : 'Something'} conflicts with ${into}. Merge it from the repository panel to resolve it side by side.`,
      extra: { conflicts: files, joins: [] },
    };
  }
  if (!confirmed || !sameJoins(q.joins, joined)) {
    await g(rec.dir, ['merge', '--abort']);
    return { state: 'needs_confirm', note: NOTE_JOIN, extra: { joins: joined, conflicts: [] } };
  }
  for (const j of joined) {
    await writeFile(join(rec.dir, j.path), j.text);
    await g(rec.dir, ['add', '--', j.path]);
  }
  const msg = withTrailers(`Join both sides' additions (${joined.map((j) => j.path).join(', ')})`, {
    'Ancile-Author': 'service:core',
    'Ancile-Run': rec.run_id,
  });
  const done = await g(rec.dir, [...ID, 'commit', '--no-verify', '-F', '-'], { input: msg });
  if (done.code !== 0)
    return {
      state: 'needs_resolution',
      note: 'The joined files could not be saved.',
      extra: { conflicts: files },
    };
  return null;
}

/**
 * Lockfiles that conflict are never text-merged (RP2c): the target's is taken, the manifest has been merged by git
 * already, and the package manager makes the lock again in the run's own folder, through the gate, before the merge
 * is committed. Anything that stops it puts the merge back, so the branch is as it was.
 */
async function regenerate(
  h: QueueHost,
  rec: WorktreeRecord,
  into: string,
  files: string[],
  confirmed: boolean,
): Promise<Stopped | null> {
  const back = async (s: Stopped): Promise<Stopped> => {
    await g(rec.dir, ['merge', '--abort']);
    return s;
  };
  for (const f of files) {
    const took = await g(rec.dir, ['checkout', '--theirs', '--', f]);
    if (took.code !== 0 || (await g(rec.dir, ['add', '--', f])).code !== 0)
      return back({
        state: 'needs_resolution',
        note: `${f} could not be taken from ${into}. Merge it from the repository panel to resolve it side by side.`,
        extra: { conflicts: files, joins: [] },
      });
  }
  const done = new Set<string>();
  for (const f of files) {
    const lock = lockCommand(f) as NonNullable<ReturnType<typeof lockCommand>>;
    const key = `${lock.dir}|${lock.command}`;
    if (done.has(key)) continue;
    done.add(key);
    const cwd = lock.dir ? join(rec.dir, ...lock.dir.split('/')) : rec.dir;
    const failed = await runChecks(h, rec, [lock.command], cwd, confirmed, 'lock command');
    if (failed)
      return back({
        state: failed.state,
        note: failed.note,
        extra: { approval: failed.approval, output_tail: failed.tail },
      });
    await g(rec.dir, ['add', '--', f]);
  }
  const msg = withTrailers(
    `Merge ${into}\n\nRegenerated ${files.join(', ')} with ${[...done].map((k) => k.split('|')[1]).join(', ')}; a lockfile is never merged as text.`,
    { 'Ancile-Author': 'service:core', 'Ancile-Run': rec.run_id },
  );
  const merged = await g(rec.dir, [...ID, 'commit', '--no-verify', '-F', '-'], { input: msg });
  if (merged.code !== 0)
    return back({
      state: 'needs_resolution',
      note: 'The merge with the regenerated lockfile could not be saved.',
      extra: { conflicts: files },
    });
  return null;
}

const sameJoins = (a: QueueRecord['joins'], b: QueueRecord['joins']) =>
  a.length === b.length && a.every((x, i) => x.path === b[i]?.path && x.text === b[i]?.text);

/** Run each check through the gate; the first that is not allowed, or fails, stops them. */
async function runChecks(
  h: QueueHost,
  rec: WorktreeRecord,
  checks: string[],
  cwd: string,
  confirmed: boolean,
  what = 'check',
) {
  for (const command of checks) {
    const call: SetupGateCall = { command, cwd, runId: rec.run_id, notebookId: rec.notebook_id, confirmed };
    const answer = await h.deps.gate(call);
    if (answer.outcome === 'deny')
      return {
        state: 'checks_failed' as const,
        note: answer.reason ?? `The gate refused a ${what}.`,
        approval: null,
        tail: null,
      };
    if (answer.outcome === 'ask' && !confirmed)
      return {
        state: 'needs_confirm' as const,
        note: `A ${what} is waiting for your yes: ${command}`,
        approval: command,
        tail: null,
      };
    const done = await (h.deps.runCommand ?? runShell)({ command, cwd });
    if (done.code !== 0)
      return {
        state: 'checks_failed' as const,
        note: `${command} failed (exit ${done.code}).`,
        approval: null,
        tail: done.output.slice(-1_500),
      };
  }
  return null;
}
