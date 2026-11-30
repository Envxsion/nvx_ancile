/**
 * RF1a: lean context. A tool unused in 10 prompts across 2 threads, or in 5 threads, is left out of new threads;
 * a risky tool needs three times that; work tools never are. Changes wait for the notebook to rest an hour.
 * Auto applies with Undo; Balanced and Manual propose; a private notebook always proposes. find_tools still
 * finds a left-out tool, and using it brings it back.
 */
import type { AutonomyTier } from '@nvx/contracts';
import { LEAN_RULES } from '@nvx/contracts';
import { describe, expect, it } from 'vitest';
import {
  actOn,
  atNewThread,
  candidates,
  emptyLean,
  enoughEvidence,
  foldEvidence,
  isProtected,
  type ToolEvidence,
} from '../../src/efficiency/lean';
import { LeanContext } from '../../src/efficiency/lean-context';
import { MemoryLeanStore } from '../../src/efficiency/store';
import { MemorySettings } from '../../src/settings';
import { demandTools, ToolDemand } from '../../src/tools/demand';
import { ToolRegistry, type ToolSpec } from '../../src/tools/registry';

const HOUR = 60 * 60_000;

const tool = (name: string, over: Partial<ToolSpec> = {}): ToolSpec => ({
  name,
  description: `The ${name} tool, which does one thing.`,
  inputSchema: { type: 'object', properties: { q: { type: 'string' } } },
  action: `tool.${name}`,
  tier: 'auto',
  destructive: false,
  readOnly: true,
  source: { kind: 'builtin' },
  resource: () => `x:${name}`,
  execute: async () => 'ok',
  ...over,
});

const ev = (prompts: number, threads: number, used = false): ToolEvidence => ({
  tool: 't',
  prompts,
  threads: Array.from({ length: threads }, (_, i) => `thr_${i}`),
  used,
});

describe('the evidence rule', () => {
  it('10 prompts across 2 threads, or 5 threads however short', () => {
    expect(enoughEvidence(ev(9, 2), false)).toBe(false);
    expect(enoughEvidence(ev(10, 1), false)).toBe(false);
    expect(enoughEvidence(ev(10, 2), false)).toBe(true);
    expect(enoughEvidence(ev(5, 5), false)).toBe(true);
    expect(enoughEvidence(ev(4, 4), false)).toBe(false);
  });

  it('a risky tool needs three times the evidence', () => {
    expect(enoughEvidence(ev(10, 2), true)).toBe(false);
    expect(enoughEvidence(ev(29, 6), true)).toBe(false);
    expect(enoughEvidence(ev(30, 6), true)).toBe(true);
    expect(enoughEvidence(ev(14, 14), true)).toBe(false);
    expect(enoughEvidence(ev(15, 15), true)).toBe(true);
  });

  it('a tool ever used here is never left out', () => {
    expect(enoughEvidence(ev(100, 16, true), false)).toBe(false);
  });

  it('work tools are protected, whatever the evidence', () => {
    for (const n of ['fs_read', 'fs_write', 'terminal_run', 'find_tools', 'load_tools', 'memory_search'])
      expect(isProtected(n)).toBe(true);
    const evidence = new Map([
      ['fs_write', { ...ev(50, 10), tool: 'fs_write' }],
      ['web_search', { ...ev(50, 10), tool: 'web_search' }],
    ]);
    expect(candidates([tool('fs_write'), tool('web_search')], evidence, emptyLean())).toEqual(['web_search']);
  });

  it('folds a prompt: offered and not used counts once per prompt, threads are distinct; used is for good', () => {
    let rows = new Map<string, ToolEvidence>();
    rows = foldEvidence(rows, { threadId: 'a', offered: ['x', 'y'], used: ['y'] });
    rows = foldEvidence(rows, { threadId: 'a', offered: ['x', 'y'], used: [] });
    rows = foldEvidence(rows, { threadId: 'b', offered: ['x', 'y'], used: [] });
    expect(rows.get('x')).toMatchObject({ prompts: 3, threads: ['a', 'b'], used: false });
    expect(rows.get('y')).toMatchObject({ prompts: 0, used: true });
  });
});

describe('when changes apply', () => {
  const specs = [tool('web_search'), tool('image_generate', { readOnly: false })];
  const enough = new Map([['web_search', { ...ev(12, 3), tool: 'web_search' }]]);

  it('Auto queues, and applies only once the notebook has rested an hour', () => {
    const t0 = 10 * HOUR;
    const warm = { ...emptyLean(), last_active_at: new Date(t0 - 10 * 60_000).toISOString() };
    const a = atNewThread(warm, { specs, evidence: enough, applies: true, now: t0 });
    expect(a.pending).toEqual(['web_search']);
    expect(a.left_out).toEqual([]);
    // Still warm 30 minutes later (another thread kept it busy).
    const b = atNewThread(a, { specs, evidence: enough, applies: true, now: t0 + 30 * 60_000 });
    expect(b.left_out).toEqual([]);
    // An hour after the last activity: it applies, with Undo.
    const c = atNewThread(b, {
      specs,
      evidence: enough,
      applies: true,
      now: t0 + 30 * 60_000 + LEAN_RULES.idleMs,
    });
    expect(c.left_out).toEqual(['web_search']);
    expect(c.pending).toEqual([]);
    expect(c.undo).not.toBeNull();
    // Undo gives it back and keeps it: it is not queued again by itself.
    const d = actOn(c, { action: 'undo' }, t0 + 2 * HOUR);
    expect(d.left_out).toEqual([]);
    expect(d.kept).toEqual(['web_search']);
    expect(atNewThread(d, { specs, evidence: enough, applies: true, now: t0 + 9 * HOUR }).pending).toEqual(
      [],
    );
  });

  it('Balanced and Manual (and a private notebook) propose; accepting queues it for the rest', () => {
    const a = atNewThread(emptyLean(), { specs, evidence: enough, applies: false, now: HOUR });
    expect(a.proposed).toEqual(['web_search']);
    expect(a.left_out).toEqual([]);
    const accepted = actOn(a, { action: 'accept' }, HOUR + 1);
    expect(accepted.pending).toEqual(['web_search']);
    const dismissed = actOn(a, { action: 'dismiss' }, HOUR + 1);
    expect(dismissed.kept).toEqual(['web_search']);
    expect(dismissed.proposed).toEqual([]);
  });

  it('give back puts a tool back in new threads, and it is not left out again by itself', () => {
    const s = { ...emptyLean(), left_out: ['web_search'] };
    const g = actOn(s, { action: 'give_back', tools: ['web_search'] }, 0);
    expect(g.left_out).toEqual([]);
    expect(g.kept).toEqual(['web_search']);
    expect(candidates(specs, enough, g)).toEqual([]);
    // Undo of a give-back leaves it out again.
    expect(actOn(g, { action: 'undo' }, 1).left_out).toEqual(['web_search']);
  });
});

describe('LeanContext (the conductor hook)', () => {
  const tierOf =
    (tier: AutonomyTier, priv = false) =>
    async () => ({ tier, private: priv });
  const specs = [tool('web_search'), tool('fs_read'), tool('image_generate', { readOnly: false })];

  async function seeded(tier: AutonomyTier, priv = false) {
    let now = 0;
    const store = new MemoryLeanStore();
    const saved: { subject: string; value: number }[] = [];
    const lean = new LeanContext({
      store,
      tools: () => specs,
      tierOf: tierOf(tier, priv),
      now: () => now,
      signals: { count: (s) => void saved.push({ subject: s.subject, value: Number(s.value) }) },
    });
    // Twelve prompts over three threads that never used web_search or image_generate.
    for (let i = 0; i < 12; i++)
      await lean.foldTurn({
        notebookId: 'nbk_a',
        threadId: `thr_${i % 3}`,
        offered: specs.map((t) => t.name),
        used: ['fs_read'],
      });
    return { lean, store, saved, at: (t: number) => (now = t) };
  }

  it('Auto: the next new thread after an hour starts without the tool, and the saving is a signal', async () => {
    const { lean, saved, at } = await seeded('auto');
    at(5 * 60_000);
    expect((await lean.forNewThread({ notebookId: 'nbk_a', threadId: 'thr_new', specs })).leftOut).toEqual(
      [],
    );
    at(5 * 60_000 + LEAN_RULES.idleMs);
    const out = await lean.forNewThread({ notebookId: 'nbk_a', threadId: 'thr_new2', specs });
    // image_generate changes things: it needs three times the evidence, so it stays.
    expect(out.leftOut).toEqual(['web_search']);
    expect(out.savedTokens).toBeGreaterThan(0);
    expect(saved).toEqual([{ subject: 'web_search', value: out.savedTokens }]);
    const view = await lean.view('nbk_a');
    expect(view.left_out.map((l) => l.name)).toEqual(['web_search']);
    expect(view.can_undo).toBe(true);
  });

  it('Balanced and Manual propose and leave every tool in', async () => {
    for (const tier of ['balanced', 'manual'] as const) {
      const { lean, at } = await seeded(tier);
      at(3 * LEAN_RULES.idleMs);
      expect((await lean.forNewThread({ notebookId: 'nbk_a', threadId: 'thr_new', specs })).leftOut).toEqual(
        [],
      );
      expect((await lean.view('nbk_a')).proposed.map((l) => l.name)).toEqual(['web_search']);
    }
  });

  it('a private notebook only proposes, even in Auto', async () => {
    const { lean, at } = await seeded('auto', true);
    at(3 * LEAN_RULES.idleMs);
    expect((await lean.forNewThread({ notebookId: 'nbk_a', threadId: 'thr_new', specs })).leftOut).toEqual(
      [],
    );
    expect((await lean.view('nbk_a')).proposed.map((l) => l.name)).toEqual(['web_search']);
  });

  it('using a left-out tool brings it back for new threads', async () => {
    const { lean, at } = await seeded('auto');
    at(2 * LEAN_RULES.idleMs);
    expect((await lean.forNewThread({ notebookId: 'nbk_a', threadId: 'thr_new', specs })).leftOut).toEqual([
      'web_search',
    ]);
    await lean.foldTurn({
      notebookId: 'nbk_a',
      threadId: 'thr_new',
      offered: ['fs_read'],
      used: ['web_search'],
    });
    at(5 * LEAN_RULES.idleMs);
    expect((await lean.forNewThread({ notebookId: 'nbk_a', threadId: 'thr_3', specs })).leftOut).toEqual([]);
  });

  it('nothing to undo is a 409 with words', async () => {
    const { lean } = await seeded('manual');
    await expect(lean.act('nbk_a', { action: 'undo' })).rejects.toMatchObject({
      code: 'efficiency.nothing_to_undo',
    });
  });
});

describe('find_tools still finds a left-out tool, and load_tools loads it', () => {
  it('in a thread that started without it', async () => {
    const registry = new ToolRegistry();
    registry.register(tool('web_search', { description: 'Search the web for pages.' }));
    registry.register(tool('fs_read'));
    const demand = new ToolDemand(new MemorySettings());
    const [find, load] = demandTools(registry, demand);
    const ctx = {
      idempotencyKey: 'k',
      signal: new AbortController().signal,
      runId: 'run_1',
      scope: { notebookId: 'nbk_a' },
    };
    // Below the cap and nothing left out: every tool is already offered.
    expect(await find?.execute({ query: 'search the web' }, ctx as never)).toMatchObject({ tools: [] });
    demand.setLeftOut('run_1', ['web_search']);
    const found = (await find?.execute({ query: 'search the web' }, ctx as never)) as {
      tools: { name: string }[];
    };
    expect(found.tools.map((t) => t.name)).toEqual(['web_search']);
    const listed = (await find?.execute({}, ctx as never)) as { connectors: { connector: string }[] };
    expect(listed.connectors.map((c) => c.connector)).toEqual(['built-in']);
    const loaded = (await load?.execute({ names: ['web_search'] }, ctx as never)) as {
      loaded: { name: string }[];
    };
    expect(loaded.loaded.map((l) => l.name)).toEqual(['web_search']);
    demand.forget('run_1');
    expect(demand.leftOutOf('run_1')).toEqual([]);
  });
});

describe('switched off', () => {
  it('leaves nothing out, and still counts what was offered', async () => {
    const store = new MemoryLeanStore();
    await store.save('nbk_a', { ...emptyLean(), left_out: ['web_search'] });
    const lean = new LeanContext({
      store,
      tools: () => [],
      tierOf: async () => ({ tier: 'auto', private: false }),
      enabled: async () => false,
    });
    const out = await lean.forNewThread({
      notebookId: 'nbk_a',
      threadId: 'thr_1',
      specs: [tool('web_search')],
    });
    expect(out.leftOut).toEqual([]);
    await lean.foldTurn({ notebookId: 'nbk_a', threadId: 'thr_1', offered: ['web_search'], used: [] });
    expect((await store.evidence('nbk_a')).get('web_search')?.prompts).toBe(1);
  });
});
