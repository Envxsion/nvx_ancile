/**
 * ------------------------------------------------------------------
 *  Title    |  Tests: the guard's routes and wiring
 *  Ref      |  0.2.0 row C2 (guard/routes.ts, guard/wire.ts)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  GET /guard answers a GuardState the Cockpit can parse;
 *           |  start-anyway lifts the question; Stop refuses ids that
 *           |  are not strays and kills nothing; /guard writes are
 *           |  the paired browser's alone.
 *  How      |  The real wiring with a fake database handle, a fake
 *           |  settings reader and no timers started.
 * ------------------------------------------------------------------
 */

import { GuardState, GuardStopStraysResult } from '@nvx/contracts';
import { Hono } from 'hono';
import type { Sql } from 'postgres';
import { describe, expect, it } from 'vitest';
import type { AppEnv } from '../../src/app';
import { createGuard } from '../../src/guard/wire';
import { accessFor } from '../../src/http/localAuth';

// A tagged-template stand-in for postgres: `show data_directory` answers a folder, anything else nothing.
const fakeSql = ((strings: TemplateStringsArray) => {
  const text = strings.join('?');
  if (/data_directory/.test(text)) return Promise.resolve([{ data_directory: '/var/lib/pg' }]);
  return Promise.resolve([]);
}) as unknown as Sql;

function rig() {
  const published: unknown[] = [];
  const g = createGuard({
    sql: fakeSql,
    dataDir: process.cwd(),
    readPrefs: async () => ({ 'advanced.hostGuard': true }),
    publish: (p) => published.push(p),
    activeWork: async () => 0,
  });
  const app = new Hono<AppEnv>();
  app.onError((e, c) => c.json({ error: String((e as Error).message) }, 500));
  app.route('/', g.routes());
  return { g, app, published };
}

describe('GET /guard', () => {
  it('answers a state the Cockpit can parse, with the real readers', async () => {
    const { g, app } = rig();
    await g.guard.sample();
    const res = await app.request('/guard');
    expect(res.status).toBe(200);
    const state = GuardState.parse(await res.json());
    expect(state.enabled).toBe(true);
    expect(state.memory.total_bytes).toBeGreaterThan(0);
    expect(state.disks.length).toBeGreaterThan(0);
    expect(state.strays).toEqual([]);
  });
});

describe('writes under /guard', () => {
  it('start-anyway answers when the question is lifted until', async () => {
    const { app } = rig();
    const res = await app.request('/guard/start-anyway', { method: 'POST' });
    const { until } = (await res.json()) as { until: string };
    expect(Date.parse(until)).toBeGreaterThan(Date.now());
  });

  it('Stop refuses an id that is not a stray, and says so without an error', async () => {
    const { app } = rig();
    const res = await app.request('/guard/strays/stop', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ ids: ['stray_1', 'not-a-process'] }),
    });
    expect(res.status).toBe(200);
    expect(GuardStopStraysResult.parse(await res.json())).toEqual({
      stopped: 0,
      refused: ['stray_1', 'not-a-process'],
    });
  });

  it('is the paired browser alone: a script with the install key may read, not write', () => {
    expect(accessFor('POST', '/guard/strays/stop')).toBe('session');
    expect(accessFor('POST', '/guard/start-anyway')).toBe('session');
    expect(accessFor('GET', '/guard')).toBe('any');
  });
});
