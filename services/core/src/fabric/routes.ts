/**
 * ------------------------------------------------------------------
 *  Title    |  /fabric: payment sources, orders and limits
 *  Ref      |  roadmap FB1, PS1 · docs/api.md (Fabric)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Read the fabric (every source, its readings, your orders
 *           |  and meters, the ladder, the queues, the status bar's
 *           |  instrument) and save or clear the order for a family.
 *  How      |  Thin routes over Fabric. Saving refreshes the registry's
 *           |  view at once, so the next turn already follows it.
 *  Note     |  Saving or clearing an order is the paired browser's
 *           |  alone (http/localAuth.ts SESSION_WRITES), like a routing
 *           |  chain: it decides which provider a prompt goes to. No
 *           |  key, token or account is read or returned.
 * ------------------------------------------------------------------
 */

import { AncileError, SavePaymentOrderRequest } from '@nvx/contracts';
import { Hono } from 'hono';
import type { AppEnv } from '../app';
import { body } from '../http/body';
import type { Fabric } from './fabric';

const FAMILY = /^[a-z][a-z0-9_-]{0,39}$/;

function family(raw: string): string {
  if (!FAMILY.test(raw))
    throw new AncileError({
      code: 'fabric.order_invalid',
      title: 'This order cannot be saved',
      hint: 'The family name is not one NVX Ancile knows. Reload Settings › Models › Payment sources.',
      status: 422,
      errorClass: 'permanent',
    });
  return raw;
}

export function fabricRoutes(deps: { fabric: Fabric }) {
  const r = new Hono<AppEnv>();

  r.get('/fabric', async (c) => c.json(await deps.fabric.snapshot()));

  r.put('/fabric/orders/:family', async (c) => {
    const fam = family(c.req.param('family'));
    const req = await body(c, SavePaymentOrderRequest);
    await deps.fabric.saveOrder({ family: fam, ...req });
    return c.json(await deps.fabric.snapshot());
  });

  r.delete('/fabric/orders/:family', async (c) => {
    await deps.fabric.clearOrder(family(c.req.param('family')));
    return c.json(await deps.fabric.snapshot());
  });

  return r;
}
