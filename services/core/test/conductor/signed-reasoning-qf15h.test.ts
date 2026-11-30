/**
 * QF15h item 8: masking a secret in reasoning must not break Anthropic's signed thinking blocks.
 * Through the whole conductor with the fake provider: round 1's reasoning holds a token and the signature
 * `sig-before`. The shown and stored copy is masked; the next round of the same turn replays the original;
 * a later turn never sends the masked text under the old signature.
 */
import type { Message, ModelConfig } from '@nvx/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import { toSdkMessages } from '../../src/gateway/convert';
import { replayFor } from '../../src/gateway/replay';
import type { ModelRequest } from '../../src/gateway/types';
import { type Harness, harness } from '../support/harness';

let h: Harness;
afterEach(async () => h?.close());

const chatCalls = () => h.provider.calls.filter((c) => c.req.tools?.length).map((c) => c.req);
const claude = { provider: 'anthropic', via: 'direct', provider_model: 'claude-sonnet-5-5' } as ModelConfig;

describe('masked reasoning and the signature', () => {
  it('shows and stores the masked copy, replays the original in the turn, omits it in later turns', async () => {
    h = await harness();
    const t = await h.newThread();
    const sent = await h.send(t, '/thinkleak fs_list {"path":"/workspace"}', { parent_id: null });
    await h.settle(sent.run_id);
    const calls = chatCalls();
    expect(calls).toHaveLength(2);

    // Within the turn: round 2 carries round 1's reasoning as written, with its own signature.
    const partial = calls[1]?.messages.at(-1);
    expect(partial?.parts?.[0]).toEqual({
      type: 'reasoning',
      text: 'I should call the tool. token: abc123def456ghi ',
      provider_meta: { anthropic: { signature: 'sig-before' } },
    });

    // What is stored (and shown) is masked, and no longer carries a signature for text it does not match.
    const m = (await h.repo.getMessage(sent.assistant_message_id)) as Message;
    const first = m.parts.find((p) => p.type === 'reasoning') as { text: string; provider_meta?: unknown };
    expect(first.text).not.toContain('abc123def456ghi');
    expect(JSON.stringify(m.parts)).not.toContain('sig-before');
    const stored =
      (await h.repo.sentForms([sent.assistant_message_id])).get(sent.assistant_message_id)?.sent ?? '';
    expect(stored).not.toContain('abc123def456ghi');
    expect(stored).not.toContain('sig-before');

    // A later turn: Anthropic is sent no block with the masked text and the old signature.
    const next = await h.send(t, 'and now?', { parent_id: sent.assistant_message_id });
    await h.settle(next.run_id);
    const req = chatCalls().at(-1) as ModelRequest;
    const forClaude = JSON.stringify(
      toSdkMessages(req.messages, { tools: true, reasoning: replayFor(claude, { tools: true }) }),
    );
    expect(forClaude).not.toContain('sig-before');
    expect(forClaude).not.toContain('abc123def456ghi');
    // The second block of the first answer was not masked and still goes back signed.
    expect(forClaude).toContain('sig-after');
  });
});
