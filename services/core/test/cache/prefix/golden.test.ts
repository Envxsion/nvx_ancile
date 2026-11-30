/**
 * ------------------------------------------------------------------
 *  Title    |  CA6a: golden bytes for the request a model is sent
 *  Ref      |  ROADMAP.md CA6 · docs/prompt-caching.md (The prefix guard)
 *  ID       |  core/test
 * ------------------------------------------------------------------
 *  Purpose  |  Pin the wire output. A fixed thread is run through the
 *           |  real conductor and Gateway, the request the model
 *           |  client receives is rendered (wire.ts) and compared
 *           |  byte for byte with a stored file: the everyday chat, a
 *           |  deep turn, a tool turn and a turn with a persona, and
 *           |  the tools block on its own. A change to anything the
 *           |  model reads, or to its order, fails here first, with
 *           |  the file to read. Accept a change on purpose with
 *           |  ANCILE_GOLDEN=update.
 *  How      |  The in-memory harness, a fixed clock, the fake model,
 *           |  a recorded retriever. Each golden is the second turn:
 *           |  the first has no history, the second is where the
 *           |  stored sent forms have to match.
 *  Note     |  The harness has no prompt templates (a missing
 *           |  directory), so the goldens pin how the conductor
 *           |  assembles a request, not the wording of
 *           |  prompts/system/base.md.
 * ------------------------------------------------------------------
 */

import type { SearchResponse } from '@nvx/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PrefixGuard } from '../../../src/cache/prefix/guard';
import type { Retriever } from '../../../src/conductor/retrieval';
import { gatewayContextHook } from '../../../src/engines/gateway';
import type { ModelRequest } from '../../../src/gateway/types';
import type { ToolSpec } from '../../../src/tools/registry';
import { type Harness, harness } from '../../support/harness';
import { expectGolden, renderTools, renderWire } from './wire';

vi.setConfig({ testTimeout: 20_000 });

let h: Harness;
afterEach(async () => h?.close());

/** 22 Nov 2026, 4:00 pm in Melbourne: the date the context block carries. */
const NOW = Date.UTC(2026, 10, 22, 5, 0, 0);

const chatCalls = () => h.provider.calls.filter((c) => c.req.tools?.length);
const MODEL = { capabilities: ['tools' as const] };

async function reply(
  t: string,
  text: string,
  parent: string | null = null,
  extra: Record<string, unknown> = {},
) {
  const sent = await h.send(t, text, { parent_id: parent, ...extra });
  await h.settle(sent.run_id);
  return sent;
}

const passage = (n: number) => ({
  kind: 'chunk' as const,
  chunk_id: `chk_${n}`,
  source_id: 'src_1',
  source_title: 'Pump manual',
  text: `Passage ${n}. The P-300 pump moves forty-two litres a minute at 1,450 rpm.`,
  heading_path: ['Specs'],
  page: n,
  char_start: n * 100,
  char_end: n * 100 + 70,
  score: 0.9 - n / 20,
  rerank_score: null,
  ranks: { vector: n, text: n },
});
const retriever: Retriever = {
  search: async (): Promise<SearchResponse> => ({
    hits: [1, 2, 3, 4, 5, 6].map(passage),
    mode: 'hybrid',
    embedder: 'local/test',
    ms: 1,
  }),
};

/** A tool whose result never changes, so a tool turn is the same bytes every run. */
const probe: ToolSpec = {
  name: 'pump_lookup',
  description: 'Look up a pump by its tag.',
  inputSchema: {
    type: 'object',
    properties: { tag: { type: 'string' } },
    required: ['tag'],
    additionalProperties: false,
  },
  action: 'pump.read',
  tier: 'auto',
  destructive: false,
  source: { kind: 'builtin' },
  resource: () => 'pump:lookup',
  execute: async (args) => ({ tag: (args as { tag: string }).tag, flow_lpm: 42, speed_rpm: 1450 }),
};

describe('golden bytes: what the model is sent', () => {
  it('the everyday chat, on its second turn', async () => {
    h = await harness();
    h.clock.now = NOW;
    const t = await h.newThread();
    const a = await reply(t, '/say The pump moves forty-two litres a minute.');
    await reply(t, 'And how fast does it turn?', a.assistant_message_id);
    const second = chatCalls().at(-1)?.req as ModelRequest;
    expectGolden('everyday-chat.txt', renderWire(second, MODEL));
    // The tools on their own: every golden names them by hash, this one holds their text.
    expectGolden('tools.txt', renderTools(second));
  });

  it('a deep turn, with notes-free passages from the compiler, on its second turn', async () => {
    h = await harness({
      retriever,
      contextCompiler: true,
      taskClasses: { 'chat.default': ['offline/test'], 'chat.deep': ['offline/test'] },
    });
    h.clock.now = NOW;
    const t = await h.newThread({ notebook_id: 'nbk_pumps' });
    const a = await reply(t, '/say It moves forty-two litres a minute [1].');
    await reply(t, 'Think it through: how fast does it turn?', a.assistant_message_id, {
      task_class: 'chat.deep',
    });
    expectGolden('deep-turn.txt', renderWire(chatCalls().at(-1)?.req as ModelRequest, MODEL));
  });

  it('a tool turn: the round that carries the call and its result, and the turn after it', async () => {
    h = await harness({ extraTools: [probe] });
    h.clock.now = NOW;
    const t = await h.newThread();
    const a = await reply(t, '/tool pump_lookup {"tag":"P-300"}');
    const calls = chatCalls();
    expect(calls).toHaveLength(2);
    expectGolden('tool-turn-round-2.txt', renderWire(calls[1]?.req as ModelRequest, MODEL));
    await reply(t, 'And the next one?', a.assistant_message_id);
    expectGolden('tool-turn-next.txt', renderWire(chatCalls().at(-1)?.req as ModelRequest, MODEL));
  });

  it('a turn with a persona, chosen before the first turn and again after it', async () => {
    const breaks: unknown[] = [];
    let hook: ReturnType<typeof gatewayContextHook> | undefined;
    h = await harness({
      prefixGuard: new PrefixGuard({ onBreak: (b) => breaks.push(b) }),
      engineContext: (q) => (hook as NonNullable<typeof hook>)(q),
    });
    hook = gatewayContextHook({ threads: h.repo, store: { notebookInstructions: async () => null } });
    h.clock.now = NOW;
    const t = await h.newThread();
    await h.repo.patchThread(t, {
      settings: {
        ancile: { instructions: 'Answer in short sentences.', persona: 'You are a strict code reviewer.' },
      },
    });
    const a = await reply(t, '/say Reviewed.');
    expectGolden('persona-turn-first.txt', renderWire(chatCalls().at(-1)?.req as ModelRequest, MODEL));
    // Changed mid-thread: told at the end, once; the start is the bytes it was.
    await h.repo.patchThread(t, {
      settings: {
        ancile: { instructions: 'Answer in short sentences.', persona: 'You are a friendly tutor.' },
      },
    });
    await reply(t, 'Now explain it.', a.assistant_message_id);
    expectGolden('persona-turn-changed.txt', renderWire(chatCalls().at(-1)?.req as ModelRequest, MODEL));
    expect(breaks).toEqual([]);
  });
});
