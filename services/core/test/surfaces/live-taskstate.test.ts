/**
 * ------------------------------------------------------------------
 *  Title    |  DI3e: the task state follows the plan
 *  Ref      |  roadmap DI1, GU1 · HO2a (task state) · services/core/src/wiring/di3e.ts
 *  ID       |  core/test
 * ------------------------------------------------------------------
 *  Purpose  |  The plan lines and the next step the run keeps for a
 *           |  compaction or a handover are written by the real
 *           |  recorder over the real log and fold (memory backend),
 *           |  not a stand-in: they say the plan once it is written,
 *           |  follow the step in progress, drop a step the person
 *           |  skipped (as their edit) and still follow the run after
 *           |  it.
 * ------------------------------------------------------------------
 */

import { describe, expect, it } from 'vitest';
import { PlanService } from '../../src/surfaces/live/plan';
import { MemoryProgressStore } from '../../src/surfaces/live/progress';
import { MemorySurfaceStore } from '../../src/surfaces/store';
import { MemoryTaskBackend, TaskStateLog } from '../../src/taskstate/store';
import { taskPlanRecorder } from '../../src/wiring/di3e';

const RUN = 'run_1';
const SPEC = {
  goal: 'Move the date helpers',
  steps: [
    { id: 's1', title: 'Find every use' },
    { id: 's2', title: 'Write the new module' },
    { id: 's3', title: 'Update the imports' },
  ],
};

async function setup() {
  const surfaces = new MemorySurfaceStore();
  const log = new TaskStateLog(new MemoryTaskBackend());
  const ctx = {
    runId: RUN,
    threadId: 'thr_1',
    notebookId: null,
    private: false,
    baseRunId: null,
    title: 'Dates',
  };
  const svc = new PlanService({
    surfaces,
    progress: new MemoryProgressStore(),
    workspaceId: 'ws_1',
    runState: async () => 'live',
    signatures: async () => ({}),
    recorder: taskPlanRecorder(log, async () => ctx),
    cancel: async () => undefined,
  });
  const row = await surfaces.create({
    workspaceId: 'ws_1',
    threadId: 'thr_1',
    notebookId: null,
    runId: RUN,
    callId: 'c1',
    kind: 'plan',
    spec: SPEC,
    source: 'model',
    private: false,
    tainted: false,
    wait: false,
    deadline: null,
  });
  await svc.created(row);
  const move = (step: string, status: 'doing' | 'done') =>
    svc.move({ kind: 'plan', spec: { step, status } }, { runId: RUN, scope: { threadId: 'thr_1' } });
  const state = async () => (await log.get(RUN))?.state;
  return { svc, row, move, state };
}

describe('the task state follows the plan', () => {
  it('holds the plan lines and the first step as the next step once the plan is written', async () => {
    const { state } = await setup();
    expect(await state()).toMatchObject({
      plan: ['Find every use', 'Write the new module', 'Update the imports'],
      plan_source: 'model',
      next: 'Find every use',
      next_source: 'model',
    });
  });

  it('moves the next step with the step in progress', async () => {
    const { move, state } = await setup();
    await move('s2', 'doing');
    expect((await state())?.next).toBe('Write the new module');
    await move('s3', 'doing');
    expect((await state())?.next).toBe('Update the imports');
  });

  it('writes a skip as the person’s edit of the plan, and the next step still follows the run', async () => {
    const { svc, row, move, state } = await setup();
    await move('s1', 'doing');
    await svc.skip(row.id, 's2');
    expect(await state()).toMatchObject({
      plan: ['Find every use', 'Update the imports'],
      plan_source: 'person',
    });
    // The skipped step is never the next one, and the model’s later moves are still heard.
    await move('s3', 'doing');
    expect((await state())?.next).toBe('Update the imports');
    expect((await state())?.next_source).toBe('model');
  });
});
