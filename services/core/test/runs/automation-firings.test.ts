/**
 * ------------------------------------------------------------------
 *  Title    |  Automation firings are parent runs
 *  Ref      |  spec RL1 (RL1c, section 3.4) · services/core/src/automations/runner.ts
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Each firing of your own automation gets a parent run
 *           |  (trigger and outcome), the chat turn it starts is its
 *           |  child, a firing that starts nothing still has a row, a
 *           |  held automation records nothing new, and Run now on a
 *           |  held automation records as usual.
 *  How      |  The real runner and user jobs over in-memory stores,
 *           |  with a recorder that keeps what the run ledger is told.
 * ------------------------------------------------------------------
 */
import type { AutomationOutcome, AutomationTrigger, RunStatus } from '@nvx/contracts';
import { describe, expect, it } from 'vitest';
import { AutomationRunner, type FiringRecorder, MemoryAutomationStore } from '../../src/automations/runner';
import { userJobs } from '../../src/automations/userJobs';
import { MemoryRunStore } from '../../src/runs/store';
import { MemoryThreadRepo } from '../../src/threads/repo';
import { testOwnerAction } from '../support/ownerAction';

interface Firing {
  id: string;
  automationId: string;
  trigger: AutomationTrigger;
  outcome: AutomationOutcome | null;
  code: string | null;
  children: string[];
}

function recorder() {
  const firings: Firing[] = [];
  const rec: FiringRecorder = {
    async beginFiring(f) {
      const id = `run_p${firings.length + 1}`;
      firings.push({
        id,
        automationId: f.automationId,
        trigger: f.trigger,
        outcome: null,
        code: null,
        children: [],
      });
      return id;
    },
    async endFiring(id, outcome, code = null) {
      const f = firings.find((x) => x.id === id);
      if (f) {
        f.outcome = outcome;
        f.code = code;
      }
    },
    async link(child, parent) {
      firings.find((x) => x.id === parent)?.children.push(child);
    },
  };
  return { firings, rec };
}

function rig() {
  let now = new Date('2026-10-08T09:00:10+11:00');
  const repo = new MemoryThreadRepo();
  const runs = new MemoryRunStore();
  const answers: { text: string; status?: RunStatus }[] = [];
  const { firings, rec } = recorder();
  const store = new MemoryAutomationStore();
  const handlers = userJobs({
    turn: { repo, runs, worker: { kick() {} }, registry: {} as never },
    workspaceId: 'wsp_test',
    now: () => now,
    bus: { publish: async () => undefined },
    finish: async (started) => {
      const next = answers.shift() ?? { text: 'Nothing to report.' };
      const status = next.status ?? 'succeeded';
      await repo.updateMessage(started.assistant_message_id, {
        parts: [{ type: 'text', text: next.text }],
        status: 'complete',
      });
      const run = runs.runs.get(started.run_id);
      if (run) run.status = status;
      return { status, text: next.text };
    },
  });
  const runner = new AutomationRunner({}, {}, store, () => now, {
    userHandlers: handlers,
    zone: 'Australia/Melbourne',
    firings: rec,
  });
  const ask = (config: Record<string, unknown> = {}) =>
    runner.create(
      {
        kind: 'ask_model',
        title: 'Morning brief',
        cron: '0 9 * * *',
        config: { prompt: 'What changed?', notebook_id: null, model: null, ...config },
        enabled: true,
      },
      testOwnerAction(),
    );
  return { runner, store, runs, answers, firings, ask, advance: (d: Date) => (now = d) };
}

describe('an automation firing is a parent run', () => {
  it('records the firing with its trigger, and the chat turn it starts is its child', async () => {
    const r = rig();
    const a = await r.ask();
    await r.runner.runNow(a.id);
    expect(r.firings).toHaveLength(1);
    const f = r.firings[0] as Firing;
    expect(f).toMatchObject({ automationId: a.id, trigger: 'run_now', outcome: 'sent' });
    const child = [...r.runs.runs.keys()];
    expect(child).toHaveLength(1);
    expect(f.children).toEqual(child);
  });

  it('a scheduled firing says schedule, and one that came due while the computer slept says late', async () => {
    const r = rig();
    const a = await r.ask();
    await r.store.patch(a.id, { next_run_at: '2026-10-07T10:00:00.000Z' });
    await r.runner.tick();
    expect(r.firings.at(-1)?.trigger).toBe('late');
    for (const run of r.runs.runs.values()) run.status = 'succeeded';
    r.advance(new Date('2026-10-09T09:00:10+11:00'));
    await r.store.patch(a.id, { next_run_at: '2026-10-08T22:00:00.000Z' });
    await r.runner.tick();
    expect(r.firings.at(-1)?.trigger).toBe('schedule');
  });

  it('a firing skipped because the last run is still going still has a row, with no child', async () => {
    const r = rig();
    const a = await r.ask();
    await r.runner.runNow(a.id);
    // The first answer is still going: the next firing does not start beside it.
    await r.runner.runNow(a.id);
    expect(r.firings).toHaveLength(2);
    expect(r.firings[1]).toMatchObject({ outcome: 'busy', children: [] });
    expect(r.runs.runs.size).toBe(1);
  });

  it('"only tell me if it changed" with the same answer records unchanged, and the taken-back turn stays its child', async () => {
    const r = rig();
    const a = await r.ask({ only_if_changed: true });
    r.answers.push({ text: 'Same.' }, { text: 'Same.' });
    await r.runner.runNow(a.id);
    await r.runner.runNow(a.id);
    expect(r.firings.map((f) => f.outcome)).toEqual(['sent', 'unchanged']);
    expect(r.firings[1]?.children).toHaveLength(1);
  });

  it('a kind that starts nothing (a reminder) has a row with no child', async () => {
    const r = rig();
    const made = await r.runner.create(
      { kind: 'notify', title: 'Nudge', cron: '0 9 * * *', config: { title: 'Stretch' }, enabled: true },
      testOwnerAction(),
    );
    await r.runner.runNow(made.id);
    expect(r.firings).toHaveLength(1);
    expect(r.firings[0]).toMatchObject({ automationId: made.id, outcome: 'sent', children: [] });
  });

  it('a firing that throws is recorded as failed', async () => {
    const { firings, rec } = recorder();
    const store = new MemoryAutomationStore();
    const runner = new AutomationRunner({}, {}, store, undefined, {
      userHandlers: {
        notify: async () => {
          throw new Error('boom');
        },
      },
      firings: rec,
    });
    const made = await runner.create(
      { kind: 'notify', title: 'Nudge', cron: '0 9 * * *', config: { title: 'x' }, enabled: true },
      testOwnerAction(),
    );
    expect(await runner.runNow(made.id)).toBe('failed');
    expect(firings[0]).toMatchObject({ outcome: 'failed' });
  });

  it('a held automation that is skipped records nothing new; Run now on a held one records as usual', async () => {
    const r = rig();
    const a = await r.ask();
    await r.store.patch(a.id, { next_run_at: '2026-10-07T22:00:00.000Z' });
    await r.runner.hold(true);
    await r.runner.tick();
    expect(r.firings).toHaveLength(0);
    await r.runner.runNow(a.id);
    expect(r.firings).toHaveLength(1);
    expect(r.firings[0]).toMatchObject({ trigger: 'run_now', outcome: 'sent' });
  });

  it('built-in housekeeping is not recorded as a run', async () => {
    const { firings, rec } = recorder();
    const store = new MemoryAutomationStore();
    const runner = new AutomationRunner(
      { cleanup: { enabled: true, cron: '0 3 * * *', config: {} } },
      { cleanup: async () => ({ status: 'succeeded' as const }) },
      store,
      undefined,
      { firings: rec },
    );
    await runner.start();
    runner.stop();
    await runner.runNow('cleanup');
    expect(firings).toHaveLength(0);
  });

  it('a recorder that fails never stops the automation', async () => {
    const rec: FiringRecorder = {
      beginFiring: async () => {
        throw new Error('db away');
      },
      endFiring: async () => {
        throw new Error('db away');
      },
      link: async () => {
        throw new Error('db away');
      },
    };
    const store = new MemoryAutomationStore();
    let ran = 0;
    const runner = new AutomationRunner({}, {}, store, undefined, {
      userHandlers: {
        notify: async () => {
          ran++;
          return { status: 'succeeded' as const };
        },
      },
      firings: rec,
    });
    const made = await runner.create(
      { kind: 'notify', title: 'Nudge', cron: '0 9 * * *', config: { title: 'x' }, enabled: true },
      testOwnerAction(),
    );
    expect(await runner.runNow(made.id)).toBe('succeeded');
    expect(ran).toBe(1);
  });
});
