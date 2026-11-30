/**
 * ------------------------------------------------------------------
 *  Title    |  AB1 item 4: a desktop notification when something needs you
 *  Ref      |  roadmap AB1 · services/core/src/fleet/notify.ts · system/desktop.ts
 *  ID       |  core/test
 * ------------------------------------------------------------------
 *  Purpose  |  Through the real bus and the real desktop host: a run
 *           |  that starts needing you becomes one notification, once;
 *           |  a run in a private notebook says only that a run needs
 *           |  you; several from one request make one; and it follows
 *           |  the person's notification settings.
 * ------------------------------------------------------------------
 */

import { type EffectiveScope, FLEET_PRIVATE_NOTICE } from '@nvx/contracts';
import { describe, expect, it } from 'vitest';
import { MemoryEventBus } from '../../src/events/bus';
import { watchNeedsYou } from '../../src/fleet/notify';
import { FleetService } from '../../src/fleet/service';
import { MemoryFleetStore } from '../../src/fleet/store';
import { MemorySettings } from '../../src/settings';
import { DesktopHost } from '../../src/system/desktop';
import { approval, ended, FakeSources, NOW, row } from './support';

const prefsWith = (categories: Record<string, string>) => ({
  prefs: { notifications: { categories } },
  changedAt: 1,
});
const ALL_DESKTOP = prefsWith({
  approvals: 'desktop',
  runs: 'desktop',
  sources: 'desktop',
  health: 'desktop',
  memory: 'desktop',
});

function setup(prefs: unknown = ALL_DESKTOP) {
  const bus = new MemoryEventBus();
  const src = new FakeSources();
  const service = new FleetService({ sources: src, store: new MemoryFleetStore(), now: () => NOW });
  const host = new DesktopHost({
    settings: new MemorySettings(),
    bus,
    approvals: { getApproval: async () => undefined, pendingApprovals: async () => [] },
    runningRuns: async () => 0,
    threads: { getThread: async () => undefined },
    scopes: { effective: async () => ({ private: false }) as EffectiveScope },
    prefs: async () => prefs,
    pro: () => null,
    now: () => NOW,
  });
  host.start();
  const watch = watchNeedsYou({ bus, service, desktop: host, now: () => NOW });
  const moved = (run: string, status: string, kind = 'agent') =>
    bus.publishMessage('run.ledger.changed', { run, status: status as never, kind: kind as never });
  const notices = async () => {
    await bus.idle();
    await new Promise((r) => setTimeout(r, 20));
    return (await host.poll(0)).notifications;
  };
  return { bus, src, service, host, watch, moved, notices };
}

describe('a notification when something needs you', () => {
  it('says a question is waiting, once, however often the run is announced', async () => {
    const t = setup();
    const r = row({ status: 'waiting_approval' }, { title: 'Pick the drawer motion' });
    t.src.rows = [r];
    t.src.questionsList = [
      {
        id: 'sf_1',
        run_id: r.row.run_id,
        thread_id: r.row.thread_id,
        ask: 'Which motion for the drawer?',
        deadline: null,
      },
    ];
    await t.moved(r.row.run_id, 'waiting_approval');
    await t.moved(r.row.run_id, 'waiting_approval');
    const n = await t.notices();
    expect(n).toHaveLength(1);
    expect(n[0]).toMatchObject({
      kind: 'notice',
      title: 'An agent has a question for you',
      body: 'Which motion for the drawer?',
    });
    expect(n[0]?.href).toBe(`/t/${r.row.thread_id}`);
  });

  it('notifies for a finished worktree run that waits for review, and for a run that was interrupted', async () => {
    const t = setup();
    const m = ended('succeeded');
    const i = row({ status: 'interrupted', effects_total: 1 });
    t.src.rows = [m, i];
    t.src.mergesList = [
      { worktree_id: 'wt_1', run_id: m.row.run_id, branch: 'ancile/abc-fix', interrupted: false },
    ];
    await t.moved(m.row.run_id, 'succeeded');
    await t.moved(i.row.run_id, 'interrupted');
    const titles = (await t.notices()).map((n) => n.title).sort();
    expect(titles).toEqual(['A run is ready to review and merge', 'A run was interrupted']);
  });

  it('leaves the approval to the approval notification, and says nothing for a run that is only working or done', async () => {
    const t = setup();
    const a = row({ status: 'waiting_approval' });
    const w = row({ status: 'running' });
    const d = ended('succeeded');
    t.src.rows = [a, w, d];
    t.src.approvalsList = [approval(a.row.run_id)];
    await t.moved(a.row.run_id, 'waiting_approval');
    await t.moved(w.row.run_id, 'running');
    await t.moved(d.row.run_id, 'succeeded');
    expect(await t.notices()).toEqual([]);
  });

  it('says nothing when Ancile stopped a run (lost in a restart, or killed by the watchdog): it is over, and not for you to answer', async () => {
    const t = setup();
    const lost = ended('failed', { error_code: 'run.vanished' });
    const killed = ended('cancelled', { stopped_by: 'watchdog' });
    t.src.rows = [lost, killed];
    await t.moved(lost.row.run_id, 'failed');
    await t.moved(killed.row.run_id, 'cancelled');
    expect(await t.notices()).toEqual([]);
  });

  it('says nothing for an engine session that is open and waiting for your message: it is Idle, never Needs you', async () => {
    const t = setup();
    t.src.sessionsList = [
      {
        session: { engine: 'claude_code', thread_id: 'thr_s', since: NOW - 60_000 },
        title: 'Fix the login bug',
        notebook_id: 'nb_a',
        notebook_name: 'Alpha',
        notebook_gone: false,
        private: false,
      },
    ];
    await t.bus.publishMessage('fleet.session.changed', { thread: 'thr_s', open: true });
    await t.bus.publishMessage('fleet.session.changed', { thread: 'thr_s', open: false });
    expect(await t.notices()).toEqual([]);
    // And the card is not one that could ever notify: its id is a session's, not a run's.
    expect(await t.service.cardFor('session:thr_s')).toBeNull();
  });

  it('never carries a word from a private notebook: only that a run needs you', async () => {
    const t = setup();
    const r = row(
      { status: 'waiting_approval' },
      { title: 'Tax return for Ana Quispe', notebook_name: 'Family finances', private: true },
    );
    t.src.rows = [r];
    t.src.questionsList = [
      {
        id: 'sf_p',
        run_id: r.row.run_id,
        thread_id: r.row.thread_id,
        ask: 'Claim the home office?',
        deadline: null,
      },
    ];
    await t.moved(r.row.run_id, 'waiting_approval');
    const [n] = await t.notices();
    expect(n).toMatchObject({ title: FLEET_PRIVATE_NOTICE, body: null });
    expect(JSON.stringify(n)).not.toMatch(/Quispe|finances|home office|Tax/i);
  });

  it('makes one notification of several runs from one request, and a new one a minute later', async () => {
    let now = NOW;
    const bus = new MemoryEventBus();
    const src = new FakeSources();
    const service = new FleetService({ sources: src, store: new MemoryFleetStore(), now: () => now });
    const host = new DesktopHost({
      settings: new MemorySettings(),
      bus,
      approvals: { getApproval: async () => undefined, pendingApprovals: async () => [] },
      runningRuns: async () => 0,
      threads: { getThread: async () => undefined },
      scopes: { effective: async () => ({ private: false }) as EffectiveScope },
      prefs: async () => ALL_DESKTOP,
      pro: () => null,
      now: () => now,
    });
    host.start();
    watchNeedsYou({ bus, service, desktop: host, now: () => now });
    const fan = [1, 2, 3].map(() => row({ status: 'interrupted', trace_id: 'trace_fan' }));
    src.rows = fan;
    for (const f of fan)
      await bus.publishMessage('run.ledger.changed', {
        run: f.row.run_id,
        status: 'interrupted',
        kind: 'agent',
      });
    await bus.idle();
    await new Promise((r) => setTimeout(r, 20));
    expect((await host.poll(0)).notifications).toHaveLength(1);
    now += 61_000;
    const later = row({ status: 'interrupted', trace_id: 'trace_fan' });
    src.rows = [...fan, later];
    await bus.publishMessage('run.ledger.changed', {
      run: later.row.run_id,
      status: 'interrupted',
      kind: 'agent',
    });
    await bus.idle();
    await new Promise((r) => setTimeout(r, 20));
    expect((await host.poll(0)).notifications).toHaveLength(2);
  });

  it('follows the approvals setting: nothing when it is not set to Desktop', async () => {
    const t = setup(prefsWith({ approvals: 'toast' }));
    const r = row({ status: 'interrupted' });
    t.src.rows = [r];
    await t.moved(r.row.run_id, 'interrupted');
    expect(await t.notices()).toEqual([]);
  });

  it('stops listening when it is stopped', async () => {
    const t = setup();
    const r = row({ status: 'interrupted' });
    t.src.rows = [r];
    t.watch.stop();
    await t.moved(r.row.run_id, 'interrupted');
    expect(await t.notices()).toEqual([]);
  });
});
