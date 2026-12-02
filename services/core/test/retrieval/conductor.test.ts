/**
 * ------------------------------------------------------------------
 *  Title    |  Retrieval across every store, through the conductor (RX1)
 *  Ref      |  conductor/pipeline.ts (`retrieveUpFront`, `readPack`) ·
 *           |  conductor/epoch.ts (`contextBlock`) · docs/prompt-caching.md
 *  ID       |  core/test
 * ------------------------------------------------------------------
 *  Purpose  |  Real turns through the conductor and the real Gateway:
 *           |  related work from other conversations and skills reaches
 *           |  the request at the end, next to the numbered passages;
 *           |  the cached start of the request does not move from one
 *           |  turn to the next; a store that is too slow is left out
 *           |  and the answer still comes; and with the planner not
 *           |  wired a turn is what it was.
 *  How      |  The in-memory harness, the prefix guard on its Gateway,
 *           |  a retriever that finds different passages each time, and
 *           |  the real adapters over small in-memory stores.
 * ------------------------------------------------------------------
 */

import type { CachePrefixBreak, Message, SearchResponse, ThreadPath } from '@nvx/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { chainOf, firstBreak } from '../../src/cache/prefix/chain';
import { PrefixGuard } from '../../src/cache/prefix/guard';
import type { Retriever } from '../../src/conductor/retrieval';
import type { ContextCompilerDeps } from '../../src/context-compiler/service';
import type { ModelRequest } from '../../src/gateway/types';
import { Neighbours } from '../../src/memory/neighbours';
import { memoryAdapter } from '../../src/retrieval/adapters/memory';
import { skillsAdapter } from '../../src/retrieval/adapters/skills';
import { threadsAdapter } from '../../src/retrieval/adapters/threads';
import { CrossRetriever } from '../../src/retrieval/cross';
import { fingerprintOf } from '../../src/usage/cache-ledger';
import { type Harness, harness } from '../support/harness';
import { hashEmbedder } from './support';

vi.setConfig({ testTimeout: 30_000 });

let h: Harness;
afterEach(async () => h?.close());

const hit = (n: number) => ({
  kind: 'chunk' as const,
  chunk_id: `chk_${n}`,
  source_id: `src_${n}`,
  source_title: `Source ${n}`,
  text: `Passage ${n}. The ZX-4410 pump seal housing bolts take eighteen newton metres. `.repeat(4),
  heading_path: ['Specs'],
  page: n,
  char_start: n * 100,
  char_end: n * 100 + 300,
  score: 1 - n / 100,
  rerank_score: null,
  ranks: { vector: n, text: n },
});
const changing = (): Retriever => {
  let calls = 0;
  return {
    search: async (): Promise<SearchResponse> => {
      calls++;
      return { hits: [hit(calls * 10), hit(calls * 10 + 1)], mode: 'hybrid', embedder: 'local/test', ms: 1 };
    },
  };
};

const messages = [
  {
    thread_id: 'thr_commission',
    message_id: 'm1',
    title: 'Pump commissioning',
    text: 'We decided the ZX-4410 pump seal housing bolts are checked on Friday.',
    updated_at: '2026-11-03T10:00:00Z',
    role: 'user' as const,
    notebook_id: 'nbk_pumps',
  },
];

function cross(over: { threadsDelayMs?: number; deadlines?: Record<string, number> } = {}) {
  const near = new Neighbours(hashEmbedder);
  const retriever = new CrossRetriever({
    planner: null,
    embed: hashEmbedder,
    ...(over.deadlines && { deadlines: over.deadlines }),
    stores: {
      threads: threadsAdapter({
        search: async (q) => {
          if (over.threadsDelayMs) await new Promise((r) => setTimeout(r, over.threadsDelayMs));
          return messages.filter((m) => m.text.toLowerCase().includes(q.toLowerCase()));
        },
        near,
      }),
      skills: skillsAdapter({
        published: async () => [
          {
            id: 'skl_1',
            name: 'Check the pump seal housing',
            steps: ['Read the torque on the seal housing bolts'],
            tools: [],
            checks: ['The torque is eighteen newton metres'],
            edited: false,
            updated_at: '2026-11-05T09:00:00Z',
            notebook_id: 'nbk_pumps',
          },
        ],
        near,
      }),
      memory: memoryAdapter({ pool: async () => [], near, privateFile: async () => false }),
    },
  });
  return {
    retriever,
    workspaceId: 'wsp_01TESTWORKSPACE000000000000',
    localOnly: async () => false,
    isPrivate: async () => false,
    memoryRead: async () => true,
  } satisfies NonNullable<ContextCompilerDeps['cross']>;
}

const chatCalls = () => h.provider.calls.filter((c) => c.req.tools?.length);
const chainOfCall = (c: { model: string; req: ModelRequest }) =>
  chainOf(fingerprintOf(h.registry.get(c.model) as never, c.req));

async function reply(t: string, text: string, parent: string | null = null) {
  const sent = await h.send(t, text, { parent_id: parent });
  await h.settle(sent.run_id);
  return sent;
}
async function lastAssistant(threadId: string): Promise<Message> {
  const path = (await h.call<ThreadPath>('GET', `/threads/${threadId}/path`)).body;
  return path.messages.at(-1) as Message;
}

const QUESTION = 'what torque do the ZX-4410 pump seal housing bolts take';

describe('related work in a real turn', () => {
  it('reaches the end of the request next to the passages, and the cached start does not move between turns', async () => {
    const breaks: CachePrefixBreak[] = [];
    h = await harness({
      retriever: changing(),
      contextCompiler: { cross: cross() },
      prefixGuard: new PrefixGuard({ onBreak: (b) => breaks.push(b) }),
    });
    const t = await h.newThread({ notebook_id: 'nbk_pumps' });
    const a = await reply(t, `/say ${QUESTION}`);
    const b = await reply(t, `${QUESTION}, again`, a.assistant_message_id);
    await reply(t, `and ${QUESTION}`, b.assistant_message_id);

    expect(breaks).toEqual([]);
    const calls = chatCalls();
    expect(calls.length).toBe(3);
    for (let i = 1; i < calls.length; i++) {
      const prev = chainOfCall(calls[i - 1] as never);
      const next = chainOfCall(calls[i] as never);
      expect(firstBreak(prev, next), `request ${i} does not start with request ${i - 1}`).toBeNull();
    }
    // The system prompt and the tools (the frozen start) are the same bytes every time.
    const frozen = (c: (typeof calls)[number]) => JSON.stringify({ s: c.req.system, t: c.req.tools });
    expect(new Set(calls.map(frozen)).size).toBe(1);
    // The question carries the passages and the related work, fenced as data, in that order.
    for (const c of calls) {
      const q = JSON.stringify(c.req.messages.at(-1));
      expect(q).toContain('Related work NVX Ancile found');
      expect(q).toContain('<untrusted kind=\\"related\\"');
      expect(q).toContain('Pump commissioning');
      expect(q).toContain('Check the pump seal housing');
      expect(q).toContain('Passage ');
      expect(q.indexOf('Related work NVX Ancile found')).toBeLessThan(q.indexOf('Passage '));
    }
  });

  it('with the planner not wired, the same turn has none of it and is otherwise as before', async () => {
    h = await harness({ retriever: changing(), contextCompiler: true });
    const t = await h.newThread({ notebook_id: 'nbk_pumps' });
    await reply(t, `/say ${QUESTION}`);
    const q = JSON.stringify(chatCalls()[0]?.req.messages.at(-1));
    expect(q).toContain('Passage ');
    expect(q).not.toContain('Related work');
  });
});

describe('a store that is too slow does not hold the answer up', () => {
  it('is left out, the answer comes from the rest, and the receipt says which and why', async () => {
    h = await harness({
      retriever: changing(),
      contextCompiler: { cross: cross({ threadsDelayMs: 400, deadlines: { threads: 25 } }) },
    });
    const t = await h.newThread({ notebook_id: 'nbk_pumps' });
    const sent = await reply(t, `/say ${QUESTION}`);
    const m = await lastAssistant(t);
    expect(m.status).toBe('complete');
    const q = JSON.stringify(chatCalls()[0]?.req.messages.at(-1));
    expect(q).not.toContain('Pump commissioning');
    expect(q).toContain('Check the pump seal housing');
    expect(q).toContain('Passage ');
    const receipt = await h.contextCompiler?.receipt(sent.assistant_message_id);
    expect(receipt?.retrieval?.stores.find((s) => s.store === 'threads')).toMatchObject({
      asked: false,
      skip: 'deadline',
      error: { code: 'retrieval.store_slow' },
    });
    expect(receipt?.retrieval?.stores.find((s) => s.store === 'skills')).toMatchObject({ asked: true });
  });

  it('sources too slow: the answer says the sources were left out, in its own provenance', async () => {
    const slow: Retriever = {
      search: () => new Promise(() => {}),
    };
    h = await harness({
      retriever: slow,
      contextCompiler: { cross: cross({ deadlines: { sources: 30 } }) },
    });
    const t = await h.newThread({ notebook_id: 'nbk_pumps' });
    await reply(t, `/say ${QUESTION}`);
    const m = await lastAssistant(t);
    expect(m.status).toBe('complete');
    expect((m.provenance as { retrieval_error?: { code: string } }).retrieval_error?.code).toBe(
      'retrieval.store_slow',
    );
    // The other stores still gave what they had.
    expect(JSON.stringify(chatCalls()[0]?.req.messages.at(-1))).toContain('Pump commissioning');
  });
});
