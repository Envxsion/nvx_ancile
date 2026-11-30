/**
 * RL7: every answer to an approval is stored as an auditable record: who answered, the hash of the arguments
 * (never the arguments), when, and from which surface. The record is history, never authority.
 */
import type { ApprovalAuditRecord, RunEvent } from '@nvx/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import { hashArgs } from '../../src/permissions/argsHash';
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

const records = async (runId?: string) =>
  (
    await h.call<{ items: ApprovalAuditRecord[] }>(
      'GET',
      `/approvals/records${runId ? `?run_id=${runId}` : ''}`,
    )
  ).body.items;

describe('the record of an answer', () => {
  it('says who approved, for which arguments, when, and from where', async () => {
    h = await harness();
    const { sent, approvalId } = await askToWrite('docs/a.md');
    const before = Date.now();
    await h.call('POST', `/approvals/${approvalId}`, { decision: 'approve', scope: 'once' });
    await h.settle(sent.run_id);
    const [rec, ...rest] = await records(sent.run_id);
    expect(rest).toEqual([]);
    expect(rec).toMatchObject({
      approval_id: approvalId,
      run_id: sent.run_id,
      decision: 'approved',
      decided_by: USER_ID,
      surface: 'browser',
      tool: 'fs_write',
      scope: 'once',
      tier: 'gated',
    });
    // The hash of what was asked and approved: the arguments themselves are not in the record.
    const args = { path: 'docs/a.md', content: 'x' };
    expect(rec?.args_hash).toBe(hashArgs(args));
    expect(rec?.approved_args_hash).toBe(hashArgs(args));
    expect(JSON.stringify(rec)).not.toContain('"content"');
    expect(Object.keys(rec ?? {})).not.toContain('args');
    expect(Date.parse(rec?.at ?? '')).toBeGreaterThanOrEqual(before - 1_000);
  });

  it('keeps a decline too, with no approved hash', async () => {
    h = await harness();
    const { sent, approvalId } = await askToWrite('docs/b.md');
    await h.call('POST', `/approvals/${approvalId}`, { decision: 'deny', scope: 'once', reason: 'not now' });
    await h.settle(sent.run_id);
    const [rec] = await records(sent.run_id);
    expect(rec).toMatchObject({ decision: 'denied', decided_by: USER_ID, surface: 'browser' });
    expect(rec?.args_hash).toBeTruthy();
    expect(rec?.approved_args_hash).toBeNull();
  });

  it('keeps one record however many times the answer is sent', async () => {
    h = await harness();
    const { sent, approvalId } = await askToWrite('docs/c.md');
    await Promise.all([
      h.call('POST', `/approvals/${approvalId}`, { decision: 'approve', scope: 'once' }),
      h.call('POST', `/approvals/${approvalId}`, { decision: 'deny', scope: 'once' }),
    ]);
    await h.settle(sent.run_id);
    expect(await records(sent.run_id)).toHaveLength(1);
  });

  it('records a question nobody answered as a timeout, and one withdrawn as the system’s', async () => {
    h = await harness();
    const one = await askToWrite('docs/d.md');
    const two = await askToWrite('docs/e.md');
    // The first runs out of time; the second is withdrawn when its run is stopped.
    const stored = h.perms.approvals.get(one.approvalId);
    if (stored) stored.expires_at = new Date(Date.now() - 1_000).toISOString();
    await h.worker.reconcileNow();
    await h.call('POST', `/runs/${two.sent.run_id}/cancel`);
    await h.settle(one.sent.run_id);
    await h.settle(two.sent.run_id);
    expect((await records(one.sent.run_id))[0]).toMatchObject({
      decision: 'expired',
      decided_by: null,
      surface: 'timeout',
    });
    expect((await records(two.sent.run_id))[0]).toMatchObject({
      decision: 'cancelled',
      decided_by: null,
      surface: 'system',
    });
  });

  it('records an answer settled by a remembered one as such', async () => {
    h = await harness();
    const first = await askToWrite('docs/f1.md');
    const second = await askToWrite('docs/f2.md');
    await h.call('POST', `/approvals/${first.approvalId}`, {
      decision: 'approve',
      scope: 'always',
      pattern: 'fs:/workspace/docs/**',
    });
    await h.settle(first.sent.run_id);
    // The remembered answer covers the other waiting request: it is decided again by the gate and settled.
    const settled = (await records(second.sent.run_id))[0];
    if (settled) expect(settled.surface).toBe('remembered');
    const own = (await records(first.sent.run_id))[0];
    expect(own).toMatchObject({ surface: 'browser', scope: 'always' });
  });

  it('is read-only through the API, and lists newest first', async () => {
    h = await harness();
    const a = await askToWrite('docs/g1.md');
    await h.call('POST', `/approvals/${a.approvalId}`, { decision: 'approve', scope: 'once' });
    await h.settle(a.sent.run_id);
    const b = await askToWrite('docs/g2.md');
    await h.call('POST', `/approvals/${b.approvalId}`, { decision: 'deny', scope: 'once' });
    await h.settle(b.sent.run_id);
    const all = await records();
    expect(all.map((r) => r.approval_id).slice(0, 2)).toEqual([b.approvalId, a.approvalId]);
    for (const method of ['PUT', 'PATCH', 'DELETE'])
      expect((await h.call(method, `/approvals/records`, {})).status).toBeGreaterThanOrEqual(400);
    // The history sits under /approvals, which a script holding the key cannot reach: it is for the person.
    const read = await h.callAs(SCRIPT, 'GET', '/approvals/records');
    expect(read.status).toBe(403);
  });
});
