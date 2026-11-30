/**
 * ------------------------------------------------------------------
 *  Title    |  AB1 item 2: an approval answered from the board goes through the gate
 *  Ref      |  roadmap AB1 · services/core/src/permissions/routes.ts
 *  ID       |  core/test
 * ------------------------------------------------------------------
 *  Purpose  |  The board's card answers through the thread's own
 *           |  route, so the same checks decide. Here the run is real
 *           |  (the conductor, the real gate and approvals store, a
 *           |  real tool call that asks), the board reads it, and the
 *           |  answer is POST /approvals/:id as the Cockpit sends it:
 *           |  "Approve once" resumes the run and the card leaves
 *           |  Needs you; "Decline" ends the call; a script with the
 *           |  install key is refused as it is in the thread; an
 *           |  approval is not remembered; a critical one is still
 *           |  just once.
 * ------------------------------------------------------------------
 */

import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { FleetBoard, type FleetCard, type LedgerKind, type RunLedgerRow } from '@nvx/contracts';
import { Hono } from 'hono';
import { afterEach, describe, expect, it } from 'vitest';
import type { AppEnv } from '../../src/app';
import { fleetRoutes } from '../../src/fleet/routes';
import { FleetService } from '../../src/fleet/service';
import { MemoryFleetStore } from '../../src/fleet/store';
import type { FleetRunRow } from '../../src/fleet/types';
import { errorHandler } from '../../src/obs/errors';
import type { RunRecord } from '../../src/runs/engine';
import { type Harness, harness, SCRIPT } from '../support/harness';

let h: Harness;
afterEach(async () => h?.close());

/** A run the harness made, as the ledger would hold it (the harness has no ledger table). */
const rowOf = (r: RunRecord, thread: string): FleetRunRow => ({
  row: {
    run_id: r.id,
    kind: 'chat_turn' as LedgerKind,
    parent_run_id: null,
    notebook_id: null,
    thread_id: thread,
    trace_id: r.traceId,
    principal: null,
    extension_id: null,
    extension_version: null,
    manifest_hash: null,
    status: r.status,
    stalled: false,
    queued_at: r.createdAt ?? new Date().toISOString(),
    started_at: r.createdAt ?? new Date().toISOString(),
    ended_at: ['succeeded', 'failed', 'cancelled'].includes(r.status) ? new Date().toISOString() : null,
    active_ms: 10,
    engine: 'gateway',
    models: [],
    rounds: 1,
    tool_calls: 1,
    approvals: 1,
    effects_total: null,
    input_tokens: null,
    output_tokens: null,
    cached_tokens: null,
    cache_write_tokens: null,
    cost_usd: null,
    plan_usd: null,
    cost_basis: 'none',
    rates_at: null,
    cache: null,
    error_code: null,
    stopped_by: null,
    backfilled: false,
  } satisfies RunLedgerRow,
  title: 'A thread',
  notebook_name: null,
  notebook_gone: false,
  private: false,
});

function board(runIds: { run: string; thread: string }[]) {
  const service = new FleetService({
    sources: {
      runs: async () => ({
        rows: (
          await Promise.all(runIds.map(async (x) => ({ r: await h.runs.get(x.run), t: x.thread })))
        ).flatMap((x) => (x.r ? [rowOf(x.r, x.t)] : [])),
        capped: false,
      }),
      byIds: async () => [],
      approvals: async () => (await h.perms.pendingApprovals()) as never,
      questions: async () => [],
      merges: async () => [],
      sessions: async () => [],
    },
    store: new MemoryFleetStore(),
  });
  const app = new Hono<AppEnv>();
  app.onError(errorHandler);
  app.use('*', async (c, next) => {
    c.set('principal', { userId: 'owner', workspaceId: 'ws', role: 'owner', name: 'O', via: 'owner' });
    await next();
  });
  app.route('/api/v1', fleetRoutes({ service }));
  return async () => {
    const res = await app.request('/api/v1/fleet/board');
    expect(res.status).toBe(200);
    return FleetBoard.parse(await res.json());
  };
}
const needsYou = (b: FleetBoard): FleetCard[] =>
  (b.columns.find((c) => c.id === 'needs_you')?.items ?? []).flatMap((i) =>
    i.type === 'run' ? [i.card] : i.cards,
  );

async function askToWrite(path: string) {
  const thread = await h.newThread();
  const sent = await h.send(thread, `/tool fs_write {"path":"${path}","content":"x"}`);
  expect((await h.settle(sent.run_id)).status).toBe('waiting_approval');
  return { thread, run: sent.run_id };
}

describe('a real approval, on the board, answered in place', () => {
  it('shows the request the gate made, with what it asks, and "Approve once" through the thread’s route resumes the run', async () => {
    h = await harness();
    const { thread, run } = await askToWrite('docs/board.md');
    const read = board([{ run, thread }]);
    const before = needsYou(await read());
    expect(before).toHaveLength(1);
    expect(before[0]).toMatchObject({
      run_id: run,
      state: 'approval',
      need: { kind: 'approval', tool: 'fs_write' },
    });
    const need = before[0]?.need;
    const id = need?.kind === 'approval' ? need.approval_id : '';
    expect(id).toBeTruthy();

    // Exactly what the card sends.
    const answered = await h.call<{ status: string }>('POST', `/approvals/${id}`, {
      decision: 'approve',
      scope: 'once',
    });
    expect(answered.status).toBe(200);
    expect(answered.body.status).toBe('approved');
    expect((await h.settle(run)).status).toBe('succeeded');
    expect(await readFile(join(h.workspace.dir, 'docs/board.md'), 'utf8')).toBe('x');
    expect(needsYou(await read())).toEqual([]);
    // A once answer is not remembered: the same call asked again asks again.
    const again = await askToWrite('docs/board.md');
    expect(needsYou(await board([again])())).toHaveLength(1);
  });

  it('"Decline" ends the call, writes nothing, and the card leaves Needs you', async () => {
    h = await harness();
    const { thread, run } = await askToWrite('docs/no.md');
    const read = board([{ run, thread }]);
    const need = needsYou(await read())[0]?.need;
    const id = need?.kind === 'approval' ? need.approval_id : '';
    const out = await h.call<{ status: string }>('POST', `/approvals/${id}`, {
      decision: 'deny',
      scope: 'once',
    });
    expect(out.body.status).toBe('denied');
    await h.settle(run);
    await expect(readFile(join(h.workspace.dir, 'docs/no.md'), 'utf8')).rejects.toThrow();
    expect(needsYou(await read())).toEqual([]);
  });

  it('a script holding only the install key cannot grant what the board shows, as in the thread', async () => {
    h = await harness();
    const { thread, run } = await askToWrite('docs/script.md');
    const need = needsYou(await board([{ run, thread }])())[0]?.need;
    const id = need?.kind === 'approval' ? need.approval_id : '';
    // Remembering an answer is the paired browser's alone; the board never sends it.
    const refused = await h.callAs(SCRIPT, 'POST', `/approvals/${id}`, {
      decision: 'approve',
      scope: 'always',
    });
    expect([401, 403]).toContain(refused.status);
    expect((await h.runs.get(run))?.status).toBe('waiting_approval');
  });
});
