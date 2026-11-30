/**
 * RF1a in a real turn (the harness's conductor, a scripted fake model, a fake decider):
 * - the same failure through different calls gets one redirect, the person sees it, the turn goes on, and the
 *   answer's Why records it;
 * - a new notebook thread starts without the tools its notebook leaves out, keeps that list for its later turns
 *   (the cached start holds), find_tools finds a left-out tool, and loading it brings it back.
 */
import type { DecisionRequest, Message, Part } from '@nvx/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { DecisionResult } from '../../src/decisions/router';
import { emptyLean } from '../../src/efficiency/lean';
import { LeanContext } from '../../src/efficiency/lean-context';
import { MemoryLeanStore } from '../../src/efficiency/store';
import { StuckCheck } from '../../src/efficiency/stuck-check';
import type { ModelRequest } from '../../src/gateway/types';
import { FIND_TOOLS, LOAD_TOOLS } from '../../src/tools/demand';
import { type Harness, harness } from '../support/harness';

vi.setConfig({ testTimeout: 20_000 });

let h: Harness;
afterEach(async () => h?.close());

const decider = (noul: number) => {
  const asked: DecisionRequest[] = [];
  return {
    asked,
    async decide(task: string, req: DecisionRequest): Promise<DecisionResult> {
      asked.push(req);
      return {
        ok: true,
        answers: { stuck: { type: 'noul', noul } },
        receipt: {
          route: 'cf_clef_flash',
          provider: 'cloudflare',
          model: 'clef-flash',
          task: task as 'stuck_check',
          input_tokens: 90,
          output_tokens: 1,
          cost_usd: 0,
          cost_basis: 'free',
          allowance: null,
          allowance_used: 0,
          estimated: false,
          at: new Date(0).toISOString(),
        },
        tried: [],
      };
    },
  };
};

const results = (m: Message) =>
  m.parts.filter((p): p is Extract<Part, { type: 'tool_result' }> => p.type === 'tool_result');

describe('the stuck check in a turn', () => {
  it('redirects once on the same failure through different calls, and the turn goes on', async () => {
    const d = decider(0.9);
    h = await harness({ efficiency: { stuck: new StuckCheck({ decider: d }) } });
    const t = await h.newThread();
    const reads = ['a', 'b', 'c', 'd', 'e'].map((f) => `fs_read {"path":"missing-${f}.md"}`).join('\n');
    const sent = await h.send(t, `/seq ${reads}`);
    expect((await h.settle(sent.run_id)).status).toBe('succeeded');
    const msg = (await h.repo.getMessage(sent.assistant_message_id)) as Message;
    const rs = results(msg);
    expect(rs).toHaveLength(5);
    expect(rs.every((r) => !r.ok)).toBe(true);
    // Asked once (at the third failure), acted at the fourth, never stopped: LB1 is for identical calls.
    expect(d.asked).toHaveLength(1);
    const redirected = rs.filter((r) => String(r.result).includes('Process check (automated)'));
    expect(redirected).toHaveLength(1);
    expect(
      String(msg.parts.filter((p) => p.type === 'text').map((p) => (p as { text: string }).text)),
    ).not.toMatch(/I stopped because/);
    const why = (msg.provenance as { efficiency?: { stuck?: { act: string; basis: string }[] } }).efficiency;
    expect(why?.stuck?.map((n) => [n.act, n.basis])).toEqual([['redirected', 'decider']]);
    const warned = (await h.eventsOf(sent.run_id)).filter(
      (e) => e.type === 'warning' && (e as { code?: string }).code === 'efficiency.redirect',
    );
    expect(warned).toHaveLength(1);
  });
});

describe('lean context in a turn', () => {
  const chatCalls = () =>
    h.provider.calls.filter((c) => c.req.tools?.length).map((c) => c.req as ModelRequest);
  const names = (r: ModelRequest) => (r.tools ?? []).map((t) => t.name);

  it('starts a new notebook thread without the left-out tool, keeps it out later, and find_tools finds it', async () => {
    const store = new MemoryLeanStore();
    await store.save('nbk_a', { ...emptyLean(), left_out: ['fs_delete'] });
    const lean = new LeanContext({
      store,
      tools: () => [],
      tierOf: async () => ({ tier: 'auto', private: false }),
    });
    h = await harness({ toolDemand: {}, efficiency: { lean } });
    const t = await h.newThread({ notebook_id: 'nbk_a' });
    const first = await h.send(t, '/seq find_tools {"query":"delete a file"}');
    await h.settle(first.run_id);
    const calls = chatCalls();
    const offered = names(calls[0] as ModelRequest);
    expect(offered).not.toContain('fs_delete');
    expect(offered).toEqual(expect.arrayContaining(['fs_read', FIND_TOOLS, LOAD_TOOLS]));
    const msg = (await h.repo.getMessage(first.assistant_message_id)) as Message;
    const found = results(msg)[0]?.result as { tools?: { name: string }[] };
    expect(found.tools?.map((x) => x.name)).toContain('fs_delete');
    expect((msg.provenance as { efficiency?: { left_out?: string[] } }).efficiency?.left_out).toEqual([
      'fs_delete',
    ]);
    // A later turn of the same thread keeps the same tools block.
    const n = calls.length;
    const second = await h.send(t, '/say again', { parent_id: first.assistant_message_id });
    await h.settle(second.run_id);
    const later = chatCalls().slice(n);
    expect(later.length).toBeGreaterThan(0);
    expect(names(later[0] as ModelRequest)).toEqual(offered);
    // Loading it brings it back: new threads carry it again.
    const third = await h.send(t, `/seq ${LOAD_TOOLS} {"names":["fs_delete"]}`, {
      parent_id: second.assistant_message_id,
    });
    await h.settle(third.run_id);
    expect((await store.state('nbk_a')).left_out).toEqual([]);
  });

  it('a thread outside a notebook, or a thread already under way, is never changed', async () => {
    const store = new MemoryLeanStore();
    await store.save('nbk_a', { ...emptyLean(), left_out: ['fs_delete'] });
    const lean = new LeanContext({
      store,
      tools: () => [],
      tierOf: async () => ({ tier: 'auto', private: false }),
    });
    h = await harness({ toolDemand: {}, efficiency: { lean } });
    const t = await h.newThread();
    const a = await h.send(t, '/say hi');
    await h.settle(a.run_id);
    expect(names(chatCalls()[0] as ModelRequest)).toContain('fs_delete');
  });
});
