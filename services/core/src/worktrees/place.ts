/**
 * ------------------------------------------------------------------
 *  Title    |  Run worktrees: placing a run next to the others
 *  Ref      |  RP2a items 6 and 7
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Before a run gets a folder: what are the live runs in
 *           |  this repository changing (so split, stack or serial
 *           |  can be decided), and what does the run need of its
 *           |  own (a port, a name, a folder) or exclusively (a dev
 *           |  server, a device)?
 *  How      |  (RP2c: a run that waited for a serial run which is still
 *           |  going is stacked on it instead of starting from the old
 *           |  head.) `peersOf` takes a snapshot commit of each live run's
 *           |  folder (snap.ts) and reads what changed. `plan` runs
 *           |  layout.ts's decision. `giveResources` hands out what
 *           |  is distinct per run, and `exclusiveBusy` says which
 *           |  exclusive thing is held by another live run.
 *  Note     |  Ports are taken from the range in the order of the
 *           |  numbers, skipping any held by a live run and any the
 *           |  computer says is in use (`portFree`).
 * ------------------------------------------------------------------
 */

import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import type { WorktreeConfig, WorktreeLayout } from '@nvx/contracts';
import * as gw from './gitwork';
import { decideLayout, type Peer } from './layout';
import { fold, shortOf } from './names';
import { snapshotChanges, workSnapshot } from './snap';
import type { WorktreeStore } from './store';
import type { WorktreeRecord } from './types';

export interface Claim {
  runId: string;
  folder: string;
  at: number;
  names: string[];
  /** Exclusive things it holds. */
  locks: string[];
}

/** The parts of the service this module reads. */
export interface PlaceHost {
  store: WorktreeStore;
  claims: Map<string, Claim>;
  scratch: string;
  isLive(runId: string, since: number): Promise<boolean>;
  deps: { portFree?(port: number): Promise<boolean> };
}

/** The live runs working in a repository (the one holding its folder, and each live worktree) and what they change. */
export async function peersOf(
  h: PlaceHost,
  root: string,
  key: string,
  except: string,
): Promise<(Peer & { rec: WorktreeRecord | null })[]> {
  const out: (Peer & { rec: WorktreeRecord | null })[] = [];
  const held = h.claims.get(key);
  if (held && held.runId !== except && (await h.isLive(held.runId, held.at))) {
    const snap = await workSnapshot(root, [], h.scratch).catch(() => null);
    const c = snap ? await snapshotChanges(root, 'HEAD', snap) : { edited: [], added: [] };
    out.push({ run_id: held.runId, ...c, names: held.names, rec: null });
  }
  for (const r of await h.store.all()) {
    if (r.mode !== 'worktree' || r.state !== 'active' || r.end !== null || r.dir_removed) continue;
    if (!r.repo_root || fold(r.repo_root) !== fold(root) || r.run_id === except) continue;
    if (!(await h.isLive(r.run_id, Date.parse(r.created_at)))) continue;
    const snap = await workSnapshot(r.dir, r.links, h.scratch).catch(() => null);
    const c = snap && r.base_sha ? await snapshotChanges(root, r.base_sha, snap) : { edited: [], added: [] };
    out.push({ run_id: r.run_id, ...c, names: r.names, rec: r });
  }
  return out;
}

/** How a run that needs its own folder is placed, and what to start from when it is stacked. */
export async function plan(
  h: PlaceHost,
  root: string,
  key: string,
  req: {
    runId: string;
    names?: string[];
    layout?: 'split' | 'stacked' | 'serial';
    after?: string;
    /** It has already waited for the other run (RP2c). */
    waited?: boolean;
  },
  commitFor: (rec: WorktreeRecord) => Promise<string | null>,
): Promise<{ layout: WorktreeLayout; from: string | null }> {
  const peers = await peersOf(h, root, key, req.runId);
  let layout = decideLayout(req.names ?? [], peers, {
    ...(req.layout && { layout: req.layout }),
    ...(req.after && { after: req.after }),
  });
  // It waited as long as it would, and the other run is still working: it builds on that run's work, not on the old head.
  if (layout.kind === 'serial' && req.waited && layout.on)
    layout = {
      kind: 'stacked',
      on: layout.on,
      why: "It waited for the other run, which is still working, so it starts from that run's work.",
    };
  if (layout.kind !== 'stacked') return { layout, from: null };
  const peer = peers.find((p) => p.run_id === layout.on);
  if (!peer)
    return {
      layout: { kind: 'split', on: null, why: 'The run it would start from is not working any more.' },
      from: null,
    };
  const from = peer.rec ? await commitFor(peer.rec) : await workSnapshot(root, [], h.scratch);
  return from
    ? { layout, from }
    : {
        layout: { kind: 'split', on: null, why: 'The other run has no work to start from yet.' },
        from: null,
      };
}

/**
 * Names a project's list may not set: where programs and libraries are found, the shell, git's own switches, NVX
 * Ancile's and anything that reads like a secret. A list comes with the project (a clone can carry one), so a
 * variable it names can never be one that changes what a program runs or reads.
 */
export const NOT_SETTABLE =
  /^(PATH|PATHEXT|HOME|USERPROFILE|SHELL|COMSPEC|TEMP|TMP|TMPDIR|NODE_\w+|NPM_\w+|PYTHON\w*|RUBY\w*|PERL\w*|JAVA\w*|LD_\w+|DYLD_\w+|GIT_\w+|SSH_\w+|ANCILE\w*|\w*(KEY|TOKEN|SECRET|PASSWORD|CREDENTIAL)\w*)$/;

/** What a run gets of its own: a port from each range, a name, a folder; and the exclusive things it needs. */
export async function giveResources(
  h: PlaceHost,
  res: WorktreeConfig['resources'],
  rec: { id: string; run_id: string },
  data: string,
): Promise<{ env: Record<string, string>; notes: string[] }> {
  const env: Record<string, string> = {};
  const notes: string[] = [];
  const held = new Set<number>();
  for (const r of await h.store.all())
    if (r.state === 'active' && r.end === null && !r.dir_removed && r.run_id !== rec.run_id)
      for (const v of Object.values(r.env)) if (/^\d+$/.test(v)) held.add(Number(v));
  const allowed = (name: string): boolean => {
    if (!NOT_SETTABLE.test(name)) return true;
    notes.push(`${name} is not a name a project may set, so it was left out.`);
    return false;
  };
  for (const p of res.ports.filter((x) => allowed(x.env))) {
    let got: number | null = null;
    for (let n = p.from; n <= p.to && got === null; n += 1)
      if (!held.has(n) && (!h.deps.portFree || (await h.deps.portFree(n)))) got = n;
    if (got === null) notes.push(`No free port is left between ${p.from} and ${p.to} for ${p.env}.`);
    else {
      env[p.env] = String(got);
      held.add(got);
    }
  }
  for (const n of res.names.filter((x) => allowed(x.env)))
    env[n.env] = `${n.prefix}${shortOf(rec.run_id)}_${rec.id.slice(3, 7)}`;
  for (const f of res.folders.filter((x) => allowed(x.env))) {
    const dir = join(data, 'res', rec.id, f.env.toLowerCase());
    await mkdir(dir, { recursive: true });
    env[f.env] = dir;
  }
  return { env, notes };
}

/** The first exclusive thing in `wanted` that another live run holds, with that run. */
export async function exclusiveBusy(
  h: PlaceHost,
  wanted: string[],
  except: string,
): Promise<{ name: string; holder: string } | null> {
  if (!wanted.length) return null;
  for (const r of await h.store.all()) {
    if (r.run_id === except || r.dir_removed || r.state !== 'active' || r.end !== null) continue;
    const name = r.locks.find((l) => wanted.includes(l));
    if (name && (await h.isLive(r.run_id, Date.parse(r.created_at)))) return { name, holder: r.run_id };
  }
  for (const c of h.claims.values())
    if (c.runId !== except && (await h.isLive(c.runId, c.at))) {
      const held = c.locks.find((l) => wanted.includes(l));
      if (held) return { name: held, holder: c.runId };
    }
  return null;
}

export const commitFor =
  (h: { emptyHooks: string; deps: { modelOf?(id: string): Promise<string | null> } }) =>
  async (rec: WorktreeRecord): Promise<string | null> => {
    const model = rec.model ?? (await h.deps.modelOf?.(rec.run_id).catch(() => null)) ?? null;
    await gw
      .commitWork(
        rec.dir,
        rec.links,
        'Checkpoint of a run in progress',
        { run: rec.run_id, engine: rec.engine, model },
        h.emptyHooks,
      )
      .catch(() => undefined);
    return rec.branch && rec.repo_root ? gw.tipOf(rec.repo_root, rec.branch) : null;
  };
