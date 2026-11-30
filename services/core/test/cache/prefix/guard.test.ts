/**
 * ------------------------------------------------------------------
 *  Title    |  CA6a: the check before every send
 *  Ref      |  ROADMAP.md CA6 · docs/prompt-caching.md (The prefix guard)
 *  ID       |  core/test
 * ------------------------------------------------------------------
 *  Purpose  |  Every break is produced on purpose through the real
 *           |  Gateway with a scripted provider: a changed tool
 *           |  schema, rules, snapshot, an earlier message sent
 *           |  differently, a window that moved. Each names its layer
 *           |  and a reason from the closed list, never a word of the
 *           |  text. An ordinary append is no break. The check never
 *           |  blocks or fails a send, and each break is counted in
 *           |  the cache ledger.
 * ------------------------------------------------------------------
 */
import type { CachePrefixBreak, ModelConfig } from '@nvx/contracts';
import { describe, expect, it } from 'vitest';
import { PrefixGuard } from '../../../src/cache/prefix/guard';
import { Gateway } from '../../../src/gateway/gateway';
import type {
  ModelClient,
  ModelMessage,
  ModelRequest,
  StreamChunk,
  ToolDef,
} from '../../../src/gateway/types';
import {
  buildCacheReport,
  type CacheEntry,
  CacheLedger,
  MemoryCacheLedgerStore,
} from '../../../src/usage/cache-ledger';

const model = (id: string, over: Partial<ModelConfig> = {}): ModelConfig => ({
  id,
  provider: 'fake',
  provider_model: id,
  display_name: id,
  via: 'direct',
  family: 'fake',
  context_window: 200_000,
  max_output: 4_000,
  capabilities: ['tools'],
  price: { input_per_mtok: 3, output_per_mtok: 15, cached_per_mtok: 0.3, cache_write_per_mtok: 3.75 },
  enabled: true,
  ...over,
});
const A = model('fake/a');
const B = model('fake/b', { capabilities: [] });

class Script implements ModelClient {
  readonly seen: ModelRequest[] = [];
  async *stream(_m: ModelConfig, r: ModelRequest): AsyncIterable<StreamChunk> {
    this.seen.push(r);
    yield { type: 'text', delta: 'Here is the answer you asked for, in full.' };
    yield {
      type: 'finish',
      finishReason: 'stop',
      usage: { inputTokens: 5_000, outputTokens: 200, cachedTokens: 0, cacheReported: true },
    };
  }
}

const tools: ToolDef[] = [
  { name: 'search', description: 'Search the notes', inputSchema: { type: 'object' } },
];
const history: ModelMessage[] = [
  { role: 'user', content: 'first question' },
  { role: 'assistant', content: 'first answer' },
  { role: 'user', content: 'second question' },
];
const scope = { threadId: 'thr_1', branch: 'msg_1', epochId: 'ep_1' };

const req = (over: Partial<ModelRequest> = {}): ModelRequest => ({
  systemBlocks: ['the rules', 'the snapshot'],
  system: 'the rules\n\nthe snapshot',
  tools,
  messages: history,
  cache: scope,
  meta: { threadId: 'thr_1', notebookId: 'nb_1' },
  ...over,
});

function setup(opts: { onBreak?: (b: CachePrefixBreak) => void } = {}) {
  const breaks: CachePrefixBreak[] = [];
  const script = new Script();
  const store = new MemoryCacheLedgerStore();
  const ledger = new CacheLedger(store);
  const guard = new PrefixGuard({
    onBreak:
      opts.onBreak ??
      ((b) => {
        breaks.push(b);
      }),
  });
  const gateway = new Gateway({
    client: script,
    cacheLedger: ledger,
    prefixGuard: guard,
    sleep: async () => undefined,
  });
  const send = async (r: ModelRequest, purpose = 'chat', chain: ModelConfig[] = [A]) => {
    let out = '';
    for await (const e of gateway.stream(chain, r, new AbortController().signal, { purpose }))
      if (e.type === 'chunk' && e.chunk.type === 'text') out += e.chunk.delta;
    await ledger.settled();
    return out;
  };
  return { breaks, script, store, ledger, guard, send };
}

const more = (n: number): ModelMessage[] => [
  ...history,
  { role: 'assistant', content: 'second answer' },
  { role: 'user', content: `question ${n}` },
];

describe('the check before send: what is not a break', () => {
  it('stays quiet on the first request of a conversation and on every ordinary append', async () => {
    const t = setup();
    await t.send(req());
    await t.send(req({ messages: more(3) }));
    await t.send(
      req({
        messages: [
          ...more(3),
          { role: 'assistant', content: 'third answer' },
          { role: 'user', content: 'q4' },
        ],
      }),
    );
    expect(t.breaks).toEqual([]);
    expect(t.store.rows.every((r) => !r.evidence.prefix_break)).toBe(true);
  });

  it('is not bothered by a call outside a conversation, or one that is not a chat answer', async () => {
    const t = setup();
    // A title: another purpose on the same thread, with different messages every time.
    await t.send(req({ messages: [{ role: 'user', content: 'name this' }] }), 'title');
    await t.send(req({ messages: [{ role: 'user', content: 'name that' }] }), 'title');
    // A call with no thread at all.
    const { cache: _c, ...loose } = req();
    await t.send({ ...loose, messages: [{ role: 'user', content: 'x' }] }, 'chat');
    await t.send({ ...loose, messages: [{ role: 'user', content: 'y' }] }, 'chat');
    expect(t.breaks).toEqual([]);
  });

  it('says nothing when the new request is only a shorter start of the old one', async () => {
    const t = setup();
    await t.send(req({ messages: more(3) }));
    await t.send(req({ messages: history.slice(0, 2) }));
    expect(t.breaks).toEqual([]);
  });
});

describe('the check before send: each layer, named, with a reason from the closed list', () => {
  it('names the tools when a schema changed', async () => {
    const t = setup();
    await t.send(req());
    await t.send(req({ tools: [{ ...(tools[0] as ToolDef), description: 'Search the notes and sources' }] }));
    expect(t.breaks).toHaveLength(1);
    expect(t.breaks[0]).toMatchObject({
      thread: 'thr_1',
      notebook: 'nb_1',
      layer: 'tools',
      reason: 'tools_changed',
      index: 0,
      expected: false,
      model: 'fake/a',
    });
  });

  it('names the system prompt when the rules changed, and the memory when the snapshot did', async () => {
    const t = setup();
    await t.send(req());
    await t.send(req({ systemBlocks: ['other rules', 'the snapshot'] }));
    await t.send(req({ systemBlocks: ['other rules', 'a new snapshot'] }));
    expect(t.breaks.map((b) => [b.layer, b.reason])).toEqual([
      ['system', 'system_changed'],
      ['memory', 'snapshot_changed'],
    ]);
  });

  it('names the history, and the message, when an earlier message is sent differently', async () => {
    const t = setup();
    await t.send(req({ messages: more(3) }));
    const edited = more(3).map((m, i) => (i === 1 ? { ...m, content: 'first answer, reworded' } : m));
    await t.send(req({ messages: edited }));
    expect(t.breaks).toHaveLength(1);
    expect(t.breaks[0]).toMatchObject({ layer: 'history', reason: 'history_rewritten', index: 1 });
  });

  it('calls it a moved window when older turns were dropped from the start', async () => {
    const t = setup();
    await t.send(req({ messages: more(3) }));
    await t.send(req({ messages: more(3).slice(2) }));
    expect(t.breaks).toHaveLength(1);
    expect(t.breaks[0]).toMatchObject({ layer: 'history', reason: 'window_moved', index: 0 });
  });

  it('reports the first change from the top: tools and history together are the tools', async () => {
    const t = setup();
    await t.send(req({ messages: more(3) }));
    await t.send(
      req({
        tools: [{ ...(tools[0] as ToolDef), name: 'search2' }],
        messages: more(3).map((m, i) => (i === 0 ? { ...m, content: 'changed' } : m)),
      }),
    );
    expect(t.breaks.map((b) => b.layer)).toEqual(['tools']);
  });

  it('never carries a word of the text', async () => {
    const t = setup();
    await t.send(req({ systemBlocks: ['SECRET RULES', 'the snapshot'] }));
    await t.send(req({ systemBlocks: ['OTHER SECRET RULES', 'the snapshot'] }));
    expect(JSON.stringify(t.breaks)).not.toMatch(/SECRET/);
  });
});

describe('the check before send: a break that was announced', () => {
  it('is expected when a new epoch started, and unexpected when nothing explains it', async () => {
    const t = setup();
    await t.send(req());
    await t.send(
      req({ systemBlocks: ['other rules', 'the snapshot'], cache: { ...scope, epochId: 'ep_2' } }),
    );
    await t.send(
      req({ systemBlocks: ['third rules', 'the snapshot'], cache: { ...scope, epochId: 'ep_2' } }),
    );
    expect(t.breaks.map((b) => b.expected)).toEqual([true, false]);
  });

  it('is expected when another model answered (the new model reads the thread its own way)', async () => {
    const t = setup();
    await t.send(req());
    // B takes no tools, so the same request is converted without them.
    await t.send(req(), 'chat', [B]);
    expect(t.breaks.length).toBeGreaterThan(0);
    expect(t.breaks.every((b) => b.expected)).toBe(true);
  });
});

describe('the check before send: it never gets in the way', () => {
  it('sends the same request, untouched, whatever the check finds', async () => {
    const t = setup();
    const first = req();
    const second = req({ tools: [], messages: more(3) });
    const before = JSON.stringify([first, second]);
    await t.send(first);
    await t.send(second);
    expect(t.script.seen).toEqual([first, second]);
    expect(JSON.stringify([first, second])).toBe(before);
  });

  it('still answers when the listener throws', async () => {
    const t = setup({
      onBreak: () => {
        throw new Error('listener broke');
      },
    });
    await t.send(req());
    await expect(t.send(req({ systemBlocks: ['other rules', 'the snapshot'] }))).resolves.toContain('answer');
  });

  it('still answers when the request cannot be hashed', async () => {
    const t = setup();
    const loop: Record<string, unknown> = {};
    loop.self = loop;
    await t.send(req());
    await expect(
      t.send(req({ tools: [{ name: 'loop', description: 'x', inputSchema: loop }] })),
    ).resolves.toContain('answer');
    expect(t.breaks).toEqual([]);
  });

  it('forgets the oldest conversations instead of growing', async () => {
    const guard = new PrefixGuard({ limit: 3 });
    const gw = new Gateway({ client: new Script(), prefixGuard: guard });
    for (let i = 0; i < 10; i++)
      for await (const _ of gw.stream(
        [A],
        req({ cache: { ...scope, threadId: `thr_${i}` } }),
        new AbortController().signal,
        {
          purpose: 'chat',
        },
      )) {
        /* drain */
      }
    expect(guard.size).toBe(3);
  });
});

describe('the check before send: counted in the cache ledger', () => {
  it('keeps the break on the call that made it, and the report counts the unexplained ones', async () => {
    const t = setup();
    await t.send(req());
    await t.send(req({ systemBlocks: ['other rules', 'the snapshot'] }));
    await t.send(
      req({ systemBlocks: ['third rules', 'the snapshot'], cache: { ...scope, epochId: 'ep_2' } }),
    );
    const rows = t.store.rows as (CacheEntry & { id: number })[];
    expect(rows[0]?.evidence.prefix_break).toBeUndefined();
    expect(rows[1]?.evidence.prefix_break).toEqual({
      layer: 'system',
      reason: 'system_changed',
      index: 0,
      expected: false,
    });
    expect(rows[2]?.evidence.prefix_break).toMatchObject({ expected: true });
    const report = buildCacheReport(
      'week',
      'UTC',
      { from: 0, to: Date.now() + 1000 },
      await t.store.groups(new Date(0), new Date(Date.now() + 1000)),
    );
    expect(report.totals.prefix_breaks).toBe(1);
  });
});
