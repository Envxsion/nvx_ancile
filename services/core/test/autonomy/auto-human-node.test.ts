/**
 * ------------------------------------------------------------------
 *  Title    |  AZ1: a flow's Human node in Auto
 *  Ref      |  plan row AZ1 · conductor/autoHuman.ts
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  In Auto a Human node never waits for a click: it takes
 *           |  the safe answer, the flow goes on, and the decision log
 *           |  says so. In every other tier the node still asks.
 *  How      |  The real helper over the in-memory decision log.
 * ------------------------------------------------------------------
 */

import { describe, expect, it } from 'vitest';
import { AUTO_HUMAN_ANSWER, settleHumanNode } from '../../src/conductor/autoHuman';
import { MemoryPermissionStore } from '../../src/permissions/store';

const at = {
  threadId: 'thr_1',
  notebookId: 'nbk_1',
  runId: 'run_1',
  traceId: 't',
  principal: 'agent:default',
};

describe('a flow’s Human node', () => {
  it('in Auto is answered with the safe choice, at once, and the log says Auto answered', async () => {
    const permissions = new MemoryPermissionStore();
    const out = await settleHumanNode({ inAutoTier: async () => true, permissions, userId: 'u' }, at);
    expect(out).toEqual({ status: 'done', value: AUTO_HUMAN_ANSWER });
    expect(AUTO_HUMAN_ANSWER).toMatch(/nobody was asked/);
    expect(AUTO_HUMAN_ANSWER).toMatch(/cannot be undone/);
    expect(permissions.decisions[0]).toMatchObject({
      action: 'flow.ask',
      az: 'declined',
      run_id: 'run_1',
      outcome: 'denied',
    });
    // Where the question stood is named, never its words (they can hold the person's own text).
    expect(permissions.decisions[0]?.resource).toBe('flow:human-node');
  });

  it('in Auto the step’s own stated default is the answer, and the log says so', async () => {
    const permissions = new MemoryPermissionStore();
    const out = await settleHumanNode(
      { inAutoTier: async () => true, permissions, userId: 'u' },
      { ...at, autoDefault: 'Yes, keep the draft as it is.' },
    );
    expect(out).toEqual({ status: 'done', value: 'Yes, keep the draft as it is.' });
    expect(permissions.decisions[0]?.note).toContain('Yes, keep the draft as it is.');
    expect(permissions.decisions[0]?.note).toMatch(/step's own default/);
    // A blank default is no default.
    const blank = await settleHumanNode(
      { inAutoTier: async () => true, permissions, userId: 'u' },
      { ...at, autoDefault: '   ' },
    );
    expect(blank?.value).toBe(AUTO_HUMAN_ANSWER);
  });
  it('in any other tier it asks, as before: nothing is answered and nothing is logged', async () => {
    const permissions = new MemoryPermissionStore();
    expect(await settleHumanNode({ inAutoTier: async () => false, permissions, userId: 'u' }, at)).toBeNull();
    expect(permissions.decisions).toHaveLength(0);
  });

  it('with no tier known, or a tier that cannot be read, it asks rather than guessing', async () => {
    const permissions = new MemoryPermissionStore();
    expect(await settleHumanNode({ permissions, userId: 'u' }, at)).toBeNull();
    const broken = async () => {
      throw new Error('down');
    };
    expect(await settleHumanNode({ inAutoTier: broken, permissions, userId: 'u' }, at)).toBeNull();
  });

  it('a log that cannot be written never stops the answer', async () => {
    const permissions = {
      recordDecision: async () => {
        throw new Error('disk full');
      },
    };
    const out = await settleHumanNode({ inAutoTier: async () => true, permissions, userId: 'u' }, at);
    expect(out?.status).toBe('done');
  });
});
