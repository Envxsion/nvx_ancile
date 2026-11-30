/**
 * ------------------------------------------------------------------
 *  Title    |  A flow's steps read the thread
 *  Ref      |  QF15d, RF1, DESIGN.md §16.2
 *  ID       |  core/test/flows
 * ------------------------------------------------------------------
 *  Purpose  |  The live lab found a cheap-first flow lose facts set earlier in
 *           |  the thread (6.58 against 8.25 for the plain chat). A step whose
 *           |  output is the answer, or feeds it, must read the thread as the
 *           |  plain chat does, with the same cached start.
 *  How      |  A fake runtime lends a thread hook the way the conductor does;
 *           |  a fake model records the request it was given.
 *  Note     |  `context: 'none'` opts a judge or rater out.
 * ------------------------------------------------------------------
 */

import { type Flow, type FlowEdge, type FlowNode, FlowSettings, ModelParams } from '@nvx/contracts';
import { describe, expect, it } from 'vitest';
import { executeFlow, type FlowRuntime, initialFlowState } from '../../src/flows/execute';
import { templates } from '../../src/flows/templates';
import type { ModelRequest } from '../../src/gateway/types';

const settings = FlowSettings.parse({});
const pos = { x: 0, y: 0 };
const io: FlowNode[] = [
  { id: 'input', kind: 'input', position: pos, params: {} },
  { id: 'output', kind: 'output', position: pos, params: { template: '' } },
];
const model = (id: string, over: Partial<ModelParams> = {}): FlowNode => ({
  id,
  kind: 'model',
  position: pos,
  params: ModelParams.parse({ model: 'offline/test', role: `Node:${id}`, ...over }),
});
const edge = (from: string, to: string): FlowEdge => ({ id: `${from}-${to}`, from, to });
const flow = (nodes: FlowNode[], edges: FlowEdge[]): Flow =>
  ({ id: 'f', name: 'f', version: 1, scope: 'workspace', nodes, edges, settings }) as never;

/** Six turns in; the fact is in turn 1; the question being answered is last. */
const HISTORY = [
  { role: 'user' as const, content: 'The deposit is 30% and the builder is Priya.' },
  { role: 'assistant' as const, content: 'Noted.' },
  ...[2, 3, 4, 5].flatMap((n) => [
    { role: 'user' as const, content: `Turn ${n} question` },
    { role: 'assistant' as const, content: `Turn ${n} answer` },
  ]),
  { role: 'user' as const, content: 'What is the deposit?' },
];
const FROZEN = 'FROZEN SYSTEM FOR THE THREAD';
const CACHE = { threadId: 't', branch: 'b', epochId: 'e1' };

function runtime(seen: Map<string, ModelRequest>): FlowRuntime {
  return {
    signal: new AbortController().signal,
    input: {
      text: 'What is the deposit?',
      threadId: 't',
      notebookId: 'nbk',
      notebookTitle: null,
      workspaceId: 'w',
      messageId: 'm',
      hasAttachment: false,
      branchDepth: 11,
    },
    model: (id) =>
      ({
        id,
        display_name: id,
        context_window: 32_000,
        max_output: 2_000,
        price: { input_per_mtok: 0, output_per_mtok: 0 },
      }) as never,
    contextFor: () => ({
      // The old path: the last few turns only.
      conversation: async (mode) => (mode.mode === 'none' ? [] : HISTORY.slice(0, -1).slice(-4)),
      sources: async () => '',
      memory: async () => 'MEMORY: the builder is Priya',
      thread: async () => ({ system: FROZEN, history: HISTORY, cache: CACHE }),
    }),
    call: async (_c, req) => {
      const id = /Node:(\w+)/.exec(JSON.stringify(req))?.[1] ?? '?';
      seen.set(id, req);
      return { text: `out:${id}`, reasoning: '', modelId: 'm', tokensIn: 1, tokensOut: 1, costUsd: 0 };
    },
    loadFlow: async () => undefined,
    emit: async () => undefined,
    speak: () => undefined,
    setAnswer: async () => undefined,
    save: async () => undefined,
  };
}

const run = async (f: Flow, rt: FlowRuntime) => executeFlow(initialFlowState(f), rt);
const everything = (r: ModelRequest) => JSON.stringify([r.system, r.messages]);

describe('a flow step reads the thread (QF15d)', () => {
  const cheapFirst = (over: Partial<ModelParams> = {}) =>
    flow(
      [...io, model('quick', over), model('deep', { speaks: true })],
      [edge('input', 'quick'), edge('quick', 'deep'), edge('deep', 'output')],
    );

  it('carries a fact from turn 1 to a step that is not the speaker', async () => {
    const seen = new Map<string, ModelRequest>();
    await run(cheapFirst(), runtime(seen));
    expect(everything(seen.get('quick') as ModelRequest)).toContain('deposit is 30%');
    expect(everything(seen.get('deep') as ModelRequest)).toContain('deposit is 30%');
  });

  it('starts every step exactly as the plain chat does, so the cache holds across steps', async () => {
    const seen = new Map<string, ModelRequest>();
    await run(cheapFirst(), runtime(seen));
    for (const id of ['quick', 'deep']) {
      const req = seen.get(id) as ModelRequest;
      expect(req.system).toBe(FROZEN);
      // Every earlier turn, byte for byte; only the last message (the question) differs.
      expect(req.messages.slice(0, -1)).toEqual(HISTORY.slice(0, -1));
      expect(req.messages.at(-1)?.content).toContain('What is the deposit?');
      expect(req.cache).toEqual(CACHE);
    }
  });

  it('puts the role, memory and earlier steps on the question, never in the cached start', async () => {
    const seen = new Map<string, ModelRequest>();
    await run(cheapFirst(), runtime(seen));
    const deep = seen.get('deep') as ModelRequest;
    expect(deep.system).not.toContain('Node:deep');
    const last = deep.messages.at(-1)?.content ?? '';
    expect(last).toContain('Node:deep');
    expect(last).toContain('MEMORY: the builder is Priya');
    expect(last).toContain('out:quick');
  });

  it('lets a judge opt out with context: none', async () => {
    const seen = new Map<string, ModelRequest>();
    await run(cheapFirst({ context: 'none' }), runtime(seen));
    const quick = seen.get('quick') as ModelRequest;
    expect(everything(quick)).not.toContain('deposit is 30%');
    expect(everything(quick)).not.toContain('MEMORY');
    expect(quick.cache).toBeUndefined();
    // The speaker still reads the thread.
    expect(everything(seen.get('deep') as ModelRequest)).toContain('deposit is 30%');
  });
});

describe('the Research brief template (QF15d)', () => {
  const brief = () =>
    (
      templates({ main: 'm', cheap: 'c', deep: 'd' }).find(
        (t) => t.id === 'tpl_research_brief',
      ) as unknown as {
        graph: Flow;
      }
    ).graph;

  it('gives the writer the question and the research notes, and lets it answer a question the web cannot', async () => {
    const seen = new Map<string, ModelRequest>();
    const rt = runtime(seen);
    const base = rt.call;
    rt.call = async (c, req, d, o) => {
      const r = await base(c, req, d, o);
      const text = JSON.stringify(req).includes('Gather what the question needs')
        ? 'NOTES: no web facts apply; working: 21650 * 0.3 = 6495'
        : 'BRIEF';
      return { ...r, text };
    };
    const g = brief();
    const state = initialFlowState({ ...g, id: 'f', name: 'f', version: 1, scope: 'workspace' } as never);
    await executeFlow(state, rt);
    const reqs = [...seen.values()];
    const writer = reqs.find((r) => JSON.stringify(r).includes('Answer the question that was asked'));
    expect(writer).toBeDefined();
    const w = writer as ModelRequest;
    const last = w.messages.at(-1)?.content ?? '';
    expect(last).toContain('What is the deposit?');
    expect(last).toContain('working: 21650 * 0.3 = 6495');
    expect(JSON.stringify(w)).not.toMatch(/research notes only/);
    expect(JSON.stringify(w)).toMatch(/reason it through yourself/);
  });
});
