/**
 * The tray's list (row DK4, Free): the newest five threads, a private notebook's thread named
 * "Private thread" whatever its own title, and a thread Core cannot place treated as private.
 */
import { type EffectiveScope, PRIVATE_THREAD_TITLE } from '@nvx/contracts';
import { Hono } from 'hono';
import { describe, expect, it } from 'vitest';
import { MemoryEventBus } from '../../src/events/bus';
import { errorHandler } from '../../src/obs/errors';
import { MemorySettings } from '../../src/settings';
import { DesktopHost, desktopInternalRoutes } from '../../src/system/desktop';

function host(rows: { id: string; title: string }[], privateIds: string[], unknown: string[] = []) {
  return new DesktopHost({
    settings: new MemorySettings(),
    bus: new MemoryEventBus(),
    approvals: { getApproval: async () => undefined, pendingApprovals: async () => [] },
    runningRuns: async () => 0,
    threads: { getThread: async () => undefined },
    scopes: {
      effective: async (ref) => {
        const id = (ref as { threadId: string }).threadId;
        if (unknown.includes(id)) throw new Error('no scope');
        return { private: privateIds.includes(id) } as EffectiveScope;
      },
    },
    prefs: async () => null,
    pro: () => null,
    recentThreads: async (limit) => rows.slice(0, limit),
  });
}

describe('the tray list', () => {
  it('lists five threads at most, newest first as given', async () => {
    const rows = Array.from({ length: 8 }, (_, i) => ({ id: `t${i}`, title: `Thread ${i}` }));
    const tray = await host(rows, []).tray();
    expect(tray.threads.map((t) => t.id)).toEqual(['t0', 't1', 't2', 't3', 't4']);
    expect(tray.threads[0]).toEqual({ id: 't0', title: 'Thread 0', private: false });
  });

  it('names a private notebook\'s thread "Private thread", never by its title', async () => {
    const tray = await host(
      [
        { id: 'a', title: 'Tax return 2026' },
        { id: 'b', title: 'Holiday plans' },
      ],
      ['a'],
    ).tray();
    expect(tray.threads[0]).toEqual({ id: 'a', title: PRIVATE_THREAD_TITLE, private: true });
    expect(JSON.stringify(tray)).not.toContain('Tax return');
    expect(tray.threads[1]?.title).toBe('Holiday plans');
  });

  it('treats a thread it cannot place as private', async () => {
    const tray = await host([{ id: 'x', title: 'Secret' }], [], ['x']).tray();
    expect(tray.threads[0]?.title).toBe(PRIVATE_THREAD_TITLE);
  });

  it('is served to the shell at /desktop/tray', async () => {
    const app = new Hono();
    app.onError(errorHandler);
    app.route('/', desktopInternalRoutes(host([{ id: 'a', title: 'Hello' }], [])));
    const res = await app.request('/desktop/tray');
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      threads: [{ id: 'a', title: 'Hello', private: false }],
      approval: null,
    });
  });
});
