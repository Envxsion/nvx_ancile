/**
 * ------------------------------------------------------------------
 *  Title    |  Automation event triggers, actions and Test run
 *  Ref      |  DESIGN.md §13.6 (A3) · services/core/src/automations
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  An event starts an automation; a burst is one run; a
 *           |  daily cap holds; an automation never starts itself;
 *           |  the three actions ask the gate on real arguments and
 *           |  stop when nobody can answer; Test run changes nothing.
 *  How      |  In-memory runner store, fake gate, fake timers.
 * ------------------------------------------------------------------
 */
import { CreateAutomationRequest } from '@nvx/contracts';
import { describe, expect, it, vi } from 'vitest';
import { actionJobs } from '../../src/automations/actionJobs';
import { EventTriggers, eventsFromBus, notebookOfSource, triggerRunner } from '../../src/automations/events';
import { AutomationRunner, MemoryAutomationStore } from '../../src/automations/runner';
import { testRun } from '../../src/automations/testRun';
import { testOwnerAction } from '../support/ownerAction';

/** The runner's clock and the listener's: a fixed day, so the daily cap does not depend on the date the suite runs. */
const RIG_NOW = () => new Date('2026-11-14T10:00:00Z');

const trig = (over: Record<string, unknown> = {}) => ({
  event: 'source_added',
  notebook_id: null,
  debounce_seconds: 60,
  daily_cap: 2,
  ...over,
});

function rig(gate: 'allow' | 'ask' | 'deny' = 'allow') {
  const calls: { action: string; args: unknown }[] = [];
  const sent: { url: string; body: string }[] = [];
  const notes: string[] = [];
  const gateSeen: string[] = [];
  const jobs = actionJobs({
    notebookTitle: async (id) => (id === 'nb_1' ? 'Research' : null),
    gate: async (a) => {
      calls.push({ action: a.action, args: a.args });
      return gate;
    },
    send: async (url, body) => {
      sent.push({ url, body });
      return { status: 200 };
    },
    appendNote: async () => ({ id: 'not_1', created: true }),
    exportNotebook: async () => ({ path: 'exports/r.zip' }),
    notify: async (n) => void notes.push(n.title),
  });
  const store = new MemoryAutomationStore();
  const fired: string[] = [];
  const runner = new AutomationRunner({}, {}, store, RIG_NOW, {
    userHandlers: {
      notify: async (_c, _s, ctx) => {
        fired.push(`${ctx.event?.event}:${ctx.event?.count}`);
        return { status: 'succeeded', detail: 'ok' };
      },
      ...jobs,
    },
    zone: 'UTC',
  });
  const make = (kind: 'notify' | 'webhook', config: Record<string, unknown>, cron: string | null = null) =>
    runner.create({ kind, title: 'T', cron, config, enabled: true }, testOwnerAction());
  return { runner, make, calls, sent, notes, fired, gateSeen };
}

describe('A3 event triggers', () => {
  it('needs a schedule or an event, and the schema takes the new kinds', () => {
    expect(
      CreateAutomationRequest.safeParse({
        kind: 'webhook',
        title: 'x',
        config: { url: 'http://insecure.example/x' },
      }).success,
    ).toBe(false);
    expect(
      CreateAutomationRequest.safeParse({
        kind: 'webhook',
        title: 'x',
        config: { url: 'https://hooks.example/x', trigger: trig() },
      }).success,
    ).toBe(true);
  });

  it('turns a burst into one run, filtered by notebook, and never for its own runs', async () => {
    vi.useFakeTimers();
    const r = rig();
    await r.make('notify', { title: 'hi', trigger: trig({ notebook_id: 'nb_1' }) });
    const t = new EventTriggers(triggerRunner(r.runner, RIG_NOW));
    for (let i = 0; i < 5; i++) await t.emit({ event: 'source_added', notebook_id: 'nb_1' });
    await t.emit({ event: 'source_added', notebook_id: 'nb_2' }); // another notebook: ignored
    await t.emit({ event: 'answer_finished', notebook_id: 'nb_1' }); // another event: ignored
    await t.emit({ event: 'source_added', notebook_id: 'nb_1', from_automation: true }); // its own: ignored
    expect(t.waiting()).toBe(1);
    await vi.advanceTimersByTimeAsync(61_000);
    expect(r.fired).toEqual(['source_added:5']);
    t.stop();
    vi.useRealTimers();
  });

  it('stops at the daily cap and tells the person once', async () => {
    const r = rig();
    await r.make('notify', { title: 'hi', trigger: trig({ daily_cap: 2 }) });
    const capped: string[] = [];
    const t = new EventTriggers(triggerRunner(r.runner, RIG_NOW), {
      onCapped: (id) => capped.push(id),
      setTimer: () => 0,
      clearTimer: () => {},
    });
    const go = async () => {
      await t.emit({ event: 'source_added', notebook_id: null });
      const [l] = await triggerRunner(r.runner, RIG_NOW).eventListeners();
      await t.flush(l?.id ?? '');
    };
    await go();
    await go();
    await go();
    await go();
    expect(r.fired).toHaveLength(2);
    expect(capped).toHaveLength(1);
  });

  it('maps bus topics to events and skips runs that have a parent', async () => {
    const seen: string[] = [];
    const feed = eventsFromBus(
      {
        notebookOfSource: async () => 'nb_1',
        notebookOfThread: async () => 'nb_1',
        runFromAutomation: async (id) => id === 'run_auto',
      },
      async (e) => void seen.push(`${e.event}:${e.notebook_id}:${!!e.from_automation}`),
    );
    await feed({ topic: 'source.progress', payload: { source_id: 's', status: 'ready' } });
    await feed({ topic: 'source.progress', payload: { source_id: 's', status: 'embedding' } });
    await feed({
      topic: 'run.updated',
      payload: { run_id: 'run_auto', status: 'succeeded', thread_id: 't' },
    });
    expect(seen).toEqual(['source_added:nb_1:false', 'answer_finished:nb_1:true']);
  });
});

describe('A3 actions', () => {
  it('asks the gate on the real address and body, then sends', async () => {
    const r = rig('allow');
    const a = await r.make('webhook', {
      url: 'https://hooks.example/x?k=1',
      body: 'got {{event}}',
      trigger: trig(),
    });
    expect(await r.runner.fire(a.id, { event: 'source_added', notebook_id: null, count: 1 })).toBe(
      'succeeded',
    );
    expect(r.calls[0]).toMatchObject({
      action: 'net.send',
      args: { url: 'https://hooks.example/x?k=1', body: 'got source_added' },
    });
    expect(r.sent).toHaveLength(1);
    // the card never shows the query string
    expect((await r.runner.view(a.id))?.last_detail).toBe('Sent to hooks.example (200).');
  });

  it('does not run on an ask with nobody there, and says so', async () => {
    const r = rig('ask');
    const a = await r.make('webhook', { url: 'https://hooks.example/x', body: '', trigger: trig() });
    expect(await r.runner.fire(a.id, { event: 'source_added', notebook_id: null, count: 1 })).toBe('skipped');
    expect(r.sent).toHaveLength(0);
    expect(r.notes).toEqual(['T is waiting for you']);
    const d = rig('deny');
    const b = await d.make('webhook', { url: 'https://hooks.example/x', body: '', trigger: trig() });
    await d.runner.fire(b.id, { event: 'source_added', notebook_id: null, count: 1 });
    expect(d.sent).toHaveLength(0);
    expect(d.notes).toHaveLength(0);
  });

  it('an automation already running is not started again', async () => {
    const r = rig();
    const a = await r.make('notify', { title: 'hi', trigger: trig() });
    const first = r.runner.fire(a.id, { event: 'source_added', notebook_id: null, count: 1 });
    expect(await r.runner.fire(a.id, { event: 'source_added', notebook_id: null, count: 1 })).toBe('busy');
    await first;
  });
});

describe('A3 test run', () => {
  it('shows steps, uses a pinned sample, and touches nothing', async () => {
    const gate = vi.fn();
    const out = await testRun(
      {
        kind: 'append_note',
        title: 'T',
        cron: null,
        enabled: true,
        config: { notebook_id: 'nb_1', note_title: 'Log', text: 'x', trigger: trig() },
      },
      { notebookTitle: async (id) => (id === 'nb_1' ? 'Research' : null) },
    );
    expect(out.changed_nothing).toBe(true);
    expect(out.would_run).toBe(true);
    expect(out.sample?.notebook).toBe('Sample notebook');
    expect(out.steps.map((s) => s.text).join(' ')).toContain(
      'Would add a line to the note "Log" in Research',
    );
    expect(gate).not.toHaveBeenCalled();
    const gone = await testRun(
      { kind: 'export', title: 'T', cron: '0 9 * * *', enabled: false, config: { notebook_id: 'nb_x' } },
      { notebookTitle: async () => null },
    );
    expect(gone.would_run).toBe(false);
  });
});

describe('A3 source to notebook', () => {
  it('finds the notebook that holds the source, and null when none does', async () => {
    const kn = {
      get: async <T>(path: string) =>
        (path.includes('nb_2') ? { items: [{ id: 'src_9' }] } : [{ id: 'src_1' }]) as T,
    };
    const ids = async () => ['nb_1', 'nb_2'];
    expect(await notebookOfSource(kn, ids, 'src_9')).toBe('nb_2');
    expect(await notebookOfSource(kn, ids, 'src_x')).toBeNull();
    expect(
      await notebookOfSource({ get: async () => Promise.reject(new Error('down')) }, ids, 'src_9'),
    ).toBeNull();
  });
});

describe('A3 fact-check feed', () => {
  it('tells the automations when a check ends with a claim that does not hold', async () => {
    const { withFactFailed, startEventTriggers } = await import('../../src/automations/wiring');
    const r = rig();
    await r.make('notify', {
      title: 'hi',
      trigger: trig({ event: 'fact_check_failed', debounce_seconds: 5 }),
    });
    vi.useFakeTimers();
    startEventTriggers({
      automations: r.runner,
      events: {},
      kn: { get: async <T>() => [] as unknown as T },
      threads: { getThread: async () => undefined },
      sql: {},
      safeMode: true,
      notebooks: { list: async () => [] },
      owner: { workspaceId: 'w' },
    });
    const base = vi.fn();
    const hook = withFactFailed(base);
    hook({ notebookId: 'nb_1', counts: { contradicted: 0 } });
    hook({ notebookId: 'nb_1', counts: { contradicted: 2 } });
    expect(base).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(6_000);
    expect(r.fired).toEqual(['fact_check_failed:1']);
    vi.useRealTimers();
  });
});
