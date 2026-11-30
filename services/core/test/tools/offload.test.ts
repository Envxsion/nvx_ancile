/**
 * RL6: a large tool result is stored aside. The model is sent a summary and a reference; the person and the
 * run's record keep the whole result; the fetch tool is permission-checked, budgeted and scoped.
 */
import { randomBytes } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Message, Part, ThreadPath } from '@nvx/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import { toSdkMessages } from '../../src/gateway/convert';
import {
  DEFAULT_OFFLOAD_CHARS,
  FETCH_BUDGET,
  FETCH_MAX_CHARS,
  FETCH_TOOL,
  MemoryToolArtifacts,
  maybeOffload,
  resultFetchTool,
  summarise,
} from '../../src/tools/offload';
import type { ToolSpec } from '../../src/tools/registry';
import { type Harness, harness } from '../support/harness';

let h: Harness;
afterEach(async () => h?.close());

type ToolResult = Extract<Part, { type: 'tool_result' }>;

const BIG = Array.from(
  { length: 800 },
  (_, i) => `line ${i}: ${i === 412 ? 'the NEEDLE is here' : 'nothing to see'}`,
).join('\n');

async function results(threadId: string): Promise<ToolResult[]> {
  const path = (await h.call<ThreadPath>('GET', `/threads/${threadId}/path`)).body;
  return (path.messages.at(-1) as Message).parts.filter((p): p is ToolResult => p.type === 'tool_result');
}

/** What the model was sent for tool results in its last request, as the provider would see it. */
function sentToModel(): string[] {
  const req = h.provider.calls.at(-1)?.req;
  const sdk = toSdkMessages(req?.messages ?? [], { tools: true });
  return sdk.flatMap((m) =>
    m.role === 'tool'
      ? m.content.flatMap((c) =>
          c.type === 'tool-result'
            ? [c.output.type === 'json' ? JSON.stringify(c.output.value) : c.output.value]
            : [],
        )
      : [],
  );
}

const ctx = (runId: string | undefined, notebookId: string | null = null) => ({
  idempotencyKey: 'k',
  signal: new AbortController().signal,
  callId: 'call_1',
  ...(runId && { runId }),
  scope: { notebookId },
});

describe('a large result goes aside', () => {
  it('sends the model a summary and keeps the full result for the person', async () => {
    h = await harness({ toolResults: {} });
    await writeFile(join(h.dir, 'big.log'), BIG);
    const t = await h.newThread();
    const sent = await h.send(t, '/tool fs_read {"path":"big.log"}');
    expect((await h.settle(sent.run_id)).status).toBe('succeeded');

    const [r] = await results(t);
    expect(r?.ok).toBe(true);
    // The message (what the thread shows) keeps all of it.
    expect(JSON.stringify(r?.result)).toContain('line 799');
    expect(r?.offloaded?.artifact_id).toMatch(/^rla_/);
    expect(r?.offloaded?.size).toBeGreaterThan(DEFAULT_OFFLOAD_CHARS);
    // The model was sent the summary: its size, its shape, its start and end, and how to read more.
    const [seen] = sentToModel();
    expect(seen).toContain('Large result stored aside');
    expect(seen).toContain('content (text, 19,893 characters)');
    expect(seen).toContain(FETCH_TOOL);
    expect(seen).not.toContain('line 412');
    expect(seen?.length).toBeLessThan(3_500);
    // The record (the run's step) has the whole result as well.
    expect(h.toolResults.rows.size).toBe(1);
  });

  it('leaves a small result whole, and a limit of 0 sends everything whole', async () => {
    h = await harness({ toolResults: {} });
    await writeFile(join(h.dir, 'small.txt'), 'just a few words');
    const t = await h.newThread();
    const sent = await h.send(t, '/tool fs_read {"path":"small.txt"}');
    await h.settle(sent.run_id);
    expect((await results(t))[0]?.offloaded).toBeUndefined();
    await h.close();

    h = await harness({ toolResults: { limit: 0 } });
    await writeFile(join(h.dir, 'big.log'), BIG);
    const t2 = await h.newThread();
    const sent2 = await h.send(t2, '/tool fs_read {"path":"big.log"}');
    await h.settle(sent2.run_id);
    expect((await results(t2))[0]?.offloaded).toBeUndefined();
    expect(sentToModel()[0]).toContain('line 412');
  });

  it('sends the result whole when nothing can store it', async () => {
    h = await harness({ toolResults: {} });
    h.toolResults.put = async () => {
      throw new Error('store is down');
    };
    await writeFile(join(h.dir, 'big.log'), BIG);
    const t = await h.newThread();
    const sent = await h.send(t, '/tool fs_read {"path":"big.log"}');
    expect((await h.settle(sent.run_id)).status).toBe('succeeded');
    expect((await results(t))[0]?.offloaded).toBeUndefined();
    expect(sentToModel()[0]).toContain('line 412');
  });

  it('describes binary data and stores no bytes', async () => {
    const png: ToolSpec = {
      name: 'make_png',
      description: 'A picture, as base64.',
      inputSchema: { type: 'object', properties: {} },
      action: 'image.make',
      tier: 'auto',
      destructive: false,
      readOnly: true,
      source: { kind: 'builtin' },
      resource: () => 'image:test',
      execute: async () => randomBytes(30_000).toString('base64'),
    };
    h = await harness({ toolResults: {}, extraTools: [png] });
    const t = await h.newThread();
    const sent = await h.send(t, '/tool make_png {}');
    await h.settle(sent.run_id);
    const [r] = await results(t);
    expect(r?.offloaded?.artifact_id).toBeNull();
    expect(r?.offloaded?.summary).toContain('not text');
    expect(r?.offloaded?.summary.length).toBeLessThan(400);
    expect(h.toolResults.rows.size).toBe(0);
    expect(sentToModel()[0]).not.toMatch(/[A-Za-z0-9+/]{200}/);
  });
});

describe('summaries', () => {
  it('say the shape of JSON', () => {
    const text = JSON.stringify(
      { items: Array.from({ length: 300 }, (_, i) => ({ id: i, name: `n${i}` })), next: null },
      null,
      2,
    );
    const s = summarise(text, text.length, 'rla_x', false, JSON.parse(text));
    expect(s).toContain('An object with 2 keys: items (array of 300), next (null)');
    expect(s).toContain('rla_x');
  });

  it('keeps the start and the end of the text, so a total at the end is seen', async () => {
    const store = new MemoryToolArtifacts();
    const text = `${'a'.repeat(30_000)}\nTOTAL: 42`;
    const o = await maybeOffload(store, {
      result: text,
      limit: 16_000,
      runId: 'run_1',
      threadId: null,
      notebookId: null,
      callId: 'c1',
      tool: 'big',
    });
    expect(o?.summary).toContain('TOTAL: 42');
  });
});

describe('tool_result_fetch', () => {
  it('is asked of the permission gate on the real call, and reads the part it was asked for', async () => {
    h = await harness({ toolResults: { ids: () => 'rla_fixed' } });
    await writeFile(join(h.dir, 'big.log'), BIG);
    const t = await h.newThread();
    const sent = await h.send(
      t,
      '/seq fs_read {"path":"big.log"}\ntool_result_fetch {"id":"rla_fixed","find":"needle"}',
    );
    expect((await h.settle(sent.run_id)).status).toBe('succeeded');
    const rs = await results(t);
    expect(rs).toHaveLength(2);
    expect(JSON.stringify(rs[1]?.result)).toContain('412: ');
    expect(JSON.stringify(rs[1]?.result)).toContain('NEEDLE');
    // The fetch's own result is small, so it is not stored aside again.
    expect(rs[1]?.offloaded).toBeUndefined();
    const decisions = await h.perms.listDecisions();
    const fetch = decisions.find((d) => d.action === 'tool.result_fetch');
    expect(fetch).toMatchObject({ outcome: 'auto' });
    expect(fetch?.resource).toBe('result:none/rla_fixed');
  });

  it('is refused by the gate when a policy forbids it', async () => {
    h = await harness({
      toolResults: { ids: () => 'rla_fixed' },
      cedar: {
        'no-fetch.cedar': 'forbid (principal, action == Ancile::Action::"tool.result_fetch", resource);',
      },
    });
    await writeFile(join(h.dir, 'big.log'), BIG);
    const t = await h.newThread();
    const sent = await h.send(
      t,
      '/seq fs_read {"path":"big.log"}\ntool_result_fetch {"id":"rla_fixed","find":"needle"}',
    );
    await h.settle(sent.run_id);
    const rs = await results(t);
    expect(rs[1]?.ok).toBe(false);
    expect(rs[1]?.declined_reason).toBeTruthy();
  });

  it('counts every fetch against the run, by number and by size', async () => {
    const store = new MemoryToolArtifacts();
    const fetch = resultFetchTool(store);
    const row = await store.put({
      run_id: 'run_a',
      thread_id: null,
      notebook_id: null,
      call_id: 'c',
      tool: 'big',
      kind: 'text',
      size: 100_000,
      content: 'x'.repeat(100_000),
    });
    for (let i = 0; i < FETCH_BUDGET.fetches; i++) {
      // 6,000 characters each: the character budget runs out first.
      if (i * FETCH_MAX_CHARS + FETCH_MAX_CHARS > FETCH_BUDGET.chars) {
        await expect(fetch.execute({ id: row.id }, ctx('run_a'))).rejects.toMatchObject({
          code: 'offload.budget',
        });
        break;
      }
      await expect(fetch.execute({ id: row.id }, ctx('run_a'))).resolves.toMatchObject({
        returned: FETCH_MAX_CHARS,
      });
    }
    // Another run has its own budget.
    const other = await store.put({ ...row, run_id: 'run_b' });
    await expect(fetch.execute({ id: other.id, length: 10 }, ctx('run_b'))).resolves.toMatchObject({
      returned: 10,
    });
  });

  it('refuses a result of another run or another notebook, and says the same for one that is not there', async () => {
    const store = new MemoryToolArtifacts();
    const fetch = resultFetchTool(store);
    const mine = await store.put({
      run_id: 'run_a',
      thread_id: 'thr_1',
      notebook_id: 'nbk_private',
      call_id: 'c',
      tool: 'big',
      kind: 'text',
      size: 10,
      content: 'secret data',
    });
    await expect(fetch.execute({ id: mine.id }, ctx('run_a', 'nbk_private'))).resolves.toMatchObject({
      text: 'secret data',
    });
    // The same run, asked from another notebook.
    await expect(fetch.execute({ id: mine.id }, ctx('run_a', 'nbk_other'))).rejects.toMatchObject({
      code: 'offload.not_available',
    });
    await expect(fetch.execute({ id: mine.id }, ctx('run_a', null))).rejects.toMatchObject({
      code: 'offload.not_available',
    });
    // Another run in the same notebook.
    await expect(fetch.execute({ id: mine.id }, ctx('run_b', 'nbk_private'))).rejects.toMatchObject({
      code: 'offload.not_available',
    });
    // No run at all.
    await expect(fetch.execute({ id: mine.id }, ctx(undefined, 'nbk_private'))).rejects.toMatchObject({
      code: 'offload.not_available',
    });
    // An id that was never stored.
    await expect(fetch.execute({ id: 'rla_nope' }, ctx('run_a', 'nbk_private'))).rejects.toMatchObject({
      code: 'offload.not_available',
    });
  });

  it('puts the notebook in the resource, so a grant for one notebook is not good for another', () => {
    const fetch = resultFetchTool(new MemoryToolArtifacts());
    expect(fetch.resource({ id: 'rla_1' }, { notebookId: 'nbk_a' })).toBe('result:nbk_a/rla_1');
    expect(fetch.resource({ id: 'rla_1' })).toBe('result:none/rla_1');
  });
});
