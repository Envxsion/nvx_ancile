// biome-ignore-all lint/suspicious/noExplicitAny: results and live reads are plain JSON
// biome-ignore-all lint/correctness/noUnsafeOptionalChaining: results are read as `(x?.result as T).field` after a length check
/**
 * ------------------------------------------------------------------
 *  Title    |  DI3e: what a run changed, over the systems it worked in
 *  Ref      |  roadmap DI1, GU1 · DI3e item 2
 *  ID       |  core/test
 * ------------------------------------------------------------------
 *  Purpose  |  The model names the run (or nothing) and never a diff.
 *           |  Core fills the files from the system the run worked in:
 *           |  a real git worktree in a temporary folder (files, line
 *           |  counts, a diff, a conflict preview, discard refusing to
 *           |  drop unmerged work, merge, "merged" said afterwards), or
 *           |  the undo store for a run that worked in place (a real
 *           |  fs write through the real gate; Undo puts the file
 *           |  back). A run that changed nothing, and a run of another
 *           |  thread, are refused with a sentence. A run still writing
 *           |  adds files as it goes.
 * ------------------------------------------------------------------
 */

import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { WorktreeActionResult, WorktreeMergePreview } from '@nvx/contracts';
import { Hono } from 'hono';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { errorHandler } from '../../src/obs/errors';
import { ChangesService } from '../../src/surfaces/live/changes';
import { PlanService } from '../../src/surfaces/live/plan';
import { MemoryProgressStore } from '../../src/surfaces/live/progress';
import { liveRoutes } from '../../src/surfaces/live/routes';
import { MemorySurfaceStore } from '../../src/surfaces/store';
import { type Fixture, fixture, post } from '../worktrees/helpers';
import {
  emit,
  finish,
  type Json,
  type Live,
  liveHarness,
  liveOf,
  resultsOf,
  seq,
  write,
} from './live-support';

vi.setConfig({ testTimeout: 60_000 });

let l: Live | undefined;
let fx: Fixture | undefined;
afterEach(async () => {
  await l?.h.close();
  if (l?.data) rmSync(l.data, { recursive: true, force: true });
  await fx?.cleanup();
  l = undefined;
  fx = undefined;
});

describe('changes over the undo store (a run that worked in place)', () => {
  it('lists the file with its lines, opens its diff, offers Undo once the run is over, and Undo puts the file back', async () => {
    l = await liveHarness();
    const target = join(l.h.dir, 'notes.md');
    writeFileSync(target, 'mine');
    const t = await l.h.newThread();
    const sent = await l.h.send(
      t,
      seq(write('notes.md', 'written by the agent'), write('extra.md', 'one\ntwo\n'), emit('changes', {})),
    );
    expect(await finish(l.h, sent.run_id)).toBe('succeeded');

    const [, , made] = await resultsOf(l.h, sent.assistant_message_id);
    const out = made?.result as Json;
    expect(out.ok).toBe(true);
    expect(out.block).toMatch(/^```ancile-surface\nsf_/);
    // The model wrote `{}`: nothing about files or lines is in what was stored.
    expect([...l.store.rows.values()].filter((r) => r.kind === 'changes').map((r) => r.spec)).toEqual([{}]);

    const live = (await liveOf(l, out.surface_id)).live;
    expect(live).toMatchObject({ mode: 'in_place', state: 'ready', can_undo: true, worktree: null });
    expect(live.files).toEqual([
      { path: 'extra.md', status: 'added', additions: 2, deletions: 0 },
      { path: 'notes.md', status: 'modified', additions: 1, deletions: 1 },
    ]);
    expect(live.totals).toEqual({ files: 2, additions: 3, deletions: 1 });
    expect(live.note).toMatch(/put back|removed/);

    const diff = await (await l.app.request(`/surfaces/${out.surface_id}/diff?path=notes.md`)).json();
    expect((diff as Json).patch).toContain('-mine');
    expect((diff as Json).patch).toContain('+written by the agent');
    // Only a path the list holds can be read.
    const outside = await l.app.request(
      `/surfaces/${out.surface_id}/diff?path=${encodeURIComponent('../../etc/passwd')}`,
    );
    expect(outside.status).toBe(404);
    expect(((await outside.json()) as Json).error.code).toBe('surface.diff_not_found');

    // Undo is the undo store's own route.
    const undone = await l.app.request(`/runs/${sent.run_id}/undo`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{}',
    });
    expect(undone.status).toBe(200);
    expect(readFileSync(target, 'utf8')).toBe('mine');
    const after = (await liveOf(l, out.surface_id)).live;
    expect(after).toMatchObject({ state: 'undone', can_undo: false });
  });

  it('is working while the run still writes, with nothing to press yet, and adds the files as it goes', async () => {
    l = await liveHarness();
    const t = await l.h.newThread();
    const sent = await l.h.send(t, seq(write('a.txt', 'a\n'), emit('changes', {}), write('b.txt', 'b\n')));
    // The surface is made after a.txt; the run then waits at the gate for b.txt.
    await l.h.settle(sent.run_id);
    await l.h.call(
      'POST',
      `/approvals/${(await l.h.eventsOf(sent.run_id)).filter((e) => e.type === 'approval.required').at(-1)?.approval_id}`,
      {
        decision: 'approve',
        scope: 'once',
      },
    );
    await l.h.settle(sent.run_id);
    const made = [...l.store.rows.values()].find((r) => r.kind === 'changes');
    expect(made).toBeTruthy();
    const mid = (await liveOf(l, made?.id as string)).live;
    expect(mid).toMatchObject({ mode: 'in_place', state: 'working', can_undo: false });
    expect(mid.files.map((f: Json) => f.path)).toEqual(['a.txt']);
    await finish(l.h, sent.run_id);
    const end = (await liveOf(l, made?.id as string)).live;
    expect(end.state).toBe('ready');
    expect(end.files.map((f: Json) => f.path)).toEqual(['a.txt', 'b.txt']);
  });

  it('refuses changes when the run changed nothing, with the sentence that says what to do, and stores nothing', async () => {
    l = await liveHarness();
    const t = await l.h.newThread();
    const sent = await l.h.send(t, seq(emit('changes', {})));
    expect(await finish(l.h, sent.run_id)).toBe('succeeded');
    const [r] = await resultsOf(l.h, sent.assistant_message_id);
    expect(r?.result).toEqual({
      ok: false,
      what_to_do: 'Nothing has changed in this run, so there is nothing to review. Say so in words.',
    });
    expect(l.store.rows.size).toBe(0);
  });

  it('refuses the changes of a run from another thread', async () => {
    l = await liveHarness();
    const other = await l.h.newThread();
    const first = await l.h.send(other, seq(write('theirs.txt', 'x\n')));
    await finish(l.h, first.run_id);
    const t = await l.h.newThread();
    const sent = await l.h.send(t, seq(write('mine.txt', 'y\n'), emit('changes', { run: first.run_id })));
    expect(await finish(l.h, sent.run_id)).toBe('succeeded');
    const rs = await resultsOf(l.h, sent.assistant_message_id);
    expect((rs[1]?.result as Json).what_to_do).toMatch(/belongs to another thread/);
    expect([...l.store.rows.values()].filter((r) => r.kind === 'changes')).toHaveLength(0);
  });

  it('reads a file list or a diff written in the spec as nothing: the model names a run, never a diff, and is not refused', async () => {
    l = await liveHarness();
    const t = await l.h.newThread();
    const sent = await l.h.send(
      t,
      seq(
        write('a.txt', 'a\n'),
        emit('changes', { run_id: 'current', files: ['made-up.txt'], diff: '--- a/a.txt\n+++ b/a.txt' }),
      ),
    );
    expect(await finish(l.h, sent.run_id)).toBe('succeeded');
    const rs = await resultsOf(l.h, sent.assistant_message_id);
    expect((rs[1]?.result as Json).ok).toBe(true);
    // What is stored names no file and no diff: what is drawn is read from the folder.
    const kept = [...l.store.rows.values()].find((r) => r.kind === 'changes');
    expect(kept?.spec).toEqual({});
    const live = (await liveOf(l, kept?.id as string)).live;
    expect(live.files.map((f: Json) => f.path)).toEqual(['a.txt']);
  });
});

describe('changes over a real git worktree (a run that worked in its own folder)', () => {
  /** A surface for a run, with the changes service over the real worktree service. */
  async function over(run: string) {
    fx = await fixture();
    const f = fx;
    let tick = Date.now();
    const store = new MemorySurfaceStore();
    const changes = new ChangesService({
      worktrees: () => f.service,
      undo: () => null,
      runState: async (id) => f.runs.get(id) ?? 'unknown',
      threadOf: async () => 'thr_1',
      now: () => (tick += 2000), // each read is fresh
    });
    const plan = new PlanService({
      surfaces: store,
      progress: new MemoryProgressStore(),
      workspaceId: 'ws_1',
      runState: async (id) => f.runs.get(id) ?? 'unknown',
      signatures: (id) => changes.signatures(id),
    });
    const s = await store.create({
      workspaceId: 'ws_1',
      threadId: 'thr_1',
      notebookId: null,
      runId: run,
      callId: 'c1',
      kind: 'changes',
      spec: {},
      source: 'model',
      private: false,
      tainted: false,
      wait: false,
      deadline: null,
    });
    const app = new Hono();
    app.route('/', liveRoutes({ surfaces: store, workspaceId: 'ws_1', plan, changes }));
    app.onError(errorHandler as never);
    const read = async () => ((await (await app.request(`/surfaces/${s.id}/live`)).json()) as Json).live;
    return { s, read, app, f };
  }

  async function start() {
    const run = 'run_bravo2';
    const o = await over(run);
    o.f.runs.set('run_alpha1', 'live');
    o.f.runs.set(run, 'live');
    const req = (runId: string) => ({
      runId,
      engine: 'claude-code',
      model: null,
      projectDir: o.f.work,
      slug: 'login fix',
    });
    await o.f.service.acquire(req('run_alpha1'));
    const b = await o.f.service.acquire(req(run));
    return { ...o, b, run };
  }

  it('lists the files with their lines while the run is still writing, then offers Merge, Keep and Discard when it ends', async () => {
    const { read, f, b, run, s, app } = await start();
    writeFileSync(join(b.folder, 'b.txt'), 'bravo\n');
    writeFileSync(join(b.folder, 'new.txt'), 'one\ntwo\n');
    const working = await read();
    expect(working).toMatchObject({ mode: 'worktree', state: 'working' });
    expect(working.files).toEqual([
      { path: 'b.txt', status: 'modified', additions: 1, deletions: 1 },
      { path: 'new.txt', status: 'added', additions: 2, deletions: 0 },
    ]);
    expect(working.worktree.offers).toEqual([]); // nothing to press while it writes
    // The diff of a file git does not know yet, and of one it does.
    const fresh = (await (await app.request(`/surfaces/${s.id}/diff?path=new.txt`)).json()) as Json;
    expect(fresh.patch).toContain('+one');
    const tracked = (await (await app.request(`/surfaces/${s.id}/diff?path=b.txt`)).json()) as Json;
    expect(tracked.patch).toContain('-b');
    expect(tracked.patch).toContain('+bravo');

    f.runs.set(run, 'completed');
    const ready = await read();
    expect(ready).toMatchObject({
      state: 'ready',
      worktree: { id: b.worktree_id, offers: ['merge', 'keep', 'discard'] },
    });
    expect(ready.totals).toEqual({ files: 2, additions: 3, deletions: 1 });
  });

  it('shows a conflict preview, refuses to discard unmerged work silently, then merges cleanly and says merged', async () => {
    const { read, f, b, run } = await start();
    writeFileSync(join(b.folder, 'b.txt'), 'bravo\n');
    f.runs.set(run, 'completed');
    // Someone changes the same file in the project meanwhile.
    await f.commit('b.txt', 'main changed it\n', 'main edit');
    const ready = await read();
    expect(ready.worktree.overlap).toEqual(['b.txt']);
    // The preview is the worktree system's own route, on the id the surface gave.
    const prev = (await (
      await f.app().request(`/worktrees/${ready.worktree.id}/merge-preview`)
    ).json()) as WorktreeMergePreview;
    expect(prev.state).toBe('conflicts');
    expect(prev.conflicts).toEqual(['b.txt']);
    // Discard of unmerged work is refused until the person says so.
    const refused = await f.app().request(`/worktrees/${ready.worktree.id}/actions`, post({ op: 'discard' }));
    expect(refused.status).toBe(409);
    expect(((await refused.json()) as Json).error.code).toBe('worktree.unmerged');
    expect((await read()).state).toBe('ready');
    // Put the project back as it was, and the merge is clean.
    await f.commit('b.txt', 'b\n', 'put it back');
    const merged = (await (
      await f.app().request(`/worktrees/${ready.worktree.id}/actions`, post({ op: 'merge' }))
    ).json()) as WorktreeActionResult;
    expect(merged.card.status).toBe('merged');
    expect(await f.read('b.txt')).toBe('bravo\n');
    expect((await read()).state).toBe('merged');
  });

  it('says kept, then discarded, and offers nothing after', async () => {
    const one = await start();
    writeFileSync(join(one.b.folder, 'only.txt'), 'x\n');
    one.f.runs.set(one.run, 'completed');
    const id = (await one.read()).worktree.id;
    await one.f.app().request(`/worktrees/${id}/actions`, post({ op: 'keep' }));
    expect((await one.read()).state).toBe('kept');
    const gone = await one.f
      .app()
      .request(`/worktrees/${id}/actions`, post({ op: 'discard', confirm_unmerged: true }));
    expect(gone.status).toBe(200);
    const after = await one.read();
    expect(after.state).toBe('discarded');
    expect(after.worktree.offers).toEqual([]);
  });
});
