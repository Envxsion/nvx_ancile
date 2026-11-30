/**
 * ------------------------------------------------------------------
 *  Title    |  Guard routes
 *  Ref      |  docs/api.md (This computer's guards) · 0.2.0 row C2
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  What the status bar and the Compute screen read and
 *           |  do: the guard's state, "Allow starting anyway", Stop on
 *           |  strays, and the recent ledger lines.
 *  How      |  GET /guard, GET /guard/events, POST /guard/start-anyway
 *           |  and POST /guard/strays/stop. The writes are the paired
 *           |  browser's alone (localAuth.ts SESSION_WRITES): a script
 *           |  holding the key must not stop processes or lift the
 *           |  memory question.
 *  Note     |  Stop accepts only ids the watcher listed, and the
 *           |  watcher refuses anything Ancile did not start.
 * ------------------------------------------------------------------
 */

import { GuardStopStraysRequest } from '@nvx/contracts';
import { Hono } from 'hono';
import type { AppEnv } from '../app';
import { body } from '../http/body';
import type { HostGuard } from './index';
import type { GuardLedger } from './ledger';
import type { StrayWatcher } from './strays';

export function guardRoutes(deps: { guard: HostGuard; strays: StrayWatcher; ledger: GuardLedger }) {
  const r = new Hono<AppEnv>();

  r.get('/guard', (c) => c.json(deps.guard.state()));

  r.get('/guard/events', async (c) => {
    const n = Number(c.req.query('limit') ?? '20');
    return c.json({
      items: await deps.ledger.recent(Number.isFinite(n) ? Math.min(100, Math.max(1, n)) : 20),
    });
  });

  r.post('/guard/start-anyway', (c) => c.json({ until: deps.guard.startAnyway() }));

  r.post('/guard/strays/stop', async (c) => {
    const req = await body(c, GuardStopStraysRequest);
    const out = await deps.strays.stop(req.ids);
    for (const s of out.stoppedStrays)
      deps.ledger.add({ resource: 'strays', kind: 'stray_stopped', level: null, label: s.name, count: 1 });
    return c.json({ stopped: out.stopped, refused: out.refused });
  });

  return r;
}
