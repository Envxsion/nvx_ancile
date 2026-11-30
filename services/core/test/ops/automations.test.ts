/**
 * Phase 5: cron schedules, the automations runner, and the self-diagnostic.
 */
import { describe, expect, it } from 'vitest';
import { cronWords, nextRun, parseCron, scheduleProblem } from '../../src/automations/cron';
import { AutomationRunner, MemoryAutomationStore } from '../../src/automations/runner';
import { userJobs } from '../../src/automations/userJobs';
import { type CheckSpec, DiagnosticRunner } from '../../src/diagnostics/runner';
import { testOwnerAction } from '../support/ownerAction';

const at = (s: string) => new Date(s);
const iso = (d: Date | null) => {
  if (!d) return null;
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
};

describe('cron', () => {
  it('finds the next minute a schedule allows (local time)', () => {
    const from = at('2026-10-08T10:17:30');
    expect(iso(nextRun(parseCron('*/15 * * * *'), from))).toBe('2026-10-08 10:30');
    expect(iso(nextRun(parseCron('0 3 * * *'), from))).toBe('2026-10-09 03:00');
    expect(iso(nextRun(parseCron('0 4 * * 1'), from))).toBe('2026-10-12 04:00'); // Monday
    expect(iso(nextRun(parseCron('0 * * * *'), at('2026-10-08T10:00:00')))).toBe('2026-10-08 11:00');
    expect(iso(nextRun(parseCron('30 9 1 1 *'), from))).toBe('2027-01-01 09:30');
  });

  it('matches either day field when both are restricted', () => {
    // the 13th, or any Friday
    expect(iso(nextRun(parseCron('0 0 13 * 5'), at('2026-10-08T10:00:00')))).toBe('2026-10-09 00:00');
  });

  it('rejects schedules it cannot read', () => {
    expect(() => parseCron('* * *')).toThrow(/five fields/);
    expect(() => parseCron('61 * * * *')).toThrow(/out of range/);
    expect(() => parseCron('x * * * *')).toThrow(/not a valid/);
  });

  it('says common schedules in words', () => {
    expect(cronWords('*/15 * * * *')).toBe('Every 15 minutes');
    expect(cronWords('0 * * * *')).toBe('Every hour');
    expect(cronWords('0 3 * * *')).toBe('Every day at 03:00');
    expect(cronWords('0 4 * * 1')).toBe('Every Monday at 04:00');
    expect(cronWords('5 4 1 * *')).toBe('On the 1st of every month at 04:05');
    expect(cronWords('1-5 4 * 2 *')).toBe('1-5 4 * 2 *');
    expect(cronWords('0 */6 * * *')).toBe('Every 6 hours');
    expect(cronWords('15 */2 * * *')).toBe('Every 2 hours at :15');
    expect(cronWords('0 9 * * 1-5')).toBe('Every weekday at 09:00');
    expect(cronWords('30 18 * * 4,1')).toBe('Every Monday and Thursday at 18:30');
    expect(cronWords('0 10 * * 0,6')).toBe('Every Saturday and Sunday at 10:00');
    expect(cronWords('0 7 * * 1,3,7')).toBe('Every Monday, Wednesday and Sunday at 07:00');
  });

  it('says why a schedule set from Admin cannot be used', () => {
    const from = at('2026-10-08T10:00:00');
    expect(scheduleProblem('0 9 * * 1-5', from)).toBeNull();
    expect(scheduleProblem('*/5 * * * *', from)).toBeNull();
    expect(scheduleProblem('0 25 * * *', from)).toMatch(/out of range/);
    expect(scheduleProblem('0 9 31 2 *', from)).toMatch(/never comes round/);
    expect(scheduleProblem('* * * * *', from)).toMatch(/more often than every 5 minutes/);
    expect(scheduleProblem('0-3 9 * * *', from)).toMatch(/more often/);
  });
});

describe('automations', () => {
  it('runs what is due once, records it, and moves the next run on', async () => {
    let now = at('2026-10-08T02:59:00');
    const ran: string[] = [];
    const store = new MemoryAutomationStore();
    const runner = new AutomationRunner(
      {
        cleanup: { enabled: true, cron: '0 3 * * *', config: {} },
        auto_title: { enabled: true, config: {} },
      },
      {
        cleanup: async () => {
          ran.push('cleanup');
          return { status: 'succeeded', detail: 'Removed 3 log lines.' };
        },
      },
      store,
      () => now,
    );
    await runner.start(60_000);
    runner.stop();
    await runner.tick();
    expect(ran).toEqual([]);
    now = at('2026-10-08T03:00:10');
    await runner.tick();
    await runner.tick();
    expect(ran).toEqual(['cleanup']);
    const views = await runner.views();
    const cleanup = views.find((v) => v.id === 'cleanup');
    expect(cleanup).toMatchObject({
      last_status: 'succeeded',
      runs: 1,
      schedule_words: 'Every day at 03:00',
    });
    expect(iso(new Date(cleanup?.next_run_at ?? 0))).toBe('2026-10-09 03:00');
    expect(views.find((v) => v.id === 'auto_title')?.trigger).toBe('event');
  });

  it('keeps going when a job fails, and says why', async () => {
    const store = new MemoryAutomationStore();
    const runner = new AutomationRunner(
      { cleanup: { enabled: true, cron: '0 3 * * *', config: {} } },
      {
        cleanup: async () => {
          throw new Error('disk is read-only');
        },
      },
      store,
    );
    await runner.start(60_000);
    runner.stop();
    expect(await runner.runNow('cleanup')).toBe('failed');
    const v = (await runner.views())[0];
    expect(v?.last_error).toBe('disk is read-only');
    await runner.setEnabled('cleanup', false, testOwnerAction());
    expect((await runner.views())[0]?.next_run_at).toBeNull();
  });
});

describe('an automation whose notebook was deleted', () => {
  it('is paused once with a notice, instead of failing at every run', async () => {
    let now = at('2026-10-08T08:59:00');
    const notices: { title: string; reason: string }[] = [];
    let exists = true;
    const store = new MemoryAutomationStore();
    const runner = new AutomationRunner({}, {}, store, () => now, {
      userHandlers: userJobs({
        turn: {} as never,
        workspaceId: 'wsp_test',
        // Only the notebook check runs before the notebook is found missing, so no turn is needed.
        notebookTitle: async () => (exists ? 'Pumps' : null),
        flowExists: async () => true,
      }),
      onPaused: (a, reason) => void notices.push({ title: a.title, reason }),
    });
    const made = await runner.create(
      {
        kind: 'ask_model',
        title: 'Check pump links',
        cron: '0 9 * * *',
        config: { prompt: 'Any news?', notebook_id: 'nbk_pumps' },
        enabled: true,
      },
      testOwnerAction(),
    );
    exists = false;
    now = at('2026-10-08T09:00:10');
    await runner.tick();
    const v = (await runner.views()).find((x) => x.id === made.id);
    expect(v?.enabled).toBe(false);
    expect(v?.next_run_at).toBeNull();
    expect(v?.last_status).toBe('skipped');
    expect(v?.last_error).toMatch(/notebook it uses no longer exists/);
    expect(notices).toEqual([
      { title: 'Check pump links', reason: expect.stringMatching(/pick another notebook/) },
    ]);
    // The next day it does not run, fail or tell anyone again.
    now = at('2026-10-09T09:00:10');
    await runner.tick();
    expect(notices).toHaveLength(1);
    expect((await runner.views()).find((x) => x.id === made.id)?.runs).toBe(1);
  });

  it('starts again, on its schedule and with the old reason cleared, when that notebook is restored', async () => {
    let now = at('2026-10-08T08:59:00');
    let exists = true;
    const store = new MemoryAutomationStore();
    const runner = new AutomationRunner({}, {}, store, () => now, {
      userHandlers: userJobs({
        turn: {} as never,
        workspaceId: 'wsp_test',
        notebookTitle: async () => (exists ? 'Pumps' : null),
        flowExists: async () => true,
      }),
    });
    const mine = await runner.create(
      {
        kind: 'ask_model',
        title: 'Pump news',
        cron: '0 9 * * *',
        config: { prompt: 'Any news?', notebook_id: 'nbk_pumps' },
        enabled: true,
      },
      testOwnerAction(),
    );
    const other = await runner.create(
      {
        kind: 'ask_model',
        title: 'Other notebook',
        cron: '0 9 * * *',
        config: { prompt: 'Any news?', notebook_id: 'nbk_other' },
        enabled: true,
      },
      testOwnerAction(),
    );
    exists = false;
    now = at('2026-10-08T09:00:10');
    await runner.tick();
    expect((await store.list()).find((r) => r.id === mine.id)?.paused_for).toBe('notebook:nbk_pumps');
    expect((await store.list()).find((r) => r.id === other.id)?.paused_for).toBe('notebook:nbk_other');

    // Only the automations that were paused for this notebook start again.
    exists = true;
    expect(await runner.resumeFor('notebook:nbk_pumps')).toBe(1);
    const v = (await runner.views()).find((x) => x.id === mine.id);
    expect(v).toMatchObject({ enabled: true, last_error: null });
    expect(v?.next_run_at).not.toBeNull();
    expect((await store.list()).find((r) => r.id === mine.id)?.paused_for).toBeNull();
    expect((await runner.views()).find((x) => x.id === other.id)?.enabled).toBe(false);
    // Nothing else is touched, and asking again finds nothing.
    expect(await runner.resumeFor('notebook:nbk_pumps')).toBe(0);
    expect(await runner.resumeFor('notebook:nbk_nothing')).toBe(0);
  });

  it('still fails a run that goes wrong for another reason', async () => {
    const store = new MemoryAutomationStore();
    const runner = new AutomationRunner({}, {}, store, undefined, {
      userHandlers: {
        notify: async () => {
          throw new Error('the bus is down');
        },
      },
    });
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
    expect(await runner.runNow(made.id)).toBe('failed');
    expect((await runner.views()).find((x) => x.id === made.id)?.enabled).toBe(true);
  });
});

describe('self-diagnostic', () => {
  it('runs every check, streams results, and fails when any check fails', async () => {
    const checks: CheckSpec[] = [
      { id: 'a', group: 'data', title: 'A', run: async () => ({ status: 'passed', detail: 'fine' }) },
      {
        id: 'b',
        group: 'system',
        title: 'B',
        fix: 'Do the thing.',
        run: async () => {
          throw new Error('broke');
        },
      },
      {
        id: 'c',
        group: 'models',
        title: 'C',
        run: async () => ({ status: 'warned', detail: 'meh', fix: 'Tune it.' }),
      },
      {
        id: 'd',
        group: 'system',
        title: 'D',
        timeoutMs: 30,
        run: () => new Promise(() => undefined),
      },
    ];
    const saved: string[] = [];
    const runner = new DiagnosticRunner(() => checks, {
      save: async (r) => void saved.push(r.status),
      recent: async () => [],
    });
    const run = runner.start();
    const seen: string[] = [];
    runner.subscribe(run.id, 0, (e) =>
      seen.push(e.type === 'check' ? `${e.check.id}:${e.check.status}` : 'done'),
    );
    const done = await runner.settle(run.id);
    expect(done?.status).toBe('failed');
    const byId = Object.fromEntries((done?.checks ?? []).map((c) => [c.id, c]));
    expect(byId.a?.status).toBe('passed');
    expect(byId.b).toMatchObject({ status: 'failed', detail: 'broke', fix: 'Do the thing.' });
    expect(byId.c).toMatchObject({ status: 'warned', fix: 'Tune it.' });
    expect(byId.d?.detail).toMatch(/did not finish/);
    expect(seen.at(-1)).toBe('done');
    expect(seen).toContain('b:failed');
    expect(saved).toEqual(['failed']);
  });
});
