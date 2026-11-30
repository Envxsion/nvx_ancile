/**
 * The places Core says that something changed, so the Cockpit does not have to ask on a timer
 * (IB1a): each is a publish call at the place the data changes. Every one is checked against the
 * real bus, so a payload that does not match its topic fails here.
 */
import type { BusEnvelope } from '@nvx/contracts';
import { Hono } from 'hono';
import { describe, expect, it } from 'vitest';
import type { AppEnv } from '../../src/app';
import { AutomationRunner, MemoryAutomationStore } from '../../src/automations/runner';
import { startComputeBridge } from '../../src/compute/bridge';
import { MemoryEventBus } from '../../src/events/bus';
import { DEFAULT_SUPERVISOR, initialState, startSupervisor } from '../../src/health/supervisor';
import { licenseRoutes } from '../../src/license/routes';
import { FREE } from '../../src/license/verify';
import { errorHandler } from '../../src/obs/errors';
import { identityMiddleware, ownerIdentity } from '../../src/pro/routes';
import type { ProLicense } from '../../src/pro/types';
import { MemorySettings } from '../../src/settings';
import { DesktopHost } from '../../src/system/desktop';
import { UpdateOfferBox, updateInternalRoutes, updateRoutes } from '../../src/system/updates';
import { ownerMiddleware, testOwnerAction } from '../support/ownerAction';

/** A bus with a subscriber that keeps what it is given. */
function tap() {
  const bus = new MemoryEventBus();
  const seen: BusEnvelope[] = [];
  bus.listen({ name: 'tap', merge: 'off' }, (m) => void seen.push(m));
  const topics = async () => {
    await bus.idle();
    return seen.map((m) => `${m.topic}:${JSON.stringify(m.payload)}`);
  };
  return { bus, seen, topics };
}

describe('health.probed', () => {
  it('is published after every probe, changed or not, with the latency', async () => {
    const { bus, topics } = tap();
    const sup = startSupervisor(
      [{ service: 'knowledge', remediation: 'Restart it.', check: async () => undefined }],
      {
        intervalMs: 60_000,
        policy: DEFAULT_SUPERVISOR,
        restart: { kind: 'process', canRestart: () => false, restart: async () => undefined },
        hooks: {
          onChange: () => undefined,
          onProbed: (state) =>
            void bus.publish({
              type: 'health.probed',
              service: state.service,
              status: state.status,
              latency_ms: state.latencyMs,
            }),
        },
      },
    );
    try {
      // The loop's own first round, then two more asked for: all ok, nothing changed.
      await sup.checkNow();
      await sup.checkNow();
      const got = await topics();
      expect(got.length).toBeGreaterThanOrEqual(2);
      for (const line of got)
        expect(line).toMatch(/^health\.probed:\{"service":"knowledge","status":"ok","latency_ms":\d+\}$/);
    } finally {
      sup.stop();
    }
    expect(initialState('x').latencyMs).toBeNull();
  });
});

describe('automation.changed', () => {
  it('says an automation started and finished, and when it is edited', async () => {
    const { bus, topics } = tap();
    const store = new MemoryAutomationStore();
    const runner = new AutomationRunner(
      { cleanup: { enabled: true, cron: '0 3 * * *', config: {} } },
      { cleanup: async () => ({ status: 'succeeded' }) },
      store,
      () => new Date('2026-10-08T02:59:00'),
      {
        announce: (id, what) => void bus.publish({ type: 'automation.changed', automation_id: id, what }),
      },
    );
    await runner.start(60_000);
    try {
      expect(await runner.runNow('cleanup')).toBe('succeeded');
      expect(await topics()).toEqual([
        'automation.changed:{"automation_id":"cleanup","what":"run"}',
        'automation.changed:{"automation_id":"cleanup","what":"run"}',
      ]);
      await runner.edit('cleanup', { enabled: false }, testOwnerAction());
      expect((await topics()).at(-1)).toBe('automation.changed:{"automation_id":"cleanup","what":"config"}');
    } finally {
      runner.stop();
    }
  });

  it('says it again when a run fails, so the list does not stay on "Running"', async () => {
    const { bus, topics } = tap();
    const runner = new AutomationRunner(
      { cleanup: { enabled: true, cron: '0 3 * * *', config: {} } },
      {
        cleanup: async () => {
          throw new Error('disk gone');
        },
      },
      new MemoryAutomationStore(),
      () => new Date('2026-10-08T02:59:00'),
      { announce: (id, what) => void bus.publish({ type: 'automation.changed', automation_id: id, what }) },
    );
    await runner.start(60_000);
    try {
      expect(await runner.runNow('cleanup')).toBe('failed');
      expect(await topics()).toHaveLength(2);
    } finally {
      runner.stop();
    }
  });
});

describe('desktop.changed', () => {
  const host = (bus: MemoryEventBus) =>
    new DesktopHost({
      settings: new MemorySettings(),
      bus,
      approvals: { getApproval: async () => undefined, pendingApprovals: async () => [] },
      runningRuns: async () => 0,
      threads: { getThread: async () => undefined },
      scopes: { effective: async () => ({ private: false }) as never },
      prefs: async () => null,
      pro: () => null,
    });

  it('says the shell’s window state moved, and only when it did', async () => {
    const { bus, topics } = tap();
    const desktop = host(bus);
    desktop.report({ visible: true, focused: true, warming: [] });
    desktop.report({ visible: true, focused: true, warming: [] });
    expect(await topics()).toEqual([]);
    desktop.report({ visible: true, focused: true, warming: ['knowledge'] });
    desktop.report({ visible: false, focused: false, warming: ['knowledge'] });
    desktop.report({ visible: false, focused: false, warming: ['knowledge'] });
    desktop.report({ visible: true, focused: true, warming: [] });
    expect(await topics()).toEqual([
      'desktop.changed:{"what":"state"}',
      'desktop.changed:{"what":"state"}',
      'desktop.changed:{"what":"state"}',
    ]);
  });

  it('says the close choice and the last update changed', async () => {
    const { bus, topics } = tap();
    const desktop = host(bus);
    await desktop.setClose('tray');
    await desktop.updated({ from: '0.1.0', to: '0.1.1', notes: null });
    expect(await topics()).toEqual(['desktop.changed:{"what":"state"}', 'desktop.changed:{"what":"state"}']);
  });

  it('says the update offer moved when the shell reports it or clears it, and the channel when it is set', async () => {
    const { bus, topics } = tap();
    const settings = new MemorySettings();
    const offer = new UpdateOfferBox(
      () => false,
      undefined,
      () => void bus.publish({ type: 'desktop.changed', what: 'offer' }),
    );
    const internal = updateInternalRoutes({ settings, offer });
    const post = (body: unknown) =>
      internal.request('/desktop/update-offer', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
    expect(
      (await post({ version: '0.2.0', edition: 'free', state: 'downloading', progress: 0.2 })).status,
    ).toBe(200);
    expect(
      (await post({ version: '0.2.0', edition: 'free', state: 'downloading', progress: 0.6 })).status,
    ).toBe(200);
    expect((await internal.request('/desktop/update-offer', { method: 'DELETE' })).status).toBe(200);
    // Clearing nothing says nothing.
    expect((await internal.request('/desktop/update-offer', { method: 'DELETE' })).status).toBe(200);
    expect(await topics()).toEqual([
      'desktop.changed:{"what":"offer"}',
      'desktop.changed:{"what":"offer"}',
      'desktop.changed:{"what":"offer"}',
    ]);

    const app = updateRoutes({
      settings,
      offer,
      onChannel: () => void bus.publish({ type: 'desktop.changed', what: 'channel' }),
    });
    await app.request('/system/updates', {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ channel: 'beta' }),
    });
    expect((await topics()).at(-1)).toBe('desktop.changed:{"what":"channel"}');
  });
});

describe('license.changed', () => {
  it('says the licence was turned on, off or checked, from the routes that do it', async () => {
    const { bus, topics } = tap();
    const calls: string[] = [];
    const details = async () => ({
      status: FREE,
      build: 'pro' as const,
      device_id: 'dev',
      key_held: false,
      checked_at: null,
      problem: null,
      seat: true,
      features: [],
    });
    const license: ProLicense = {
      start: async () => undefined,
      stop: () => undefined,
      status: () => FREE,
      details,
      activate: async () => {
        calls.push('activate');
        return details();
      },
      refresh: async () => {
        calls.push('refresh');
        return details();
      },
      deactivate: async () => {
        calls.push('deactivate');
        return details();
      },
    };
    const app = new Hono<AppEnv>();
    app.use('*', ownerMiddleware);
    app.onError(errorHandler);
    const api = new Hono<AppEnv>();
    api.use('*', ownerMiddleware);
    api.use(
      '*',
      identityMiddleware(() => ownerIdentity({ userId: 'usr_1', workspaceId: 'w' })),
    );
    api.route(
      '/',
      licenseRoutes({ license, onChange: (what) => void bus.publish({ type: 'license.changed', what }) }),
    );
    app.route('/api/v1', api);
    const post = (path: string, body: unknown = {}) =>
      app.request(`/api/v1${path}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
    await post('/license/activate', { key: 'NVX-AAAA-BBBB-CCCC-DDDD' });
    await post('/license/refresh');
    await post('/license/deactivate');
    expect(calls).toEqual(['activate', 'refresh', 'deactivate']);
    expect(await topics()).toEqual([
      'license.changed:{"what":"activated"}',
      'license.changed:{"what":"updated"}',
      'license.changed:{"what":"deactivated"}',
    ]);
  });
});

describe('compute.changed', () => {
  it('says the Controller is reachable, a node changed, and the Controller went away', async () => {
    const { bus, topics } = tap();
    const encoder = new TextEncoder();
    let opened = 0;
    const stop = startComputeBridge({
      client: {
        configured: true,
        get: async <T>() => ({ items: [] }) as T,
        send: async <T>() => ({}) as T,
        raw: async () => {
          opened++;
          // The first stream carries one node update and ends; the next never opens (the Controller is gone).
          if (opened > 1) throw new Error('connection refused');
          return new Response(
            new ReadableStream({
              start(controller) {
                controller.enqueue(
                  encoder.encode(
                    `data: ${JSON.stringify({ type: 'node.updated', node: { id: 'nod_1' } })}\n\n`,
                  ),
                );
                controller.close();
              },
            }),
          );
        },
      },
      registry: { setNodeModels: () => undefined } as never,
      bus,
    });
    try {
      await new Promise((r) => setTimeout(r, 150));
      const got = await topics();
      expect(got.slice(0, 3)).toEqual([
        'compute.changed:{"what":"status"}',
        'compute.changed:{"what":"nodes"}',
        'compute.changed:{"what":"status"}',
      ]);
    } finally {
      stop();
    }
  });
});
