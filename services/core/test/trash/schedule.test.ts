/**
 * The daily pass (trash/schedule.ts): it waits while a run is active, applies the storage limits
 * only after a pass that ran, and tries again in 15 minutes when it waited or failed.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { dailyPass, scheduleDailyPass } from '../../src/trash/schedule';

const swept = {
  purged: { notebook: 0, note: 0, source: 0, thread: 0 },
  failed: [] as ('source' | 'thread')[],
};

function fakes(result: 'ran' | 'waited' | 'throws' | 'failed') {
  const calls = { sweep: 0, enforce: 0 };
  const trash = {
    sweep: async () => {
      calls.sweep++;
      if (result === 'throws') throw new Error('database is away');
      if (result === 'waited') return null;
      return { ...swept, failed: result === 'failed' ? (['source'] as const) : [] };
    },
  };
  const storage = {
    enforce: async () => {
      calls.enforce++;
      return { trash: { items: 0, bytes: 0 }, versions: { removed: 0, bytes: 0 } };
    },
  };
  return { calls, deps: { trash: trash as never, storage: storage as never } };
}

describe('dailyPass', () => {
  it('applies the storage limits after a pass that ran', async () => {
    const f = fakes('ran');
    expect(await dailyPass(f.deps)).not.toBeNull();
    expect(f.calls).toEqual({ sweep: 1, enforce: 1 });
  });

  it('does nothing more while a run is active', async () => {
    const f = fakes('waited');
    expect(await dailyPass(f.deps)).toBeNull();
    expect(f.calls).toEqual({ sweep: 1, enforce: 0 });
  });

  it('still removes by age when there is no storage policy', async () => {
    const f = fakes('ran');
    expect(await dailyPass({ trash: f.deps.trash })).not.toBeNull();
  });
});

describe('scheduleDailyPass', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('runs soon after start, then daily', async () => {
    const f = fakes('ran');
    const stop = scheduleDailyPass(f.deps, { firstMs: 1000, everyMs: 10_000, retryMs: 100 });
    await vi.advanceTimersByTimeAsync(999);
    expect(f.calls.sweep).toBe(0);
    await vi.advanceTimersByTimeAsync(1);
    expect(f.calls.sweep).toBe(1);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(f.calls.sweep).toBe(2);
    stop();
    await vi.advanceTimersByTimeAsync(50_000);
    expect(f.calls.sweep).toBe(2);
  });

  it('tries again in 15 minutes when it waited for a run, failed in a kind, or threw', async () => {
    for (const result of ['waited', 'failed', 'throws'] as const) {
      const f = fakes(result);
      const stop = scheduleDailyPass(f.deps, { firstMs: 10, everyMs: 1_000_000, retryMs: 500 });
      await vi.advanceTimersByTimeAsync(10);
      expect(f.calls.sweep, result).toBe(1);
      await vi.advanceTimersByTimeAsync(500);
      expect(f.calls.sweep, result).toBe(2);
      stop();
    }
  });

  it('uses 5 minutes, 24 hours and 15 minutes when none is given', async () => {
    const f = fakes('waited');
    const stop = scheduleDailyPass(f.deps);
    await vi.advanceTimersByTimeAsync(5 * 60_000 - 1);
    expect(f.calls.sweep).toBe(0);
    await vi.advanceTimersByTimeAsync(1);
    expect(f.calls.sweep).toBe(1);
    await vi.advanceTimersByTimeAsync(15 * 60_000);
    expect(f.calls.sweep).toBe(2);
    stop();
  });
});
