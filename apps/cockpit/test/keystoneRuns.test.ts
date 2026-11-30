/**
 * Title    |  Ctrl+K finds runs (DC1: every control does something)
 * Ref      |  DC1; packages/contracts/src/runs.ts RunLedgerPage
 * ID       |  apps/cockpit/test/keystoneRuns.test.ts
 * Purpose  |  The runs section of the palette read `items` from GET /runs, but Core answers with `rows`: the section
 *          |  never showed a run, and the palette logged "Query data cannot be undefined" each time it searched.
 * How      |  The provider the palette mounts, with the answer in the shape Core's own contract gives.
 * Note     |  The sweep (tests/sweep) found it: it opened Ctrl+K, and the page logged a console error.
 */
import type { RunLedgerRow } from '@nvx/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const net = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock('../src/lib/api', async (importOriginal) => {
  const real = await importOriginal<typeof import('../src/lib/api')>();
  return { ...real, api: { ...real.api, get: net.get } };
});

import { runsProvider } from '../src/keystone/providers';
import { queryClient } from '../src/lib/query';

const row = {
  run_id: 'run_01M85PK01C1R05BZ25MV4S1GN1',
  kind: 'chat_turn',
  notebook_id: null,
  thread_id: 'thr_01M85PJS3GSJP1FVNDR9JZ2W1C',
  status: 'succeeded',
  models: ['offline/test'],
  queued_at: '2026-11-24T01:00:00.000Z',
  started_at: '2026-11-24T01:00:01.000Z',
  ended_at: '2026-11-24T01:00:03.000Z',
} as unknown as RunLedgerRow;

describe('the runs section of Ctrl+K', () => {
  const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
  beforeEach(() => {
    queryClient.clear();
    errors.mockClear();
  });
  afterEach(() => net.get.mockReset());

  it('lists the runs Core answers with, in the shape its contract gives (rows, not items)', async () => {
    net.get.mockResolvedValue({ rows: [row], next_cursor: null, totals: {}, kept_days: 90 });
    const found = await runsProvider.search('chat turn', { notebooks: [] } as never);
    expect(found.map((i) => i.title)).toEqual(['chat turn run on offline/test']);
    expect(found[0]?.go).toEqual({ to: '/t/$threadId', params: { threadId: row.thread_id } });
    expect(errors).not.toHaveBeenCalled();
  });

  it('shows nothing, and says nothing wrong, when there are no runs yet', async () => {
    net.get.mockResolvedValue({ rows: [], next_cursor: null, totals: {}, kept_days: 90 });
    expect(await runsProvider.search('chat turn', { notebooks: [] } as never)).toEqual([]);
    expect(errors).not.toHaveBeenCalled();
  });
});
