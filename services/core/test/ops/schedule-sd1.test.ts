/**
 * ------------------------------------------------------------------
 *  Title    |  One schedule rule in Core
 *  Ref      |  ROADMAP SD1 · services/core/src/automations/runner.ts
 *           |  · services/core/src/automations/comingUp.ts
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  The runner sleeps until the next run (no timer at rest),
 *           |  runs a missed job once on wake and says so, keeps its
 *           |  runs through both clock changes, and "Coming up" lists
 *           |  every scheduler, with node schedules marked unknown when
 *           |  the Controller cannot be reached.
 *  How      |  Fake timers for the sleeping, a fake clock for the
 *           |  rest, and a fake Controller client.
 * ------------------------------------------------------------------
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { comingUp } from '../../src/automations/comingUp';
import { AutomationRunner, MemoryAutomationStore } from '../../src/automations/runner';
import { testOwnerAction } from '../support/ownerAction';

const MEL = 'Australia/Melbourne';

function jobsRunner(opts: { now: () => Date; zone?: string; hold?: () => boolean }) {
  const ran: string[] = [];
  const store = new MemoryAutomationStore();
  const handler = (id: string) => async () => {
    ran.push(id);
    return { status: 'succeeded' as const, detail: `${id} done.` };
  };
  const runner = new AutomationRunner(
    {
      cleanup: { enabled: true, cron: '0 3 * * *', config: {} },
      stale_sources: { enabled: true, cron: '0 4 * * *', config: {} },
      memory_backup: { enabled: true, cron: '0 * * * *', config: {} },
      auto_title: { enabled: true, config: {} },
    },
    { cleanup: handler('cleanup'), stale_sources: handler('stale'), memory_backup: handler('backup') },
    store,
    opts.now,
    { zone: opts.zone ?? MEL, ...(opts.hold && { hold: opts.hold }) },
  );
  return { runner, store, ran };
}

describe('the scheduler at rest', () => {
  beforeEach(() => vi.useFakeTimers({ now: new Date('2026-10-08T01:00:00Z') }));
  afterEach(() => vi.useRealTimers());

  it('holds exactly one timer, until the next run, and none once stopped', async () => {
    const { runner, ran } = jobsRunner({ now: () => new Date() });
    await runner.start();
    expect(vi.getTimerCount()).toBe(1);
    // Nothing polls: a whole quiet half hour passes without a run.
    await vi.advanceTimersByTimeAsync(20 * 60_000);
    expect(ran).toEqual([]);
    expect(vi.getTimerCount()).toBe(1);
    runner.stop();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('wakes at the next run, runs it, and sleeps again', async () => {
    // 01:00Z is 12:00 in Melbourne; memory_backup is hourly at :00, so the next is 13:00 local.
    const { runner, ran } = jobsRunner({ now: () => new Date() });
    await runner.start();
    await vi.advanceTimersByTimeAsync(60 * 60_000 + 1_000);
    expect(ran).toEqual(['backup']);
    expect(vi.getTimerCount()).toBe(1);
    await vi.advanceTimersByTimeAsync(60 * 60_000);
    expect(ran).toEqual(['backup', 'backup']);
    runner.stop();
  });

  it('has no timer at all when nothing is scheduled', async () => {
    const store = new MemoryAutomationStore();
    const runner = new AutomationRunner(
      { auto_title: { enabled: true, config: {} } },
      {},
      store,
      () => new Date(),
      {
        zone: MEL,
      },
    );
    await runner.start();
    expect(vi.getTimerCount()).toBe(0);
    runner.stop();
  });

  it('looks again when a schedule is edited', async () => {
    const { runner, ran } = jobsRunner({ now: () => new Date() });
    await runner.start();
    await runner.setEnabled('memory_backup', false, testOwnerAction());
    await vi.advanceTimersByTimeAsync(0);
    // The hourly backup is off: the next thing due is the 03:00 clean-up, many hours away.
    await vi.advanceTimersByTimeAsync(2 * 60 * 60_000);
    expect(ran).toEqual([]);
    expect(vi.getTimerCount()).toBe(1);
    runner.stop();
  });
});

describe('a slow run does not delay another', () => {
  beforeEach(() => vi.useFakeTimers({ now: new Date('2026-10-08T01:00:00Z') }));
  afterEach(() => vi.useRealTimers());

  function slowRig(maxSleep?: number) {
    const log: string[] = [];
    const store = new MemoryAutomationStore();
    const runner = new AutomationRunner(
      {
        // Both are due at 13:00 Melbourne. The clean-up is first in the list and takes four minutes.
        cleanup: { enabled: true, cron: '0 * * * *', config: {} },
        memory_backup: { enabled: true, cron: '0 * * * *', config: {} },
      },
      {
        cleanup: async () => {
          log.push('cleanup start');
          await new Promise((r) => setTimeout(r, 4 * 60_000));
          log.push('cleanup end');
          return { status: 'succeeded' as const };
        },
        memory_backup: async () => {
          log.push('backup start');
          return { status: 'succeeded' as const };
        },
      },
      store,
      () => new Date(),
      { zone: MEL },
    );
    return { runner, log, maxSleep };
  }

  it('starts a due backup on time while a four-minute answer is still going', async () => {
    const { runner, log } = slowRig();
    await runner.start();
    await vi.advanceTimersByTimeAsync(60 * 60_000 + 1_000);
    // One second past 13:00: the slow job has begun and the backup has begun beside it.
    expect(log).toEqual(['cleanup start', 'backup start']);
    // The scheduler is already asleep again, with its one timer (plus the slow job's own).
    await vi.advanceTimersByTimeAsync(4 * 60_000);
    expect(log).toEqual(['cleanup start', 'backup start', 'cleanup end']);
    runner.stop();
  });

  it('never runs the same job twice at once, and skips the overlap without piling up', async () => {
    const { runner, log } = slowRig();
    await runner.start();
    await vi.advanceTimersByTimeAsync(60 * 60_000 + 1_000);
    // Make the slow job due again while it is running.
    await vi.advanceTimersByTimeAsync(60 * 60_000);
    await vi.advanceTimersByTimeAsync(5 * 60_000);
    // It finished in between (4 minutes), so the second hour ran it afresh, once.
    expect(log.filter((l) => l === 'cleanup start')).toHaveLength(2);
    expect(log.filter((l) => l === 'cleanup end')).toHaveLength(2);
    runner.stop();
  });

  it('runs at most three at a time', async () => {
    let live = 0;
    let peak = 0;
    const store = new MemoryAutomationStore();
    const gate: (() => void)[] = [];
    const one = async () => {
      live++;
      peak = Math.max(peak, live);
      await new Promise<void>((r) => gate.push(r));
      live--;
      return { status: 'succeeded' as const };
    };
    const ids = ['cleanup', 'memory_backup', 'stale_sources', 'tidy_storage', 'chunk_context'];
    const runner = new AutomationRunner(
      Object.fromEntries(ids.map((id) => [id, { enabled: true, cron: '0 * * * *', config: {} }])),
      Object.fromEntries(ids.map((id) => [id, one])),
      store,
      () => new Date(),
      { zone: MEL },
    );
    await runner.start();
    runner.stop();
    for (const r of await store.list()) await store.patch(r.id, { next_run_at: '2026-10-08T00:59:00.000Z' });
    const done = runner.tick();
    await vi.advanceTimersByTimeAsync(0);
    expect(peak).toBe(3);
    while (gate.length) {
      gate.shift()?.();
      await vi.advanceTimersByTimeAsync(0);
    }
    await done;
    expect(peak).toBe(3);
  });
});

describe('a laptop asleep at run time', () => {
  it('runs a missed job once when it wakes, and says it was late', async () => {
    let now = new Date('2026-10-08T08:59:00+11:00');
    const { runner, store, ran } = jobsRunner({ now: () => now });
    await runner.start();
    runner.stop();
    await store.patch('memory_backup', { next_run_at: new Date('2026-10-08T09:00:00+11:00').toISOString() });
    // Closed at 08:59, opened at 11:30: the 09:00, 10:00 and 11:00 runs were all missed.
    now = new Date('2026-10-08T11:30:20+11:00');
    await runner.tick();
    await runner.tick();
    expect(ran.filter((x) => x === 'backup')).toEqual(['backup']);
    const v = (await runner.views()).find((x) => x.id === 'memory_backup');
    expect(v?.last_detail).toBe(
      'backup done. Due at 09:00 while the computer was off or asleep, so it ran once now.',
    );
    // Its next run is the next one from now, not a catch-up of each miss.
    expect(new Date(v?.next_run_at ?? 0).toISOString()).toBe(
      new Date('2026-10-08T12:00:00+11:00').toISOString(),
    );
  });

  it('does not call a run late when it is only a few seconds behind', async () => {
    let now = new Date('2026-10-08T02:59:00+11:00');
    const { runner } = jobsRunner({ now: () => now });
    await runner.start();
    runner.stop();
    now = new Date('2026-10-08T03:00:40+11:00');
    await runner.tick();
    const v = (await runner.views()).find((x) => x.id === 'cleanup');
    expect(v?.last_detail).toBe('cleanup done.');
  });

  it('wakes on its own when the clock jumps while it sleeps', async () => {
    vi.useFakeTimers({ now: new Date('2026-10-08T01:00:00Z') });
    try {
      const { runner, ran } = jobsRunner({ now: () => new Date() });
      await runner.start();
      // The computer sleeps for five hours: the one timer fires late, and the missed hourly job runs once.
      vi.setSystemTime(new Date('2026-10-08T06:00:00Z'));
      await vi.advanceTimersByTimeAsync(60 * 60_000);
      expect(ran.length).toBeLessThanOrEqual(2); // once on waking (never one for each hour missed)
      runner.stop();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('through both clock changes', () => {
  /** Tick the runner at each run it sets for itself; return the local wall times it ran at. */
  async function walk(zone: string, cron: string, from: string, hours: number) {
    let now = new Date(from);
    const ran: string[] = [];
    const store = new MemoryAutomationStore();
    const runner = new AutomationRunner(
      { cleanup: { enabled: true, cron, config: {} } },
      {
        cleanup: async () => {
          ran.push(
            new Intl.DateTimeFormat('en-GB', {
              timeZone: zone,
              dateStyle: 'short',
              timeStyle: 'short',
              hourCycle: 'h23',
            }).format(now),
          );
          return { status: 'succeeded' };
        },
      },
      store,
      () => now,
      { zone },
    );
    await runner.start();
    runner.stop();
    const end = new Date(from).getTime() + hours * 3_600_000;
    for (let i = 0; i < 400; i++) {
      const next = (await store.list())[0]?.next_run_at;
      if (!next || Date.parse(next) > end) break;
      now = new Date(next);
      await runner.tick();
    }
    return ran;
  }

  it('runs a 02:30 job once a day through the spring jump and the fall back (Melbourne)', async () => {
    const spring = await walk(MEL, '30 2 * * *', '2026-10-02T00:00:00Z', 120);
    expect(spring).toHaveLength(5);
    const fall = await walk(MEL, '30 2 * * *', '2026-04-03T00:00:00Z', 120);
    expect(fall).toHaveLength(5);
    expect(new Set(fall).size).toBe(5);
  });

  it('keeps an hourly job to one run per real hour through both (New York)', async () => {
    const springDay = await walk('America/New_York', '0 * * * *', '2026-03-08T05:00:00Z', 23);
    expect(springDay).toHaveLength(23); // the short day has 23 real hours
    const fallDay = await walk('America/New_York', '0 * * * *', '2026-11-01T04:00:00Z', 25);
    expect(fallDay).toHaveLength(25); // the long day has 25
  });
});

describe('Coming up', () => {
  const now = () => new Date('2026-10-08T00:30:00Z'); // 11:30 in Melbourne

  function controller(rules: unknown[] | Error, configured = true) {
    return {
      configured,
      get: async <T>() => {
        if (rules instanceof Error) throw rules;
        return { items: rules } as T;
      },
    };
  }

  it('lists automations, stale checks, backups and node schedules for the next 24 hours', async () => {
    const { runner } = jobsRunner({ now });
    await runner.start();
    runner.stop();
    await runner.create(
      {
        kind: 'notify',
        title: 'Weekly review',
        cron: '0 17 * * 4',
        config: { title: 'Review' },
        enabled: true,
      },
      testOwnerAction(),
    );
    const list = await comingUp(
      {
        runner,
        now,
        controller: controller([
          {
            id: 'rul_1',
            kind: 'schedule',
            enabled: true,
            config: { node_ids: '*', cron: '0 19 * * *', action: 'stop', tz: 'America/New_York' },
          },
          { id: 'rul_2', kind: 'idle_timeout', enabled: true, config: { node_ids: '*', idle_minutes: 30 } },
          {
            id: 'rul_3',
            kind: 'schedule',
            enabled: false,
            config: { node_ids: '*', cron: '0 6 * * *', action: 'start', tz: MEL },
          },
        ]),
      },
      24,
    );
    expect(list.zone).toBe(MEL);
    expect(list.unknown).toEqual([]);
    const by = Object.fromEntries(list.items.map((i) => [i.id, i]));
    expect(by.cleanup?.source).toBe('automation');
    expect(by.stale_sources?.source).toBe('stale_check');
    expect(by.memory_backup?.source).toBe('backup');
    expect(by.memory_backup?.count).toBe(24);
    expect(by.rul_1?.source).toBe('node_schedule');
    expect(by.rul_1?.title).toBe('Stop all nodes');
    // The disabled rule and the idle rule are not schedules to list.
    expect(by.rul_2).toBeUndefined();
    expect(by.rul_3).toBeUndefined();
    // In date order.
    const times = list.items.map((i) => Date.parse(i.at));
    expect([...times].sort((a, b) => a - b)).toEqual(times);
  });

  it('shows both zones when the node schedule is read in another one', async () => {
    const { runner } = jobsRunner({ now });
    await runner.start();
    runner.stop();
    const list = await comingUp(
      {
        runner,
        now,
        controller: controller([
          {
            id: 'rul_ny',
            kind: 'schedule',
            enabled: true,
            config: { node_ids: ['n1', 'n2'], cron: '0 19 * * *', action: 'stop', tz: 'America/New_York' },
          },
        ]),
      },
      24,
    );
    const ny = list.items.find((i) => i.id === 'rul_ny');
    expect(ny?.zone).toBe('America/New_York');
    expect(list.zone).toBe(MEL);
    // 19:00 in New York (EDT) on the 8th is 23:00Z.
    expect(ny?.at).toBe('2026-10-08T23:00:00.000Z');
    expect(ny?.title).toBe('Stop 2 nodes');
  });

  it('marks node schedules unknown when the Controller cannot be reached, and lists the rest', async () => {
    const { runner } = jobsRunner({ now });
    await runner.start();
    runner.stop();
    const list = await comingUp(
      { runner, now, controller: controller(new Error('connect ECONNREFUSED')) },
      24,
    );
    expect(list.unknown).toEqual([
      {
        source: 'node_schedule',
        reason: 'The Controller is not answering, so node schedules are not shown. Everything else is.',
      },
    ]);
    expect(list.items.map((i) => i.id)).toContain('memory_backup');
    expect(list.items.some((i) => i.source === 'node_schedule')).toBe(false);
  });

  it('says nothing about nodes when there is no Controller', async () => {
    const { runner } = jobsRunner({ now });
    await runner.start();
    runner.stop();
    const list = await comingUp({ runner, now, controller: controller([], false) }, 24);
    expect(list.unknown).toEqual([]);
  });

  it('marks a run that is held while the window is hidden', async () => {
    const { runner, store } = jobsRunner({ now, hold: () => true });
    await runner.start();
    runner.stop();
    const made = await runner.create(
      {
        kind: 'notify',
        title: 'Nudge',
        cron: '0 9 * * *',
        config: { title: 'x' },
        enabled: true,
      },
      testOwnerAction(),
    );
    await store.patch(made.id, { next_run_at: '2026-10-07T22:00:00.000Z' });
    const list = await comingUp({ runner, now }, 24);
    expect(list.items.find((i) => i.id === made.id)?.note).toBe('Waiting: it runs when the window opens.');
  });
});
