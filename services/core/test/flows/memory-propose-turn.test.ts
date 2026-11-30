/**
 * ------------------------------------------------------------------
 *  Title    |  PX4: memory_propose never leaves a turn waiting
 *  Ref      |  FW3 flow tools
 *  ID       |  core/test
 * ------------------------------------------------------------------
 *  Purpose  |  "Remember that I use pnpm, not npm": the model called
 *           |  memory_propose, which asked for an approval of its own,
 *           |  so the turn sat in `streaming` on a question about a
 *           |  suggestion the person would decide on again in Memory.
 *           |  The tool only proposes (the person decides in Memory),
 *           |  so it runs, the turn ends, and the proposal waits in
 *           |  Memory; its description sends "remember" to the memory
 *           |  surface; and the tools note says so too.
 *  How      |  A real turn through the conductor, the gate and the
 *           |  registry, with the tool as the flows build it.
 * ------------------------------------------------------------------
 */

import type { Message, Part } from '@nvx/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TOOLS_NOTE } from '../../src/conductor/prompt';
import { type FlowToolDeps, flowTools } from '../../src/flows/tools';
import type { CaptureCandidate } from '../../src/memory/capture';
import { type Harness, harness } from '../support/harness';

vi.setConfig({ testTimeout: 20_000 });

let h: Harness;
afterEach(async () => h?.close());

const deps = (proposed: CaptureCandidate[]): FlowToolDeps => ({
  hop: async () => new Response('{}'),
  readText: async (res) => ({ text: await res.text(), truncated: false }),
  notify: async () => undefined,
  mayLeave: async () => true,
  propose: async (c) => {
    proposed.push(c);
    return { status: 'pending' };
  },
  notebookSlug: async () => null,
  searchMemory: async () => [],
  passages: async () => '',
  sql: { has: async () => false, run: async () => ({ columns: [], rows: [] }) },
});

const resultsOf = async (messageId: string) =>
  ((await h.repo.getMessage(messageId)) as Message).parts.filter(
    (p): p is Extract<Part, { type: 'tool_result' }> => p.type === 'tool_result',
  );

describe('a person asks the model to remember something and it calls memory_propose', () => {
  it('runs without an approval: the proposal waits in Memory and the turn ends', async () => {
    const proposed: CaptureCandidate[] = [];
    const tool = flowTools(deps(proposed)).find((t) => t.name === 'memory_propose');
    if (!tool) throw new Error('memory_propose missing');
    h = await harness({ extraTools: [tool] });
    const t = await h.newThread();
    const sent = await h.send(
      t,
      `/seq memory_propose ${JSON.stringify({ text: 'Uses pnpm, not npm', scope: 'user' })}`,
    );
    // Before the fix this never settled: the run waited on an approval nobody had been shown.
    await h.settle(sent.run_id);
    expect(await h.perms.pendingApprovals()).toHaveLength(0);
    const [r] = await resultsOf(sent.assistant_message_id);
    expect(r?.result).toMatchObject({ proposed: true, status: 'pending' });
    expect(proposed.map((p) => [p.targetPath, p.provenance])).toEqual([['USER.md', 'tool_output']]);
    expect(((await h.repo.getMessage(sent.assistant_message_id)) as Message).status).toBe('complete');
  });

  it('is described as for what nobody asked to remember, and the tools note names the memory surface', () => {
    const tool = flowTools(deps([])).find((t) => t.name === 'memory_propose');
    expect(tool?.description).toMatch(/nobody asked you to remember/);
    expect(tool?.description).toMatch(/surface_emit with kind memory/);
    expect(TOOLS_NOTE).toMatch(/asks you to remember something, use surface_emit with kind memory/);
    expect(TOOLS_NOTE).toMatch(/not memory_propose/);
  });
});
