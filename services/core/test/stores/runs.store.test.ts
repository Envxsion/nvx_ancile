/**
 * Durable runs (DESIGN.md §7.5): leases, compare-and-set saves, the sweeper's
 * view and idempotent steps, plus the run event log, from both backends.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import type { RunRecord, RunStore } from '../../src/runs/engine';
import { MemoryRunEventLog, PgRunEventLog, type RunEventLog } from '../../src/runs/events';
import { MemoryRunStore, PgRunStore } from '../../src/runs/store';
import { MemoryThreadRepo, PgThreadRepo, type ThreadRepo } from '../../src/threads/repo';
import { eachBackend, uid } from '../support/stores';

eachBackend('run store and event log', (backend) => {
  let runs: RunStore;
  let events: RunEventLog;
  let threads: ThreadRepo;
  let ws: string;

  beforeEach(() => {
    const b = backend();
    ws = b.owner.workspaceId;
    runs = b.sql ? new PgRunStore(b.sql) : new MemoryRunStore();
    events = b.sql ? new PgRunEventLog(b.sql) : new MemoryRunEventLog();
    threads = b.sql ? new PgThreadRepo(b.sql) : new MemoryThreadRepo();
  });

  const newRun = (threadId: string | null = null) =>
    runs.create({
      id: uid('run'),
      kind: 'chat_turn',
      traceId: '1'.repeat(32),
      threadId,
      messageId: null,
      checkpoint: { step: 0 },
    });

  /** Claim until this run comes up: other tests may have left queued runs. */
  const claimThis = async (id: string, owner: string): Promise<RunRecord> => {
    for (let i = 0; i < 50; i++) {
      const got = await runs.claim(owner, 30_000);
      if (!got) break;
      if (got.id === id) return got;
      await runs.save({ ...got, status: 'cancelled' }, { status: 'running', owner });
    }
    throw new Error(`run ${id} was never claimed`);
  };

  it('creates a queued run and claims it under a lease that can be renewed', async () => {
    const run = await newRun();
    expect(run).toMatchObject({ status: 'queued', attempt: 0, stepCursor: 0, checkpoint: { step: 0 } });
    expect((await runs.get(run.id))?.status).toBe('queued');

    const claimed = await claimThis(run.id, 'wkr_a');
    expect(claimed).toMatchObject({ status: 'running', leaseOwner: 'wkr_a' });
    expect(await runs.renew(run.id, 'wkr_a', 30_000)).toBe(true);
    expect(await runs.renew(run.id, 'wkr_b', 30_000)).toBe(false);
  });

  it('claims a burst several at a time, oldest first, each exactly once', async () => {
    // Other test files share this database and queue runs of their own:
    // judge only ours, wherever they land among the claims.
    const made = [];
    for (let i = 0; i < 3; i++) made.push(await newRun());
    const ours = new Set(made.map((r) => r.id));
    const claimed: string[] = [];
    for (let round = 0; round < 50 && claimed.filter((id) => ours.has(id)).length < 3; round++) {
      const batch = (await runs.claimMany?.(`wkr_${round}`, 30_000, 2)) ?? [];
      if (!batch.length) break;
      expect(batch.length).toBeLessThanOrEqual(2);
      expect(batch.every((r) => r.status === 'running')).toBe(true);
      claimed.push(...batch.map((r) => r.id));
    }
    const mine = claimed.filter((id) => ours.has(id));
    expect(mine).toEqual(made.map((r) => r.id));
    expect(new Set(claimed).size).toBe(claimed.length);
  });

  it('saves only while the stored run still matches, and clears the lease when it stops running', async () => {
    const run = await newRun();
    const claimed = await claimThis(run.id, 'wkr_a');
    const next = { ...claimed, stepCursor: 2, checkpoint: { step: 2 } };
    expect(await runs.save(next, { status: 'running', owner: 'wkr_b' })).toBe(false);
    expect(await runs.save(next, { status: 'running', owner: 'wkr_a' })).toBe(true);
    expect((await runs.get(run.id))?.checkpoint).toEqual({ step: 2 });

    expect(await runs.save({ ...next, status: 'succeeded' }, { status: 'running', owner: 'wkr_a' })).toBe(
      true,
    );
    const done = await runs.get(run.id);
    expect(done?.status).toBe('succeeded');
    expect(done?.leaseOwner ?? null).toBeNull();
    // A second writer that still thinks it is running has lost the run.
    expect(await runs.save({ ...next, status: 'failed' }, { status: 'running', owner: 'wkr_a' })).toBe(false);
  });

  it('finds lapsed leases for the sweeper, and a thread’s active and past runs', async () => {
    const thread = uid('thr');
    await threads.createThread({ id: thread, workspace_id: ws });
    // An earlier fact-check in the thread, finished.
    const check = await runs.create({
      id: uid('run'),
      kind: 'factcheck',
      traceId: '2'.repeat(32),
      threadId: thread,
      messageId: null,
      checkpoint: {},
    });
    const claimedCheck = await claimThis(check.id, 'wkr_a');
    await runs.save({ ...claimedCheck, status: 'succeeded' }, { status: 'running', owner: 'wkr_a' });

    const run = await newRun(thread);
    // One active run per thread: a second is refused while the first is live.
    await expect(newRun(thread)).rejects.toMatchObject({ code: 'run.already_running' });
    await claimThis(run.id, 'wkr_a');
    // A lease of 1 ms has lapsed by the time we look.
    await runs.renew(run.id, 'wkr_a', 1);
    await new Promise((r) => setTimeout(r, 20));
    expect((await runs.expiredLeases(new Date())).map((r) => r.id)).toContain(run.id);

    expect((await runs.activeForThread(thread)).map((r) => r.id)).toContain(run.id);
    expect((await runs.forThread(thread, 'factcheck')).length).toBe(1);
    expect((await runs.withStatus('running')).map((r) => r.id)).toContain(run.id);
  });

  it('records each step once, by its sequence', async () => {
    const run = await newRun();
    expect(await runs.step(run.id, 1)).toBeUndefined();
    const step = {
      runId: run.id,
      seq: 1,
      kind: 'tool',
      idempotencyKey: `${run.id}:1`,
      status: 'in_progress' as const,
      input: { path: 'a.md' },
      output: null,
    };
    await runs.putStep(step);
    await runs.putStep({ ...step, status: 'succeeded', output: { ok: true } });
    expect(await runs.step(run.id, 1)).toMatchObject({
      status: 'succeeded',
      output: { ok: true },
      input: { path: 'a.md' },
    });
  });

  describe('the fence (HD1)', () => {
    it('adds one to a run’s fence at every claim', async () => {
      const run = await newRun();
      const first = await claimThis(run.id, 'wkr_a');
      expect(first.fence).toBe(1);
      // Put back (the sweeper), then claimed again, even by the same worker.
      await runs.save({ ...first, status: 'queued' }, { status: 'running', owner: 'wkr_a' });
      const second = await claimThis(run.id, 'wkr_a');
      expect(second.fence).toBe(2);
    });

    it('refuses a write from a worker whose lease was taken, even if the same worker took it back', async () => {
      const run = await newRun();
      const old = await claimThis(run.id, 'wkr_a');
      await runs.save({ ...old, status: 'queued' }, { status: 'running', owner: 'wkr_a' });
      const now = await claimThis(run.id, 'wkr_a');
      const stale = { ...old, stepCursor: 9, checkpoint: { step: 9 } };
      // The owner and the status both match; only the fence says this is not the same lease.
      expect(await runs.save(stale, { status: 'running', owner: 'wkr_a', fence: old.fence as number })).toBe(
        false,
      );
      expect((await runs.get(run.id))?.checkpoint).toEqual({ step: 0 });
      expect(
        await runs.save(
          { ...now, checkpoint: { step: 1 } },
          {
            status: 'running',
            owner: 'wkr_a',
            fence: now.fence as number,
          },
        ),
      ).toBe(true);
      // A renewal under the old fence is not a renewal.
      expect(await runs.renew(run.id, 'wkr_a', 30_000, old.fence as number)).toBe(false);
      expect(await runs.renew(run.id, 'wkr_a', 30_000, now.fence as number)).toBe(true);
    });

    it('refuses a step from a fenced-out worker and records the current one', async () => {
      const run = await newRun();
      const old = await claimThis(run.id, 'wkr_a');
      await runs.save({ ...old, status: 'queued' }, { status: 'running', owner: 'wkr_a' });
      const now = await claimThis(run.id, 'wkr_b');
      const step = {
        runId: run.id,
        seq: 1,
        kind: 'tool_call',
        idempotencyKey: `${run.id}:1`,
        status: 'in_progress' as const,
        input: { x: 1 },
        output: null,
      };
      await expect(runs.putStep(step, old.fence as number)).rejects.toMatchObject({
        name: 'RunOwnershipLost',
      });
      expect(await runs.step(run.id, 1)).toBeUndefined();
      await runs.putStep(step, now.fence as number);
      expect((await runs.step(run.id, 1))?.status).toBe('in_progress');
    });

    it('says, in one read, which of a worker’s runs it still holds', async () => {
      const a = await newRun();
      const b = await newRun();
      const ra = await claimThis(a.id, 'wkr_a');
      const rb = await claimThis(b.id, 'wkr_a');
      expect(
        await runs.owned?.([
          { id: a.id, owner: 'wkr_a', fence: ra.fence as number },
          { id: b.id, owner: 'wkr_a', fence: rb.fence as number },
        ]),
      ).toEqual(new Set([a.id, b.id]));
      // b was taken (put back and claimed by another worker); a is still held.
      await runs.save({ ...rb, status: 'queued' }, { status: 'running', owner: 'wkr_a' });
      await claimThis(b.id, 'wkr_b');
      expect(
        await runs.owned?.([
          { id: a.id, owner: 'wkr_a', fence: ra.fence as number },
          { id: b.id, owner: 'wkr_a', fence: rb.fence as number },
        ]),
      ).toEqual(new Set([a.id]));
    });
  });

  describe('interrupted and stalled runs (RL8, RL7)', () => {
    it('keeps what an interrupted run had caused, off the thread’s one-live-run rule, and lets a retry find it', async () => {
      const thread = uid('thr');
      await threads.createThread({ id: thread, workspace_id: ws });
      const run = await newRun(thread);
      const claimed = await claimThis(run.id, 'wkr_a');
      const interruption = {
        at: new Date().toISOString(),
        reason: 'lease_lost' as const,
        attempts: 0,
        effects: [
          {
            kind: 'file' as const,
            label: 'Wrote notes.md',
            tool: 'fs_write',
            step: 2,
            state: 'done' as const,
            approved: true,
          },
        ],
        effects_total: 1,
      };
      expect(
        await runs.save(
          { ...claimed, status: 'interrupted', interruption },
          { status: 'running', owner: 'wkr_a', fence: claimed.fence as number },
        ),
      ).toBe(true);
      const got = await runs.get(run.id);
      expect(got).toMatchObject({ status: 'interrupted', interruption });
      expect(got?.leaseOwner ?? null).toBeNull();
      expect((await runs.interruptedForThread?.(thread))?.map((r) => r.id)).toEqual([run.id]);
      // It does not hold the thread: a new turn can start while it waits.
      expect(await runs.activeForThread(thread)).toEqual([]);
      const next = await newRun(thread);
      expect(next.status).toBe('queued');
    });

    it('marks a run stalled only for the worker that holds it, and clears the mark when it leaves running', async () => {
      const run = await newRun();
      const claimed = await claimThis(run.id, 'wkr_a');
      const claim = { owner: 'wkr_a', fence: claimed.fence as number };
      expect(await runs.markStalled?.(run.id, { owner: 'wkr_b', fence: claim.fence }, new Date())).toBe(
        false,
      );
      expect(await runs.markStalled?.(run.id, claim, new Date('2026-10-28T01:00:00Z'))).toBe(true);
      expect((await runs.get(run.id))?.stalledAt).toBe('2026-10-28T01:00:00.000Z');
      expect(await runs.markStalled?.(run.id, claim, null)).toBe(true);
      expect((await runs.get(run.id))?.stalledAt).toBeNull();
      await runs.markStalled?.(run.id, claim, new Date());
      await runs.save({ ...claimed, status: 'succeeded' }, { status: 'running', owner: 'wkr_a' });
      expect((await runs.get(run.id))?.stalledAt).toBeNull();
    });
  });

  it('numbers events in order, replays them after a point, and tells subscribers', async () => {
    const run = await newRun();
    const seen: number[] = [];
    const off = events.subscribe(run.id, (e) => seen.push(e.seq));
    const appended = await Promise.all([
      events.append(run.id, { type: 'text.delta', message_id: 'msg_x', delta: 'one ' }),
      events.append(run.id, { type: 'text.delta', message_id: 'msg_x', delta: 'two ' }),
      events.append(run.id, { type: 'text.delta', message_id: 'msg_x', delta: 'three' }),
    ]);
    off();
    expect(appended.map((e) => e.seq)).toEqual([1, 2, 3]);
    expect(seen).toEqual([1, 2, 3]);
    const after = await events.since(run.id, 1);
    expect(after.map((e) => (e as { delta: string }).delta)).toEqual(['two ', 'three']);
    await events.append(run.id, { type: 'text.delta', message_id: 'msg_x', delta: '!' });
    expect(seen).toEqual([1, 2, 3]);
  });
});
