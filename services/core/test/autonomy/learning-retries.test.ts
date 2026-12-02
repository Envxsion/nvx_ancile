/**
 * ------------------------------------------------------------------
 *  Title    |  R1: learning and retries read the tier; the call key
 *  Ref      |  spec R1 · GR3 · GR14
 * ------------------------------------------------------------------
 *  Purpose  |  GR3: Manual proposes everything, Balanced keeps the
 *           |  capture mode's rule, Auto applies on its own and takes
 *           |  a fact from outside content only once the injection
 *           |  check clears it. GR14: a cut-off run in Manual waits,
 *           |  in Balanced waits on any line, in Auto goes back by
 *           |  itself only when what may have run is safe to repeat.
 *           |  The call key: a retried step with the same key never
 *           |  runs twice, whatever number it is given.
 * ------------------------------------------------------------------
 */

import type { ResumeLine } from '@nvx/contracts';
import { describe, expect, it } from 'vitest';
import { applyPolicy, type CaptureCandidate, type ReconcileDecision } from '../../src/memory/capture';
import { heldForTier, safeToRepeat } from '../../src/permissions/retries';
import { callKey, Occurrences } from '../../src/runs/callKey';
import { StepUncertain } from '../../src/runs/engine';
import { MemoryRunEventLog } from '../../src/runs/events';
import { MemoryRunStore } from '../../src/runs/store';
import { RunWorker } from '../../src/runs/worker';

const cand = (over: Partial<CaptureCandidate> = {}): CaptureCandidate => ({
  kind: 'preference',
  targetPath: 'USER.md',
  section: 'Preferences',
  text: 'Prefers British spelling',
  confidence: 0.6,
  evidence: [{ threadId: 'thr_1' }],
  provenance: 'user_message',
  ...over,
});
const add: ReconcileDecision = { op: 'add', text: 'Prefers British spelling', rationale: 'new' };

describe('GR3: learning by tier', () => {
  it('Manual proposes everything, the person’s own "remember that" excepted', () => {
    expect(applyPolicy(cand({ confidence: 0.99 }), add, 0.5, 'auto_confident', 'manual')).toBe('propose');
    expect(applyPolicy(cand({ explicit: true }), add, 0.5, 'auto_confident', 'manual')).toBe('auto_apply');
  });

  it('Balanced keeps the rule it had: the threshold and the capture mode decide', () => {
    expect(applyPolicy(cand({ confidence: 0.4 }), add, 0.5, 'auto_confident', 'balanced')).toBe('propose');
    expect(applyPolicy(cand({ confidence: 0.6 }), add, 0.5, 'auto_confident', 'balanced')).toBe('auto_apply');
    expect(applyPolicy(cand({ confidence: 0.9 }), add, 0.5, 'propose_all', 'balanced')).toBe('propose');
  });

  it('Auto applies on its own; outside content only once the injection check clears it, and only to a thread or task (GH1g B20)', () => {
    expect(applyPolicy(cand({ confidence: 0.4 }), add, 0.5, 'propose_all', 'auto')).toBe('auto_apply');
    expect(applyPolicy(cand({ passive: true }), add, 0.5, 'auto_confident', 'auto')).toBe('auto_apply');
    const outside = cand({ provenance: 'source_content', targetPath: 'THREADS/thr_1.md' });
    expect(applyPolicy(outside, add, 0.5, 'auto_confident', 'auto', false)).toBe('propose');
    expect(applyPolicy(outside, add, 0.5, 'auto_confident', 'auto', true)).toBe('auto_apply');
    // For "you" (USER.md) it is only ever proposed.
    expect(applyPolicy({ ...outside, targetPath: 'USER.md' }, add, 0.5, 'auto_confident', 'auto', true)).toBe(
      'propose',
    );
    expect(
      applyPolicy(cand({ provenance: 'tool_output' }), add, 0.5, 'auto_confident', 'balanced', true),
    ).toBe('propose');
  });

  it('learning switched off stays off in every tier, and nothing to do is nothing', () => {
    for (const tier of ['manual', 'balanced', 'auto'] as const) {
      expect(applyPolicy(cand(), add, 0.5, 'off', tier, true)).toBe('skip');
      expect(applyPolicy(cand(), { ...add, op: 'noop' }, 0.5, 'auto_confident', tier)).toBe('skip');
    }
  });
});

const line = (code: ResumeLine['code'], severity: ResumeLine['severity'] = 'asks'): ResumeLine => ({
  code,
  severity,
  text: code,
  todo: 'check',
  subject: null,
});

describe('GR14: retries by tier', () => {
  it('Manual: a cut-off run always waits for the person', () => {
    expect(heldForTier('manual', { lines: [], may_have_run: [] })).toBe(1);
  });

  it('Balanced: any line holds it, as before', () => {
    expect(heldForTier('balanced', { lines: [], may_have_run: [] })).toBe(0);
    expect(
      heldForTier('balanced', {
        lines: [line('may_have_run')],
        may_have_run: [{ step: 1, tool: 'fs_write' }],
      }),
    ).toBe(1);
  });

  it('Auto: retries by itself when what may have run is safe to repeat', () => {
    expect(
      heldForTier('auto', { lines: [line('may_have_run')], may_have_run: [{ step: 1, tool: 'fs_write' }] }),
    ).toBe(0);
  });

  it('Auto: spending, sending outside or deleting still waits, and so does any change in the world', () => {
    for (const tool of ['email_send', 'compute_create_node', 'fs_delete', 'git_push', 'Bash', null])
      expect(
        heldForTier('auto', { lines: [line('may_have_run')], may_have_run: [{ step: 1, tool }] }),
        String(tool),
      ).toBe(1);
    expect(
      heldForTier('auto', {
        lines: [line('may_have_run'), line('file_changed')],
        may_have_run: [{ step: 1, tool: 'Write' }],
      }),
    ).toBe(1);
    expect(heldForTier('auto', { lines: [line('thread_busy', 'blocks')], may_have_run: [] })).toBe(1);
    expect(safeToRepeat('send_message')).toBe(false);
    expect(safeToRepeat('Edit')).toBe(true);
  });

  it('AZ1, Auto: a step that would ask or be refused again does not hold the run; the other tiers still hold it', () => {
    // The gate settles that step again on its real arguments (a decline, or a decision), so nobody has to say so.
    for (const code of ['step_asks', 'step_denied'] as const)
      expect(heldForTier('auto', { lines: [line(code)], may_have_run: [] }), code).toBe(0);
    expect(heldForTier('balanced', { lines: [line('step_asks')], may_have_run: [] })).toBe(1);
    expect(heldForTier('manual', { lines: [line('step_denied')], may_have_run: [] })).toBe(1);
    // A step that may have run and cannot be repeated still keeps the run stopped: it is not run twice.
    expect(
      heldForTier('auto', { lines: [line('may_have_run')], may_have_run: [{ step: 1, tool: 'email_send' }] }),
    ).toBe(1);
  });
});

describe('the call key', () => {
  it('is the run, the tool, the canonical arguments and the occurrence', () => {
    const a = callKey({ runId: 'r', tool: 'Bash', args: { b: 1, a: 2 }, occurrence: 0 });
    expect(callKey({ runId: 'r', tool: 'Bash', args: { a: 2, b: 1 }, occurrence: 0 })).toBe(a);
    expect(callKey({ runId: 'r', tool: 'Bash', args: { a: 2, b: 1 }, occurrence: 1 })).not.toBe(a);
    expect(callKey({ runId: 'r2', tool: 'Bash', args: { a: 2, b: 1 }, occurrence: 0 })).not.toBe(a);
    expect(a).not.toContain('"a"');
    const o = new Occurrences();
    expect([o.next('Bash', { x: 1 }), o.next('Bash', { x: 1 }), o.next('Bash', { x: 2 })]).toEqual([0, 1, 0]);
  });

  it('a retried step with the same key never runs twice, even under another step number', async () => {
    const store = new MemoryRunStore();
    const effects: string[] = [];
    const got: unknown[] = [];
    let thrown: unknown = null;
    const sent = callKey({ runId: 'run_k', tool: 'email_send', args: { to: 'x' }, occurrence: 0 });
    const started = callKey({ runId: 'run_k', tool: 'email_send', args: { to: 'y' }, occurrence: 0 });
    const seen = callKey({ runId: 'run_k', tool: 'fs_write', args: { p: 1 }, occurrence: 0 });
    const worker = new RunWorker({
      store,
      events: new MemoryRunEventLog(),
      pollMs: 10,
      sweepMs: 60_000,
      leaseMs: 1_000,
      handlers: {
        agent: {
          async execute(ctx) {
            // The retry numbered the calls 7, 8 and 9; the first attempt recorded them as steps 3, 4 and 2.
            got.push(
              await ctx.once(7, 'tool_call', { to: 'x' }, async () => effects.push('x'), { callKey: sent }),
            );
            try {
              await ctx.once(8, 'tool_call', { to: 'y' }, async () => effects.push('y'), {
                callKey: started,
              });
            } catch (err) {
              thrown = err;
            }
            // Step 2 was before the checkpoint this attempt starts from: the model saw it, so this is a new call.
            await ctx.once(9, 'tool_call', { p: 1 }, async () => effects.push('again'), { callKey: seen });
            return { kind: 'done' };
          },
        },
      },
    });
    const run = await store.create({
      id: 'run_k',
      kind: 'agent',
      traceId: 't'.repeat(32),
      threadId: null,
      messageId: null,
      checkpoint: {},
    });
    await store.save({ ...run, stepCursor: 2 }, { status: 'queued' });
    const step = (seq: number, status: 'succeeded' | 'in_progress', input: unknown, key: string) =>
      store.putStep({
        runId: 'run_k',
        seq,
        kind: 'tool_call',
        idempotencyKey: `run_k:${seq}`,
        status,
        input,
        output: status === 'succeeded' ? 1 : null,
        callKey: key,
      });
    await step(2, 'succeeded', { p: 1 }, seen);
    await step(3, 'succeeded', { to: 'x' }, sent);
    await step(4, 'in_progress', { to: 'y' }, started);
    await worker.start();
    const end = Date.now() + 2_000;
    while ((await store.get('run_k'))?.status !== 'succeeded') {
      if (Date.now() > end) throw new Error('timed out');
      await new Promise((r) => setTimeout(r, 5));
    }
    worker.stop();
    // Finished: handed back what it gave. May have run: not run again. Seen by the model: a new call, run.
    expect(got).toEqual([1]);
    expect(thrown).toBeInstanceOf(StepUncertain);
    expect(effects).toEqual(['again']);
  });

  it('a first call with a fresh key runs once, and keeps its key', async () => {
    const store = new MemoryRunStore();
    const effects: string[] = [];
    const key = callKey({ runId: 'run_f', tool: 'fs_write', args: { p: 1 }, occurrence: 0 });
    const worker = new RunWorker({
      store,
      events: new MemoryRunEventLog(),
      pollMs: 10,
      sweepMs: 60_000,
      leaseMs: 1_000,
      handlers: {
        agent: {
          async execute(ctx) {
            await ctx.once(1, 'tool_call', { p: 1 }, async () => effects.push('wrote'), { callKey: key });
            return { kind: 'done' };
          },
        },
      },
    });
    await store.create({
      id: 'run_f',
      kind: 'agent',
      traceId: 't'.repeat(32),
      threadId: null,
      messageId: null,
      checkpoint: {},
    });
    await worker.start();
    const end = Date.now() + 2_000;
    while ((await store.get('run_f'))?.status !== 'succeeded') {
      if (Date.now() > end) throw new Error('timed out');
      await new Promise((r) => setTimeout(r, 5));
    }
    worker.stop();
    expect(effects).toEqual(['wrote']);
    expect((await store.stepByCallKey('run_f', key))?.status).toBe('succeeded');
  });
});
