/**
 * ------------------------------------------------------------------
 *  Title    |  A person's compute action is a ledger row
 *  Ref      |  spec RL1 (RL1c, section 3.4) · services/core/src/compute/routes.ts
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  An action pressed in Compute is recorded as a small
 *           |  `compute` row (who, which node, the listed rate, the
 *           |  reason), only when the Controller accepted it, and a
 *           |  ledger that fails never stops the action.
 *  How      |  The real route over a fake Controller and an in-memory
 *           |  ledger.
 * ------------------------------------------------------------------
 */
import { Hono } from 'hono';
import { describe, expect, it } from 'vitest';
import type { AppEnv } from '../../src/app';
import { computeRoutes } from '../../src/compute/routes';
import { errorHandler } from '../../src/obs/errors';
import { MemoryRunLedger } from '../../src/runs/ledger';
import { ownerMiddleware } from '../support/ownerAction';
import { FakeController, node } from './fake-controller';

function rig() {
  const ctl = new FakeController();
  ctl.nodes = [node({ id: 'node_a', name: 'my A6000', observed_state: 'stopped', hourly_rate: 0.79 })];
  const effects = new MemoryRunLedger();
  const a = new Hono<AppEnv>();
  a.use('*', ownerMiddleware);
  a.onError(errorHandler);
  a.route('/api/v1', computeRoutes({ client: ctl, effects, now: () => new Date('2026-11-04T01:00:00Z') }));
  const act = (body: unknown) =>
    a.request('/api/v1/compute/nodes/node_a/actions', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
  return { ctl, effects, act };
}

describe('a person’s action from Compute', () => {
  it('is recorded with the node, the listed rate and the reason, and no run or thread', async () => {
    const r = rig();
    const res = await r.act({ action: 'start', reason: 'Testing a model' });
    expect(res.status).toBe(202);
    expect(r.effects.compute).toHaveLength(1);
    expect(r.effects.compute[0]).toMatchObject({
      runId: null,
      threadId: null,
      effect: {
        action: 'start',
        by: 'person',
        node_id: 'node_a',
        node_name: 'my A6000',
        rate_usd_hour: 0.79,
        reason: 'Testing a model',
        settled_usd: null,
      },
    });
  });

  it('a stop carries no rate, and the default reason says where it was asked', async () => {
    const r = rig();
    await r.act({ action: 'stop' });
    expect(r.effects.compute[0]?.effect).toMatchObject({
      action: 'stop',
      rate_usd_hour: null,
      reason: 'Asked in Settings → Models',
    });
  });

  it('is not recorded when the Controller refuses it', async () => {
    const r = rig();
    r.ctl.down = true;
    const res = await r.act({ action: 'start' });
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(r.effects.compute).toHaveLength(0);
  });

  it('a ledger that fails never stops the action', async () => {
    const r = rig();
    r.effects.recordCompute = async () => {
      throw new Error('db away');
    };
    expect((await r.act({ action: 'stop' })).status).toBe(202);
  });
});
