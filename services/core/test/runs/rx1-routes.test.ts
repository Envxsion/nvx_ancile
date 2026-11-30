/**
 * RX1: the routes behind the thread's notices (Wait, Retry after review), and a run that ends with something
 * a person approved still unrun (HD1): it fails, loudly, and names what was left.
 */
import type { RunEvent } from '@nvx/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import { type Harness, harness, SCRIPT, USER_ID } from '../support/harness';

let h: Harness;
afterEach(async () => h?.close());

async function askToWrite(path: string) {
  const t = await h.newThread();
  const sent = await h.send(t, `/tool fs_write {"path":"${path}","content":"x"}`);
  expect((await h.settle(sent.run_id)).status).toBe('waiting_approval');
  const ask = (await h.eventsOf(sent.run_id)).find(
    (e): e is Extract<RunEvent, { type: 'approval.required' }> => e.type === 'approval.required',
  );
  return { t, sent, approvalId: ask?.approval_id as string };
}

describe('Wait and Retry after review', () => {
  it('refuse a run that is not stalled or interrupted', async () => {
    h = await harness();
    const { sent } = await askToWrite('docs/w.md');
    expect((await h.call('POST', `/runs/${sent.run_id}/wait`, {})).status).toBe(404);
    expect((await h.call('POST', `/runs/${sent.run_id}/retry-after-review`)).status).toBe(404);
    expect((await h.call('POST', '/runs/run_nothing/wait', {})).status).toBe(404);
  });

  it('put an interrupted run back in the queue', async () => {
    h = await harness();
    const { t, sent } = await askToWrite('docs/r.md');
    const run = await h.runs.get(sent.run_id);
    if (!run) throw new Error('no run');
    // Stand in for an interruption: the run waits for a person.
    const interruption = {
      at: new Date().toISOString(),
      reason: 'lease_lost' as const,
      attempts: 0,
      effects: [
        {
          kind: 'file' as const,
          label: 'Wrote docs/r.md',
          tool: 'fs_write',
          step: 1,
          state: 'done' as const,
          approved: true,
        },
      ],
      effects_total: 1,
    };
    const moved = await h.runs.save(
      { ...run, status: 'interrupted', leaseOwner: null, interruption },
      { status: 'waiting_approval' },
    );
    expect(moved).toBe(true);
    // The thread says so, with what the run had already done.
    const path = await h.call<{ attention?: { state: string; effects?: Array<{ label: string }> } }>(
      'GET',
      `/threads/${t}/path`,
    );
    expect(path.body.attention).toMatchObject({
      state: 'interrupted',
      effects: [{ label: 'Wrote docs/r.md' }],
    });
    // "After review" is you, in the window: the install key alone is refused, and nothing moves.
    expect((await h.callAs(SCRIPT, 'POST', `/runs/${sent.run_id}/retry-after-review`)).status).toBe(403);
    expect((await h.runs.get(sent.run_id))?.status).toBe('interrupted');
    const out = await h.call<{ status: string }>('POST', `/runs/${sent.run_id}/retry-after-review`);
    expect(out.status).toBe(200);
    expect(out.body.status).toBe('queued');
  });
});

describe('Retry after review uses the resume check (HO2d)', () => {
  async function interrupted(h2: Harness) {
    const { sent } = await askToWrite('docs/q.md');
    const run = await h2.runs.get(sent.run_id);
    if (!run) throw new Error('no run');
    await h2.runs.save(
      {
        ...run,
        status: 'interrupted',
        leaseOwner: null,
        interruption: {
          at: new Date().toISOString(),
          reason: 'lease_lost' as const,
          attempts: 0,
          effects: [],
          effects_total: 0,
        },
      },
      { status: 'waiting_approval' },
    );
    return sent.run_id;
  }

  it('is held by a line that blocks, however often it is acknowledged', async () => {
    const retried: string[] = [];
    h = await harness({
      taskState: {
        resume: {
          openApprovals: async () => 1,
          retry: async (id) => {
            retried.push(id);
            return true;
          },
        },
      },
    });
    const id = await interrupted(h);
    const out = await h.call<{ resumed: boolean; status: string; check: { lines: Array<{ code: string }> } }>(
      'POST',
      `/runs/${id}/retry-after-review`,
      { acknowledged: true },
    );
    expect(out.status).toBe(200);
    expect(out.body).toMatchObject({ resumed: false, status: 'interrupted' });
    expect(out.body.check.lines.map((l) => l.code)).toContain('approval_open');
    expect(retried).toEqual([]);
  });

  it('shows the lines that ask, and goes on only once they are acknowledged', async () => {
    const retried: string[] = [];
    h = await harness({
      taskState: {
        resume: {
          retry: async (id) => {
            retried.push(id);
            return true;
          },
        },
      },
    });
    const id = await interrupted(h);
    const first = await h.call<{ resumed: boolean; check: { lines: Array<{ severity: string }> } }>(
      'POST',
      `/runs/${id}/retry-after-review`,
    );
    expect(first.body.resumed).toBe(false);
    expect(first.body.check.lines.some((l) => l.severity === 'asks')).toBe(true);
    expect(retried).toEqual([]);
    const second = await h.call<{ resumed: boolean; status: string }>(
      'POST',
      `/runs/${id}/retry-after-review`,
      {
        acknowledged: true,
      },
    );
    expect(second.body).toMatchObject({ resumed: true, status: 'queued' });
    expect(retried).toEqual([id]);
  });
});

describe('an approved call left unrun (HD1)', () => {
  it('fails the run loudly, naming the tool, instead of ending it as a success', async () => {
    h = await harness();
    const { sent, approvalId } = await askToWrite('docs/u.md');
    // A second yes the run never acted on: approved, never started.
    const ghost = await h.perms.createApproval({
      runId: sent.run_id,
      stepSeq: 99,
      threadId: null,
      callId: 'ghost-call',
      principal: 'user',
      tool: 'fs_delete',
      action: 'fs.delete',
      resource: 'fs:/workspace/docs/ghost.md',
      args: { path: 'docs/ghost.md' },
      argsPreview: { path: 'docs/ghost.md' },
      tier: 'gated',
      suggestions: [],
    });
    await h.perms.resolveApproval(ghost.id, { status: 'approved', decidedBy: USER_ID, scope: 'once' });
    await h.call('POST', `/approvals/${approvalId}`, { decision: 'approve', scope: 'once' });
    const done = await h.settle(sent.run_id);
    expect(done.status).toBe('failed');
    expect((done.error as { code?: string } | undefined)?.code).toBe('run.approved_unrun');
  });

  it('does not touch a run whose approved calls all ran', async () => {
    h = await harness();
    const { sent, approvalId } = await askToWrite('docs/ok.md');
    await h.call('POST', `/approvals/${approvalId}`, { decision: 'approve', scope: 'once' });
    expect((await h.settle(sent.run_id)).status).toBe('succeeded');
  });
});
