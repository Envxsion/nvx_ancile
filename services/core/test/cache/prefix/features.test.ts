/**
 * ------------------------------------------------------------------
 *  Title    |  CA6a: today's features keep the start of the request
 *  Ref      |  ROADMAP.md CA6 · docs/prompt-caching.md (The prefix guard)
 *  ID       |  core/test
 * ------------------------------------------------------------------
 *  Purpose  |  Four builds added to what a request carries: M11's
 *           |  compiler (and its deep and handoff modes), CC5's
 *           |  handoff pack, W3's persona and CD1a's tool offer. For
 *           |  each, two consecutive real turns through the conductor
 *           |  and the real Gateway: the prefix guard says nothing
 *           |  moved, and the first turn's chain of chunk hashes is
 *           |  the start of the second's. Where a change is meant
 *           |  (a new epoch), the guard says so and calls it expected.
 *  How      |  The in-memory harness with the guard on the Gateway.
 * ------------------------------------------------------------------
 */

import type { CachePrefixBreak, SearchResponse } from '@nvx/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { chainOf, firstBreak } from '../../../src/cache/prefix/chain';
import { PrefixGuard } from '../../../src/cache/prefix/guard';
import type { Retriever } from '../../../src/conductor/retrieval';
import { gatewayContextHook } from '../../../src/engines/gateway';
import type { ModelRequest } from '../../../src/gateway/types';
import type { ToolSpec } from '../../../src/tools/registry';
import { fingerprintOf } from '../../../src/usage/cache-ledger';
import { packKit } from '../../handoff/support';
import { type Harness, harness } from '../../support/harness';

vi.setConfig({ testTimeout: 20_000 });

let h: Harness;
afterEach(async () => h?.close());

const DAY = 86_400_000;

function watch() {
  const breaks: CachePrefixBreak[] = [];
  return { breaks, guard: new PrefixGuard({ onBreak: (b) => breaks.push(b) }) };
}

/** The requests a chat answer made, oldest first (every round of every turn). */
const chatCalls = () => h.provider.calls.filter((c) => c.req.tools?.length);
const chainOfCall = (c: { model: string; req: ModelRequest }) =>
  chainOf(fingerprintOf(h.registry.get(c.model) as never, c.req));

/** Every request is the start of the next one on the same thread, by the chain of chunk hashes. */
function expectEachStartsTheNext() {
  const calls = chatCalls();
  expect(calls.length).toBeGreaterThan(1);
  for (let i = 1; i < calls.length; i++) {
    const a = chainOfCall(calls[i - 1] as never);
    const b = chainOfCall(calls[i] as never);
    expect(firstBreak(a, b), `request ${i} does not start with request ${i - 1}`).toBeNull();
    expect(b.length).toBeGreaterThanOrEqual(a.length);
  }
}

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

const hit = (n: number) => ({
  kind: 'chunk' as const,
  chunk_id: `chk_${n}`,
  source_id: `src_${Math.ceil(n / 3)}`,
  source_title: `Source ${Math.ceil(n / 3)}`,
  text: `Passage ${n}. The P-300 pump moves forty-two litres a minute. `.repeat(8),
  heading_path: ['Specs'],
  page: n,
  char_start: n * 100,
  char_end: n * 100 + 400,
  score: 1 - n / 20,
  rerank_score: null,
  ranks: { vector: n, text: n },
});
/** Different passages each time it is asked: what a real search does as the question changes. */
const changing = (): Retriever => {
  let calls = 0;
  return {
    search: async (): Promise<SearchResponse> => {
      calls++;
      return {
        hits: Array.from({ length: 6 }, (_, i) => hit(calls * 10 + i)),
        mode: 'hybrid',
        embedder: 'local/test',
        ms: 1,
      };
    },
  };
};

function notes(n: number): string {
  const lines = Array.from(
    { length: n },
    (_, i) =>
      `- Finding ${i}: the P-300 pump's seal wore faster at site ${i} than the schedule allows. <!-- m:h:f${String(i).padStart(9, '0')} st:confirmed sl:observed -->`,
  );
  const mine = '- Always quote pump flow in litres a minute. <!-- m:h:aaaaaaaaa1 st:confirmed sl:you -->';
  return `---\ntype: projects\nscope: notebook\nupdated: 2026-11-22\n---\n# Pumps\n\n${[mine, ...lines].join('\n')}\n`;
}

describe('M11: the compiler keeps the start of the request', () => {
  it('holds from an everyday turn to a deep one and back, with different notes and passages each time', async () => {
    const w = watch();
    h = await harness({
      memory: true,
      retriever: changing(),
      contextCompiler: true,
      prefixGuard: w.guard,
      taskClasses: { 'chat.default': ['offline/test'], 'chat.deep': ['offline/test'] },
    });
    await h.memory?.save('PROJECTS/test-notebook.md', { content: notes(60), base_sha: null });
    const t = await h.newThread({ notebook_id: 'nbk_pumps' });
    const a = await reply(t, '/say first answer');
    const b = await reply(t, 'a deep question, think it through', a.assistant_message_id, {
      task_class: 'chat.deep',
    });
    await reply(t, 'and an everyday one again', b.assistant_message_id);
    expect(w.breaks).toEqual([]);
    expectEachStartsTheNext();
    // Not an empty check: the compiler's notes and passages did ride on each question, each time different.
    const questions = chatCalls().map((c) => JSON.stringify(c.req.messages.at(-1)));
    expect(questions).toHaveLength(3);
    for (const q of questions) expect(q).toContain('Passage ');
    expect(new Set(questions).size).toBe(3);
  });

  it('holds when a small window sends the minimal mode', async () => {
    const w = watch();
    h = await harness({
      memory: true,
      retriever: changing(),
      contextCompiler: true,
      prefixGuard: w.guard,
      models: [
        {
          id: 'fake/small',
          provider: 'fake',
          provider_model: 'script',
          display_name: 'Small',
          via: 'direct',
          family: 'small',
          context_window: 8_000,
          max_output: 1_000,
          capabilities: ['tools'],
          price: { input_per_mtok: 0, output_per_mtok: 0 },
          enabled: true,
        },
      ],
      taskClasses: { 'chat.default': ['fake/small'] },
    });
    await h.memory?.save('PROJECTS/test-notebook.md', { content: notes(60), base_sha: null });
    const t = await h.newThread({ notebook_id: 'nbk_pumps' });
    const a = await reply(t, '/say first answer');
    await reply(t, 'a second question', a.assistant_message_id);
    expect(w.breaks).toEqual([]);
    expectEachStartsTheNext();
  });
});

describe('CC5: a thread started from a handoff pack keeps the start of the request', () => {
  it('holds from the first answer (the handoff mode) to the next (the everyday mode)', async () => {
    const w = watch();
    let svc: ReturnType<typeof packKit>['service'] | undefined;
    h = await harness({
      taskState: {},
      memory: true,
      retriever: changing(),
      prefixGuard: w.guard,
      contextCompiler: {
        handoff: async (q) => (await svc?.firstTurnFromPack(q.threadId, q.headId)) ?? false,
      },
    });
    await h.memory?.save('PROJECTS/test-notebook.md', { content: notes(30), base_sha: null });
    const source = await h.newThread({ notebook_id: 'nbk_pumps' });
    const s1 = await reply(source, 'Size the P-300 pump');
    const ctx = await h.task?.contextOf(s1.run_id);
    if (ctx)
      await h.task?.log.append(ctx, {
        kind: 'goal.set',
        payload: { text: 'Size the P-300 pump', source: 'person' },
      } as never);
    const kit = packKit(h);
    svc = kit.service;
    const written = await kit.call<{ pack: { id: string } }>('POST', `/threads/${source}/handoff-packs`, {});
    const loaded = await kit.call<{ thread_id: string }>(
      'POST',
      `/handoff-packs/${written.body.pack.id}/load`,
      {
        target: 'thread',
      },
    );
    const fresh = loaded.body.thread_id;
    const head = (await h.repo.getThread(fresh))?.active_head_id ?? null;
    const before = chatCalls().length;
    const first = await reply(fresh, 'Start with the seal', head);
    await reply(fresh, 'And the motor?', first.assistant_message_id);
    expect(w.breaks).toEqual([]);
    // Only the new thread's two requests are compared with each other.
    const calls = chatCalls().slice(before);
    expect(calls.length).toBe(2);
    expect(firstBreak(chainOfCall(calls[0] as never), chainOfCall(calls[1] as never))).toBeNull();
    // Not an empty check: the pack really is the thread's first message, and stays so.
    for (const c of calls) expect(JSON.stringify(c.req.messages[0])).toContain('given as data');
  });
});

describe('W3: a persona keeps the start of the request', () => {
  const PERSONA = 'You are a strict code reviewer.';
  async function withHook(over: Parameters<typeof harness>[0] = {}) {
    const w = watch();
    let hook: ReturnType<typeof gatewayContextHook> | undefined;
    h = await harness({
      prefixGuard: w.guard,
      engineContext: (q) => (hook as NonNullable<typeof hook>)(q),
      ...over,
    });
    hook = gatewayContextHook({ threads: h.repo, store: { notebookInstructions: async () => null } });
    return w;
  }
  const setPersona = (t: string, persona: string) =>
    h.repo.patchThread(t, { settings: { ancile: { instructions: '', persona } } });
  const lastQuestion = (req: ModelRequest) => [...req.messages].reverse().find((m) => m.role === 'user');

  it('chosen between two turns, it is told at the end of the request and the start does not move', async () => {
    const w = await withHook();
    const t = await h.newThread();
    const a = await reply(t, '/say first answer');
    await setPersona(t, PERSONA);
    await reply(t, 'a second question', a.assistant_message_id);
    expect(w.breaks).toEqual([]);
    expectEachStartsTheNext();
    const second = chatCalls().at(-1)?.req as ModelRequest;
    expect(second.system ?? '').not.toContain('strict code reviewer');
    expect(lastQuestion(second)?.content).toContain('Instructions update');
    expect(lastQuestion(second)?.content).toContain('strict code reviewer');
  });

  it('chosen before the first turn, it is frozen in the snapshot and later turns repeat it byte for byte', async () => {
    const w = await withHook();
    const t = await h.newThread();
    await setPersona(t, PERSONA);
    const a = await reply(t, '/say first answer');
    await reply(t, 'a second question', a.assistant_message_id);
    expect(w.breaks).toEqual([]);
    expectEachStartsTheNext();
    const [x, y] = chatCalls().map((c) => c.req);
    expect(x?.system).toContain('strict code reviewer');
    expect(y?.system).toBe(x?.system);
  });

  it('chosen after a long pause, the new start is a planned one and the guard says so', async () => {
    const w = await withHook();
    const t = await h.newThread();
    const a = await reply(t, '/say first answer');
    await setPersona(t, PERSONA);
    h.clock.now += DAY;
    await reply(t, 'a second question', a.assistant_message_id);
    expect(w.breaks.length).toBeGreaterThan(0);
    expect(w.breaks.every((b) => b.expected)).toBe(true);
  });
});

describe('CD1a: the tool offer keeps the start of the request', () => {
  const probe = (on: () => boolean): ToolSpec => ({
    name: 'code_probe',
    description: 'A code tool that is offered only once a language server is on.',
    inputSchema: { type: 'object', properties: { file: { type: 'string' } }, additionalProperties: false },
    action: 'code.read',
    tier: 'auto',
    destructive: false,
    source: { kind: 'builtin' },
    resource: () => 'code:probe',
    offerWhen: on,
    execute: async () => ({ ok: true }),
  });

  it('turning a language server on between two turns changes nothing declared until the next epoch', async () => {
    const w = watch();
    let on = false;
    h = await harness({ prefixGuard: w.guard, extraTools: [probe(() => on)] });
    const t = await h.newThread();
    const a = await reply(t, '/say first answer');
    on = true;
    const b = await reply(t, 'a second question', a.assistant_message_id);
    expect(w.breaks).toEqual([]);
    expectEachStartsTheNext();
    expect(
      chatCalls()
        .at(-1)
        ?.req.tools?.map((x) => x.name),
    ).not.toContain('code_probe');
    // After a pause the epoch starts again, offers the tool, and the guard calls the change planned.
    h.clock.now += DAY;
    await reply(t, 'a third question', b.assistant_message_id);
    expect(
      chatCalls()
        .at(-1)
        ?.req.tools?.map((x) => x.name),
    ).toContain('code_probe');
    expect(w.breaks.map((x) => [x.layer, x.expected])).toEqual([['tools', true]]);
  });

  it('a turn with a tool call and its result keeps the start into the next turn', async () => {
    const w = watch();
    h = await harness({ prefixGuard: w.guard });
    const t = await h.newThread();
    const a = await reply(t, '/tool fs_list {"path":"/workspace"}');
    await reply(t, 'and now?', a.assistant_message_id);
    expect(chatCalls().length).toBe(3);
    expect(w.breaks).toEqual([]);
    expectEachStartsTheNext();
  });
});
