/**
 * RF1b: planned compaction through prepareTurnContext, with a fake gateway. It happens at the model's own line
 * (not at 95%), the new summary builds on the earlier one, a second turn right after does not compact again, a
 * private notebook asks only for local models, and a switch off leaves only the critical line.
 */
import type { ModelConfig } from '@nvx/contracts';
import { describe, expect, it } from 'vitest';
import { MemoryBranchStore } from '../../src/threads/branches';
import { prepareTurnContext } from '../../src/threads/compact';
import type { MessageRecord } from '../../src/threads/repo';

const msg = (i: number): MessageRecord => ({
  id: `m${i}`,
  thread_id: 't',
  parent_id: i === 1 ? null : `m${i - 1}`,
  role: i % 2 ? 'user' : 'assistant',
  parts: [{ type: 'text', text: `line ${i}. `.repeat(1000) }],
  model_id: null,
  requested_model_id: null,
  status: 'complete',
  edit_of_id: null,
  provenance: {},
  usage: null,
  run_id: null,
  trace_id: 'x',
  created_at: '2026-10-07T00:00:00Z',
});
const thread = (n: number) => Array.from({ length: n }, (_, i) => msg(i + 1));

const flash = {
  id: 'fake/flash',
  provider: 'fake',
  provider_model: 'x',
  display_name: 'Flash',
  via: 'direct',
  family: 'fake',
  context_window: 1_000_000,
  max_output: 8_000,
  capabilities: ['tools'],
  price: { input_per_mtok: 0.14, output_per_mtok: 0.28, cached_per_mtok: 0.0028 },
  enabled: true,
} as ModelConfig;

function rig() {
  const prompts: string[] = [];
  const chainOpts: unknown[] = [];
  const deps = {
    registry: {
      chain: (_c: string, _e: unknown, o: unknown) => {
        chainOpts.push(o);
        return [flash];
      },
    },
    gateway: {
      async *stream(_chain: unknown, req: { messages: { content: string }[] }) {
        prompts.push(req.messages[0]?.content ?? '');
        yield { type: 'model', modelId: 'fake/flash' };
        yield { type: 'chunk', chunk: { type: 'text', delta: 'A short summary of the work so far.' } };
        yield {
          type: 'chunk',
          chunk: { type: 'finish', usage: { inputTokens: 10, outputTokens: 5 } },
        };
      },
    },
    promptsDir: '.',
    branches: new MemoryBranchStore(),
  };
  return {
    deps: deps as unknown as Parameters<typeof prepareTurnContext>[0],
    prompts,
    chainOpts,
    branches: deps.branches,
  };
}

const turn = (messages: MessageRecord[], o: Record<string, unknown> = {}) => ({
  threadId: 't',
  messages,
  userMessageId: `m${messages.length}`,
  model: flash,
  system: 800,
  memory: 0,
  tools: 2_000,
  retrieval: 0,
  planned: { on: true },
  ...o,
});

describe('planned compaction in a turn', () => {
  it('compacts at the model line, far below 95% of the window, and marks it planned', async () => {
    const r = rig();
    const sub = await prepareTurnContext(r.deps, turn(thread(140)));
    expect(sub.provenance?.planned).toBe(true);
    expect(sub.provenance?.auto).toBeUndefined();
    expect(sub.provenance?.tokens_before).toBeLessThan(950_000);
    expect(r.prompts).toHaveLength(1);
  });

  it('does nothing under the line, or with the switch off', async () => {
    const r = rig();
    expect((await prepareTurnContext(r.deps, turn(thread(21)))).provenance).toBeNull();
    const off = rig();
    expect(
      (await prepareTurnContext(off.deps, turn(thread(140), { planned: { on: false } }))).provenance,
    ).toBeNull();
    expect(off.prompts).toHaveLength(0);
  });

  it('the next summary is appended to the earlier one, and a turn right after does not compact again', async () => {
    const r = rig();
    await prepareTurnContext(r.deps, turn(thread(140)));
    // Right after: two more turns only, hysteresis holds.
    await prepareTurnContext(r.deps, turn(thread(142)));
    expect(r.prompts).toHaveLength(1);
    // Much later: it builds on the earlier summary.
    await prepareTurnContext(r.deps, turn(thread(300)));
    expect(r.prompts).toHaveLength(2);
    expect(r.prompts[1]).toContain('Earlier summary:');
    expect((await r.branches.summaries('t', 'compaction')).filter((s) => s.level === 'page')).toHaveLength(2);
  });

  it('asks only for local models in a private notebook', async () => {
    const r = rig();
    await prepareTurnContext(r.deps, turn(thread(140), { local: true }));
    expect(r.chainOpts).toEqual([{ local: true }]);
  });
});
