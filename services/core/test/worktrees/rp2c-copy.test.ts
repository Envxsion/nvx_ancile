/**
 * RP2c item 4: Claude Code continues in a copy. A resumed session is bound to its folder; when another live run is
 * writing there, the person is offered "Continue in a copy": a fresh session in a worktree, started with a handoff
 * pack built from the old session (CC5's real builder over the in-memory Core), and a seam line saying so. Real git
 * in temporary folders; the Claude Code bridge is a recorder.
 */
import { readFile, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { WorktreeCard } from '@nvx/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { armedPackFor, armPack, handoffAsk, hasAsk } from '../../src/handoff/ask';
import { packKit, turn, writeState } from '../handoff/support';
import { type Harness, harness } from '../support/harness';
import { type Fixture, fixture, post, sh } from './helpers';

vi.setConfig({ testTimeout: 60_000 });

let h: Harness;
let fx: Fixture;
let kit: ReturnType<typeof packKit>;
let thread: string;
let bridge: { threadId: string; folder: string }[];
let paused: string[];
let privateThread = false;

beforeEach(async () => {
  bridge = [];
  paused = [];
  privateThread = false;
  h = await harness({ taskState: {} });
  thread = await h.newThread();
  const first = await turn(h, thread, 'Rename the session cookie');
  await writeState(h, first.run_id, [
    { kind: 'goal.set', payload: { text: 'Rename the session cookie', source: 'person' }, trust: 'person' },
    { kind: 'next.set', payload: { text: 'Change the writer' } },
  ]);
  kit = packKit(h, { keepsLocal: async () => privateThread });
  fx = await fixture({
    deps: {
      pauseRun: async (id) => {
        paused.push(id);
        fx.runs.set(id, 'ended');
      },
      copy: {
        writePack: async (threadId) => (await kit.service.write(threadId, 'person')).pack,
        readyPack: async (packId) => void (await kit.service.load(packId, { target: 'claude_code' })),
        pointThreadAt: async (threadId, folder) => void bridge.push({ threadId, folder }),
        armPack,
      },
    },
  });
});
afterEach(async () => {
  await h?.close();
  await fx.cleanup();
});

/** Run O writes in the project folder; run R is a resumed Claude Code session bound to the same folder. */
async function sharing() {
  fx.runs.set('run_other01', 'live');
  fx.runs.set('run_resume2', 'live');
  await fx.service.acquire({ runId: 'run_other01', engine: 'builtin', projectDir: fx.work });
  return fx.service.acquire({
    runId: 'run_resume2',
    engine: 'claude-code',
    projectDir: fx.work,
    inPlaceOnly: true,
    bound: true,
    threadId: thread,
  });
}
const list = async (runId: string) =>
  (await (await fx.app().request(`/worktrees?run_id=${runId}`)).json()) as {
    items: WorktreeCard[];
    shared: { run_id: string; thread_id: string; other_run_id: string; message: string }[];
  };

describe('the offer', () => {
  it('a resumed session that shares a folder with a live run is offered a copy, in words, and still runs as before', async () => {
    const got = await sharing();
    expect(got.folder).toBe(fx.work);
    expect(got.mode).toBe('in_place');
    const l = await list('run_resume2');
    expect(l.shared).toEqual([
      expect.objectContaining({ run_id: 'run_resume2', thread_id: thread, other_run_id: 'run_other01' }),
    ]);
    expect(l.shared[0]?.message).toMatch(/another run is writing in this folder/);
    expect(l.shared[0]?.message).toMatch(/Continue in a copy/);
  });

  it('is withdrawn once the other run is not writing there any more', async () => {
    await sharing();
    fx.runs.set('run_other01', 'completed');
    expect((await list('run_resume2')).shared).toEqual([]);
  });

  it('a session alone in its folder, and a fresh one (which simply gets a copy), are not offered anything', async () => {
    fx.runs.set('run_resume2', 'live');
    await fx.service.acquire({
      runId: 'run_resume2',
      engine: 'claude-code',
      projectDir: fx.work,
      inPlaceOnly: true,
      bound: true,
      threadId: thread,
    });
    expect((await list('run_resume2')).shared).toEqual([]);
    fx.runs.set('run_other01', 'live');
    fx.runs.set('run_fresh003', 'live');
    await fx.service.acquire({ runId: 'run_other01', engine: 'builtin', projectDir: fx.work });
    const fresh = await fx.service.acquire({
      runId: 'run_fresh003',
      engine: 'claude-code',
      projectDir: fx.work,
      threadId: thread,
    });
    expect(fresh.mode).toBe('worktree');
    expect((await list('run_fresh003')).shared).toEqual([]);
  });
});

describe('Continue in a copy', () => {
  it('writes a handoff from the old session, makes a copy, points the thread at it and arms the pack for the next turn', async () => {
    await sharing();
    const res = await fx.app().request('/worktrees/continue-in-copy', post({ run_id: 'run_resume2' }));
    expect(res.status).toBe(200);
    const done = (await res.json()) as { card: WorktreeCard; seam: string };
    // The old run was stopped first, its work kept, so two sessions never write for one thread.
    expect(paused).toEqual(['run_resume2']);
    // A copy of the project on a branch of its own, away from the folder the other run is writing in.
    expect(done.card.mode).toBe('worktree');
    expect(done.card.path).not.toBe(fx.work);
    expect(done.card.branch).toMatch(/^ancile\//);
    // The thread now points at the copy (its next turn is a new session there).
    expect(bridge).toEqual([{ threadId: thread, folder: done.card.path }]);
    // The seam says so, in 12-hour time, and names the handoff.
    expect(done.seam).toMatch(/^Continued in a copy · from a handoff written at \d{1,2}:\d{2} (am|pm)/);
    expect(done.card.seam).toBe(done.seam);
    // The pack is the real one: the old session's goal and next step, as data, ready for the next turn only.
    const packs = (
      await kit.call<{ packs: { pack: { id: string } }[] }>('GET', `/threads/${thread}/handoff-packs`)
    ).body;
    const id = packs.packs[0]?.pack.id as string;
    const claudeText = await kit.service.claudeText(id);
    expect(claudeText.text).toContain('Rename the session cookie');
    expect(claudeText.text).toContain('Change the writer');
    expect(armedPackFor(thread)).toBe(id);
  });

  it('the next turn takes the copy as its folder, as its own run, and what it writes never reaches the other run', async () => {
    await sharing();
    const done = (await (
      await fx.app().request('/worktrees/continue-in-copy', post({ run_id: 'run_resume2' }))
    ).json()) as { card: WorktreeCard };
    fx.runs.set('run_next004', 'live');
    const got = await fx.service.acquire({
      runId: 'run_next004',
      engine: 'claude-code',
      projectDir: done.card.path,
      inPlaceOnly: true,
      bound: true,
      threadId: thread,
    });
    expect(got.mode).toBe('worktree');
    expect(got.folder).toBe(done.card.path);
    expect(got.worktree_id).toBe(done.card.id);
    await writeFile(join(got.folder, 'copy-only.txt'), 'in the copy\n');
    await expect(stat(join(fx.work, 'copy-only.txt'))).rejects.toThrow();
    // The copy is the new run's: its card follows it, and its work is saved with its trailers when it ends.
    fx.runs.set('run_next004', 'completed');
    const card = (await (await fx.app().request(`/worktrees/${done.card.id}`)).json()) as WorktreeCard;
    expect(card.run_id).toBe('run_next004');
    expect(card.status).toBe('finished');
    expect(card.seam).toMatch(/^Continued in a copy/);
    expect(sh(fx.work, 'log', '-1', '--format=%B', card.branch as string)).toMatch(/Ancile-Run: run_next004/);
  });

  it('a copy nobody takes up is not held for ever', async () => {
    await sharing();
    const done = (await (
      await fx.app().request('/worktrees/continue-in-copy', post({ run_id: 'run_resume2' }))
    ).json()) as { card: WorktreeCard };
    // The card reads as waiting, and the daily pass leaves it alone while it is fresh.
    expect(done.card.status).toBe('running');
    expect(await fx.service.tidy()).toEqual({ removed: 0, kept: 0 });
  });

  it('a thread that keeps its data on this computer is refused before anything is made', async () => {
    await sharing();
    privateThread = true;
    const res = await fx.app().request('/worktrees/continue-in-copy', post({ run_id: 'run_resume2' }));
    expect(res.status).toBe(403);
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe('handoff.stays_here');
    expect(bridge).toEqual([]);
    expect(paused).toEqual([]);
    expect(await fx.service.store.all()).toHaveLength(0);
  });

  it('with nothing to continue it says so', async () => {
    const res = await fx.app().request('/worktrees/continue-in-copy', post({ run_id: 'run_nothing' }));
    expect(res.status).toBe(409);
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe(
      'worktree.nothing_to_continue',
    );
  });

  it('a run that will not stop is not copied from: nothing is made and the folder is untouched', async () => {
    await sharing();
    const stubborn = await fixture({
      deps: {
        pauseRun: async () => undefined,
        copy: {
          writePack: async (id) => (await kit.service.write(id, 'person')).pack,
          readyPack: async () => undefined,
          pointThreadAt: async () => undefined,
        },
        stopMs: 50,
        pollMs: 10,
      },
    });
    try {
      stubborn.runs.set('run_other01', 'live');
      stubborn.runs.set('run_resume2', 'live');
      await stubborn.service.acquire({ runId: 'run_other01', engine: 'builtin', projectDir: stubborn.work });
      await stubborn.service.acquire({
        runId: 'run_resume2',
        engine: 'claude-code',
        projectDir: stubborn.work,
        inPlaceOnly: true,
        bound: true,
        threadId: thread,
      });
      const res = await stubborn
        .app()
        .request('/worktrees/continue-in-copy', post({ run_id: 'run_resume2' }));
      expect(res.status).toBe(409);
      expect(((await res.json()) as { error: { code: string } }).error.code).toBe('worktree.running');
      expect(await stubborn.service.store.all()).toHaveLength(0);
    } finally {
      await stubborn.cleanup();
    }
  });

  it('the person’s own file in the project is untouched, and the copy started from the last commit', async () => {
    await sharing();
    await writeFile(join(fx.work, 'mine.txt'), 'uncommitted\n');
    await writeFile(join(fx.work, 'b.txt'), 'edited and not committed\n');
    const done = (await (
      await fx.app().request('/worktrees/continue-in-copy', post({ run_id: 'run_resume2' }))
    ).json()) as { card: WorktreeCard };
    expect(await readFile(join(fx.work, 'mine.txt'), 'utf8')).toBe('uncommitted\n');
    await expect(stat(join(done.card.path, 'mine.txt'))).rejects.toThrow();
    expect(await readFile(join(done.card.path, 'b.txt'), 'utf8')).toBe('b\n');
    expect(done.card.notes.join(' ')).toMatch(/not in this folder/);
  });
});

describe('the pack goes with the next turn, once', () => {
  it('an armed pack is what the next Claude Code turn asks for, and is used up by it', () => {
    armPack('thr_x', 'hop_1');
    expect(hasAsk({}, 'thr_x')).toBe(true);
    expect(hasAsk({}, 'thr_y')).toBe(false);
    expect(handoffAsk({}, 'thr_x')).toEqual({ packId: 'hop_1' });
    expect(hasAsk({}, 'thr_x')).toBe(false);
    // The person's own choice of a pack wins, and an unarmed turn is as before.
    armPack('thr_x', 'hop_1');
    expect(handoffAsk({ handoff_pack_id: 'hop_2' }, 'thr_x')).toEqual({ packId: 'hop_2' });
    expect(handoffAsk({ handoff_run_id: 'run_1' })).toEqual({ runId: 'run_1' });
  });
});
