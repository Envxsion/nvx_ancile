/**
 * ------------------------------------------------------------------
 *  Title    |  Undo's checkpoints in the one history (HI1)
 *  Ref      |  spec LB5 (item 4) · HI1 section 6
 *  ID       |  core/test
 * ------------------------------------------------------------------
 *  Purpose  |  A folder's checkpoints list newest first, say who made
 *           |  each (an agent with its run and model, or you), compare
 *           |  with how the folder is now, and Restore goes back to one
 *           |  as a new checkpoint (so the history's own Undo works).
 *           |  The storage size is read for the one storage control.
 * ------------------------------------------------------------------
 */
import { afterEach, describe, expect, it } from 'vitest';
import { HistoryMarks, HistoryService } from '../../src/history/service';
import { MemorySettings } from '../../src/settings';
import { CheckpointHistory } from '../../src/undo/historyAdapter';
import { type Harness, harness } from './harness';

let h: Harness;
afterEach(() => h?.cleanup());

describe('the checkpoint kind', () => {
  it('lists, compares, restores as a new version, and reads its size', async () => {
    h = harness();
    h.put('a.txt', 'one');
    h.runFor('run_1', 'msg_1');
    await h.step('run_1', 'c1', () => h.put('a.txt', 'two'), 'fs_write');
    await h.step('run_1', 'c2', () => h.put('b.txt', 'new'), 'terminal_run');
    const store = await h.svc.openStore(h.folder);
    const service = new HistoryService({
      adapters: [new CheckpointHistory(h.svc)],
      marks: new HistoryMarks(new MemorySettings()),
    });

    const list = await service.list('checkpoint', store.id);
    expect(list.planned).toBeNull();
    // Newest first: the step, the step, the baseline.
    expect(list.items.length).toBe(3);
    expect(list.items[0]?.marks).toContain('current');
    expect(list.items[0]?.author).toMatchObject({
      kind: 'agent',
      name: 'builtin',
      run: 'run_1',
      model: 'fake/model',
    });
    expect(list.items[0]?.actions).not.toContain('delete');

    // Compare the baseline with now: the two changed files.
    const baseline = list.items[2]?.version_id as string;
    const diff = await service.diff('checkpoint', store.id, baseline);
    expect(diff.form).toBe('patch');
    expect(diff.patch).toContain('+two');
    expect(diff.patch).toContain('b/b.txt');

    // Restore goes back to the baseline as a new checkpoint; the old head stays in the list.
    const restored = await service.restore('checkpoint', store.id, baseline);
    expect(restored.outcome).toBe('restored');
    expect(h.read('a.txt').toString()).toBe('one');
    const after = await service.list('checkpoint', store.id);
    expect(after.items.length).toBeGreaterThan(list.items.length);
    expect(after.items.some((i) => i.version_id === list.items[0]?.version_id)).toBe(true);

    const size = await new CheckpointHistory(h.svc).size();
    expect(size.bytes).toBeGreaterThan(0);
    expect(size.count).toBe(after.items.length);
  });
});
