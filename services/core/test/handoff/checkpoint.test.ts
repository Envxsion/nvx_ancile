/**
 * ------------------------------------------------------------------
 *  Title    |  CC5 item 1: a pack at a clear checkpoint
 *  Ref      |  CC5 · services/core/src/handoff/checkpoint.ts
 *  ID       |  core/test
 * ------------------------------------------------------------------
 *  Purpose  |  A pack is written by itself only when the task state
 *           |  has closed a to-do since the last pack and nothing is
 *           |  running. Not at every thread end, not twice for the
 *           |  same step, never with a model, and only a few are kept.
 *  How      |  The real service over the in-memory Core's task state;
 *           |  the watcher with fake timers.
 * ------------------------------------------------------------------
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { CheckpointWatcher } from '../../src/handoff/checkpoint';
import { CHECKPOINT_GAP_MS, MAX_CHECKPOINTS } from '../../src/handoff/service';
import { type Harness, harness, WORKSPACE_ID } from '../support/harness';
import { packKit, turn, writeState } from './support';

vi.setConfig({ testTimeout: 15_000 });

let h: Harness;
afterEach(async () => {
  vi.useRealTimers();
  await h?.close();
});

async function threadWithTodos() {
  h = await harness({ taskState: {} });
  const t = await h.newThread();
  const a = await turn(h, t, 'Fix the login flow');
  await writeState(h, a.run_id, [
    { kind: 'goal.set', payload: { text: 'Fix the login flow', source: 'person' }, trust: 'person' },
    { kind: 'item.opened', payload: { item_id: 'a', item_kind: 'todo', text: 'Write the failing test' } },
    { kind: 'item.opened', payload: { item_id: 'b', item_kind: 'todo', text: 'Change the handler' } },
    { kind: 'next.set', payload: { text: 'Write the failing test' } },
  ]);
  return { t, run: a.run_id };
}

describe('a pack at a clear checkpoint', () => {
  it('writes when a to-do has been closed and nothing is running, with no model', async () => {
    const { t, run } = await threadWithTodos();
    let drafted = 0;
    const kit = packKit(h, {
      draft: async () => {
        drafted++;
        return null;
      },
    });
    // Nothing closed yet: a thread that merely ends is not a checkpoint.
    expect(await kit.service.checkpoint(t)).toBeNull();
    await writeState(h, run, [{ kind: 'item.closed', payload: { item_id: 'a' } }]);
    const pack = await kit.service.checkpoint(t);
    expect(pack?.trigger).toBe('checkpoint');
    expect(pack?.closed_todos).toBe(1);
    expect(pack?.body.left_to_do).toEqual(['Change the handler']);
    expect(pack?.body.done).toEqual(['Write the failing test']);
    expect(pack?.written_by).toBe('state');
    expect(drafted).toBe(0);
  });

  it('waits while something is running on the thread', async () => {
    const { t, run } = await threadWithTodos();
    let running = true;
    const kit = packKit(h, { busy: async () => running });
    await writeState(h, run, [{ kind: 'item.closed', payload: { item_id: 'a' } }]);
    expect(await kit.service.checkpoint(t)).toBeNull();
    running = false;
    expect((await kit.service.checkpoint(t))?.trigger).toBe('checkpoint');
  });

  it('writes once for a step, again only for the next one, and not twice inside the gap', async () => {
    const { t, run } = await threadWithTodos();
    const kit = packKit(h);
    await writeState(h, run, [{ kind: 'item.closed', payload: { item_id: 'a' } }]);
    expect(await kit.service.checkpoint(t)).not.toBeNull();
    // The same step again, much later: nothing new.
    kit.clock.at = new Date(kit.clock.at.getTime() + 60_000);
    expect(await kit.service.checkpoint(t)).toBeNull();
    // The next step closes straight away: still inside the gap, so it waits.
    await writeState(h, run, [{ kind: 'item.closed', payload: { item_id: 'b' } }]);
    expect(await kit.service.checkpoint(t)).toBeNull();
    kit.clock.at = new Date(kit.clock.at.getTime() + CHECKPOINT_GAP_MS);
    const second = await kit.service.checkpoint(t);
    expect(second?.closed_todos).toBe(2);
    expect(second?.body.left_to_do).toEqual([]);
  });

  it('does nothing when checkpoints are switched off', async () => {
    const { t, run } = await threadWithTodos();
    const kit = packKit(h, { checkpointsOn: async () => false });
    await writeState(h, run, [{ kind: 'item.closed', payload: { item_id: 'a' } }]);
    expect(await kit.service.checkpoint(t)).toBeNull();
    expect((await kit.store.forThread(t, WORKSPACE_ID)).length).toBe(0);
  });

  it('keeps the newest few checkpoints and never trims the ones the person asked for', async () => {
    const { t, run } = await threadWithTodos();
    const kit = packKit(h);
    await kit.call('POST', `/threads/${t}/handoff-packs`, {});
    for (let i = 0; i < MAX_CHECKPOINTS + 2; i++) {
      await writeState(h, run, [
        { kind: 'item.opened', payload: { item_id: `x${i}`, item_kind: 'todo', text: `Step ${i}` } },
        { kind: 'item.closed', payload: { item_id: `x${i}` } },
      ]);
      kit.clock.at = new Date(kit.clock.at.getTime() + CHECKPOINT_GAP_MS + 1000);
      expect(await kit.service.checkpoint(t)).not.toBeNull();
    }
    const kept = await kit.store.forThread(t, WORKSPACE_ID);
    expect(kept.filter((p) => p.trigger === 'checkpoint')).toHaveLength(MAX_CHECKPOINTS);
    expect(kept.filter((p) => p.trigger === 'person')).toHaveLength(1);
  });
});

describe('the checkpoint watcher', () => {
  it('waits for a quiet moment after the last change, then checks once', async () => {
    vi.useFakeTimers();
    const checked: string[] = [];
    const w = new CheckpointWatcher({
      check: async (id) => void checked.push(id),
      busy: async () => false,
      delayMs: 3000,
    });
    w.touch('thr_1');
    w.touch('thr_1');
    await vi.advanceTimersByTimeAsync(2000);
    w.touch('thr_1');
    await vi.advanceTimersByTimeAsync(2999);
    expect(checked).toEqual([]);
    await vi.advanceTimersByTimeAsync(2);
    expect(checked).toEqual(['thr_1']);
    w.stop();
  });

  it('tries again while the thread is busy, and gives up after a while', async () => {
    vi.useFakeTimers();
    const checked: string[] = [];
    let busy = true;
    const w = new CheckpointWatcher({
      check: async (id) => void checked.push(id),
      busy: async () => busy,
      delayMs: 1000,
      maxTries: 4,
    });
    w.touch('thr_1');
    await vi.advanceTimersByTimeAsync(2500);
    expect(checked).toEqual([]);
    busy = false;
    await vi.advanceTimersByTimeAsync(1000);
    expect(checked).toEqual(['thr_1']);
    // A thread that stays busy is let go after maxTries.
    busy = true;
    checked.length = 0;
    w.touch('thr_2');
    await vi.advanceTimersByTimeAsync(10_000);
    busy = false;
    await vi.advanceTimersByTimeAsync(10_000);
    expect(checked).toEqual([]);
    w.stop();
  });
});
