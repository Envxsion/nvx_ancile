/**
 * ------------------------------------------------------------------
 *  Title    |  Run worktrees: the live conflict watch
 *  Ref      |  RP2a item 8
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Two runs can be in separate folders and still be
 *           |  heading for a conflict. While runs are live in one
 *           |  repository, their work is compared in pairs, and when
 *           |  it overlaps both cards say so at once, with Pause this
 *           |  run and Move it onto the other run's branch.
 *  How      |  Each live run's folder becomes a snapshot commit
 *           |  (snap.ts: nothing in a folder, an index or a branch
 *           |  changes). `git merge-tree --write-tree` then merges
 *           |  each pair in memory and names the files that would
 *           |  conflict; it writes no ref and no file. The wiring
 *           |  calls `watchOnce` every twenty seconds while any run
 *           |  has its own worktree, and a card read does too.
 *  Note     |  Needs Git 2.38; on an older Git nothing is reported.
 *           |  The run that holds the project folder itself (in
 *           |  place) is one of the pair, named on the other's card.
 * ------------------------------------------------------------------
 */

import { g } from './gitwork';
import { fold } from './names';
import { type PlaceHost, peersOf } from './place';
import { workSnapshot } from './snap';
import type { WorktreeRecord } from './types';

export interface WatchHost extends PlaceHost {
  /** Save a record. */
  store: PlaceHost['store'];
  scratch: string;
}

/** Look at every live pair once. Returns how many pairs overlap. */
export async function watchOnce(h: WatchHost): Promise<number> {
  const live = (await h.store.all()).filter(
    (r) => r.mode === 'worktree' && r.state === 'active' && r.end === null && !r.dir_removed && r.repo_root,
  );
  const roots = [...new Set(live.map((r) => fold(r.repo_root as string)))];
  let pairs = 0;
  for (const key of roots) {
    const here = live.filter((r) => fold(r.repo_root as string) === key);
    const root = here[0]?.repo_root as string;
    // Who is really working: the live worktrees and whoever holds the folder itself.
    const peers = await peersOf(h, root, key, '');
    const alive = peers.map((p) => p.run_id);
    const snaps = new Map<string, string>();
    for (const r of here.filter((x) => alive.includes(x.run_id)))
      snaps.set(r.run_id, await workSnapshot(r.dir, r.links, h.scratch).catch(() => ''));
    const holder = peers.find((p) => !p.rec);
    if (holder) snaps.set(holder.run_id, await workSnapshot(root, [], h.scratch).catch(() => ''));
    const found = new Map<string, { run_id: string; branch: string | null; files: string[] }[]>();
    const ids = [...snaps.keys()].filter((k) => snaps.get(k));
    for (let i = 0; i < ids.length; i += 1)
      for (let j = i + 1; j < ids.length; j += 1) {
        const a = ids[i] as string;
        const b = ids[j] as string;
        const files = await conflictsBetween(root, snaps.get(a) as string, snaps.get(b) as string);
        if (!files.length) continue;
        pairs += 1;
        const rec = (id: string) => here.find((r) => r.run_id === id) ?? null;
        for (const [me, other] of [
          [a, b],
          [b, a],
        ] as const)
          if (rec(me))
            found.set(me, [
              ...(found.get(me) ?? []),
              { run_id: other, branch: rec(other)?.branch ?? null, files },
            ]);
      }
    for (const r of here) await setOverlaps(h, r, found.get(r.run_id) ?? []);
  }
  return pairs;
}

async function setOverlaps(
  h: WatchHost,
  rec: WorktreeRecord,
  now: WorktreeRecord['overlaps'],
): Promise<void> {
  if (JSON.stringify(rec.overlaps) === JSON.stringify(now)) return;
  rec.overlaps = now;
  await h.store.put(rec);
}

/** The files two snapshots would conflict on, by a merge that is only done in memory. */
export async function conflictsBetween(root: string, a: string, b: string): Promise<string[]> {
  if (a === b) return [];
  const r = await g(root, ['merge-tree', '--write-tree', '--name-only', '--no-messages', '-z', a, b], {
    timeoutMs: 60_000,
    maxBytes: 4 * 1024 * 1024,
  });
  if (r.code !== 1) return [];
  // <tree id> NUL, then one NUL-terminated name for each conflicted file.
  return [...new Set(r.stdout.split('\0').slice(1).filter(Boolean))];
}
