/**
 * ------------------------------------------------------------------
 *  Title    |  Run ledger routes
 *  Ref      |  ROADMAP.md RL1 · docs/api.md (Runs)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  GET /runs: the ledger, newest first, filtered by
 *           |  notebook, model, kind, status and time. GET /runs/:id:
 *           |  one run's row.
 *           |  GET /runs/days: older runs as daily totals (RL1c).
 *  How      |  Read-only, behind the normal /api/v1 guard. A notebook
 *           |  in Recently deleted is hidden; its rows return when it
 *           |  is restored. Rows hold no content (see the contract).
 * ------------------------------------------------------------------
 */

import {
  RunLedgerDays,
  RunLedgerDaysQuery,
  RunLedgerPage,
  RunLedgerQuery,
  RunLedgerRow,
} from '@nvx/contracts';
import { Hono } from 'hono';
import type { AppEnv } from '../app';
import { badRequest, notFound } from '../obs/errors';
import type { PgRunLedger } from './ledger';

export function runLedgerRoutes(deps: { ledger: Pick<PgRunLedger, 'list' | 'get' | 'days'> }) {
  const r = new Hono<AppEnv>();

  r.get('/runs', async (c) => {
    const q = RunLedgerQuery.safeParse(c.req.query());
    if (!q.success) throw badRequest(q.error.issues[0]?.message ?? 'The query is not valid');
    return c.json(RunLedgerPage.parse(await deps.ledger.list(q.data)));
  });

  // RL1c: runs older than 90 days, kept as daily totals. Mounted before /runs/:id so "days" is not read as a run id.
  r.get('/runs/days', async (c) => {
    const q = RunLedgerDaysQuery.safeParse(c.req.query());
    if (!q.success) throw badRequest(q.error.issues[0]?.message ?? 'The query is not valid');
    return c.json(RunLedgerDays.parse(await deps.ledger.days(q.data)));
  });

  r.get('/runs/:id', async (c) => {
    const row = await deps.ledger.get(c.req.param('id'));
    if (!row) throw notFound('That run');
    return c.json(RunLedgerRow.parse(row));
  });

  return r;
}
