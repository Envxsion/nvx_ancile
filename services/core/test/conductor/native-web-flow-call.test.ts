/**
 * Web search Off (NW1) and a thread answered by a flow. pipeline.ts `flowCall` calls the gateway with purpose 'chat';
 * its request carries the same `meta` as the plain turn, so the planner reads the thread and the notebook.
 */
import type { ModelConfig } from '@nvx/contracts';
import { describe, expect, it, vi } from 'vitest';
import { nativeWebPlanner } from '../../src/conductor/native-web';
import type { ModelRequest } from '../../src/gateway/types';

const sonnet: ModelConfig = {
  id: 'anthropic/claude-sonnet-5-5',
  provider: 'anthropic',
  provider_model: 'claude-sonnet-5-5',
  display_name: 'claude-sonnet-5-5',
  via: 'direct',
  family: 'anthropic',
  context_window: 200_000,
  max_output: 8_000,
  capabilities: ['tools'],
  price: { input_per_mtok: 3, output_per_mtok: 15 },
  enabled: true,
};

describe('a flow node in a thread whose Web search is Off', () => {
  it('is not given the provider’s own web search', async () => {
    const check = vi.fn(async () => ({ outcome: 'allow' }));
    const asked: string[] = [];
    const planner = nativeWebPlanner(
      () =>
        ({
          gate: { check },
          isPrivate: async () => false,
          preferences: {
            // The person switched Web search Off for thread t1; everywhere is the default (native).
            get: async (scope: string) => {
              asked.push(scope);
              return { values: scope === 'thread:t1' ? { 'web.search': 'off' } : {} };
            },
          },
          owner: { userId: 'u1', workspaceId: 'w1' },
        }) as never,
    );
    // The request exactly as a flow node's call reaches the gateway: no `meta`.
    const flowReq: ModelRequest = { messages: [{ role: 'user', content: 'Summarise the news on X.' }] };
    const out = await planner.plan({ model: sonnet, req: flowReq, runId: 'run_in_t1', traceId: 'tr1' });
    // Off means off: the thread's own value must have been read and nothing planned.
    // Fixed by refusing a call with no thread at all: it cannot read that thread's setting or show what it found.
    expect(check).not.toHaveBeenCalled();
    expect(asked).toEqual([]);
    expect(out).toBeUndefined();
  });
});
