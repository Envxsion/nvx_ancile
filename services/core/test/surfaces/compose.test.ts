// biome-ignore-all lint/correctness/noUnsafeOptionalChaining: results are read as `(x?.result as T).field` after a length check
/**
 * ------------------------------------------------------------------
 *  Title    |  CMP1: compose through a real turn, the gate and the setting
 *  Ref      |  roadmap DI1, GU1 · services/core/src/surfaces, wiring/cmp1.ts
 *  ID       |  core/test
 * ------------------------------------------------------------------
 *  Purpose  |  A model lays out a card the way models write one on a
 *           |  first try: the call meets the real gate, Core cleans
 *           |  it with no model call and keeps the cleaned tree. A
 *           |  button that runs an action is decided at the gate on
 *           |  the registry action. "Cards in answers" reaches the
 *           |  tool's description and what the tool will draw.
 * ------------------------------------------------------------------
 */

import { type Message, type Part, type Surface, surfaceToolDescription } from '@nvx/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TaintLedger } from '../../src/permissions/taint';
import { SurfaceService } from '../../src/surfaces/ask';
import { MemorySurfaceStore } from '../../src/surfaces/store';
import { surfaceTool } from '../../src/surfaces/tool';
import { wireCards } from '../../src/wiring/cmp1';
import { gateIn } from '../redteam/harness';
import { type Harness, harness } from '../support/harness';

vi.setConfig({ testTimeout: 20_000 });

let h: Harness;
afterEach(async () => h?.close());

async function setup(cards: 'both' | 'premade' | 'custom' = 'both') {
  const store = new MemorySurfaceStore();
  const svc = new SurfaceService({
    store,
    workspaceId: 'ws_1',
    keepsLocal: async () => false,
    tier: async () => 'balanced',
    tainted: async () => false,
    openApproval: async () => false,
    resume: async () => true,
  });
  h = await harness({ extraTools: [surfaceTool(svc, undefined, cards)] });
  return { store, svc };
}

const resultsOf = async (messageId: string) =>
  ((await h.repo.getMessage(messageId)) as Message).parts.filter(
    (p): p is Extract<Part, { type: 'tool_result' }> => p.type === 'tool_result',
  );
const call = (c: unknown) => `/tool surface_emit ${JSON.stringify(c)}`;

/** The first thing a model would write: HTML-ish names, a bare string, `items`, a `from` into `data`. */
const FIRST_TRY = {
  kind: 'compose',
  spec: {
    title: 'Packing for Lisbon',
    data: { pack: ['Passport', 'Charger', 'Shoes'] },
    content: [
      { type: 'h2', text: 'Before you go' },
      { type: 'div', items: ['Three nights, mixed weather.'] },
      { type: 'checklist', from: 'pack' },
      { type: 'meter', label: 'Packed', value: 1, max: 3 },
      { type: 'button', label: 'Tell me what is missing' },
    ],
  },
};

describe('compose in a real turn', () => {
  it('runs through the gate, cleans the first try and keeps the tree the Cockpit draws', async () => {
    const { store } = await setup();
    const t = await h.newThread();
    const sent = await h.send(t, call(FIRST_TRY));
    await h.settle(sent.run_id);
    const [r] = await resultsOf(sent.assistant_message_id);
    const out = r?.result as { ok: boolean; surface_id: string; block: string; read_as?: string[] };
    expect(out.ok).toBe(true);
    expect(out.read_as?.join(' ')).toMatch(/h2 read as heading/);
    const kept = (await store.get(out.surface_id, 'ws_1')) as Surface;
    expect(kept).toMatchObject({ kind: 'compose', source: 'model', status: 'shown', wait: false });
    const blocks = (kept.spec as { blocks: { type: string }[] }).blocks;
    expect(blocks.map((b) => b.type)).toEqual(['heading', 'stack', 'checklist', 'progress', 'button']);
    // The data was filled into the checklist and is not kept beside it.
    expect(JSON.stringify(kept.spec)).not.toContain('"data"');
    expect((blocks[2] as unknown as { items: unknown[] }).items).toHaveLength(3);
  });

  it('returns the guide for the kind with no spec, naming the blocks and the limits', async () => {
    await setup();
    const t = await h.newThread();
    const a = await h.send(t, call({ kind: 'compose' }));
    await h.settle(a.run_id);
    const [g] = await resultsOf(a.assistant_message_id);
    const guide = (g?.result as { guide: string }).guide;
    for (const b of ['stack', 'tabs', 'stat', 'checklist', 'tickgrid', 'button']) expect(guide).toContain(b);
    expect(guide).toContain('Example:');
  });

  it('a block that cannot be drawn is a line saying why; the card is still kept', async () => {
    const { store } = await setup();
    const t = await h.newThread();
    const sent = await h.send(
      t,
      call({
        kind: 'compose',
        spec: {
          blocks: [
            { type: 'input', label: 'Your password' },
            { type: 'text', text: 'Still here' },
          ],
        },
      }),
    );
    await h.settle(sent.run_id);
    const [r] = await resultsOf(sent.assistant_message_id);
    const out = r?.result as { ok: boolean; surface_id: string };
    expect(out.ok).toBe(true);
    const blocks = ((await store.get(out.surface_id, 'ws_1')) as Surface).spec.blocks as {
      type: string;
      text: string;
    }[];
    expect(blocks[0]?.text).toMatch(/never asks for a secret/);
    expect(blocks[1]?.text).toBe('Still here');
  });

  it('sends the model to the data kinds for a person’s own spend, with one sentence, and keeps nothing', async () => {
    const { store } = await setup();
    const t = await h.newThread();
    const sent = await h.send(
      t,
      call({ kind: 'compose', spec: { title: 'My spend by model', blocks: [{ type: 'text', text: 'x' }] } }),
    );
    await h.settle(sent.run_id);
    const [r] = await resultsOf(sent.assistant_message_id);
    const out = r?.result as { ok: boolean; what_to_do: string };
    expect(out.ok).toBe(false);
    expect(out.what_to_do).toContain('views, so compose never carries those numbers');
    expect(store.rows.size).toBe(0);
  });
});

describe('Cards in answers', () => {
  it('both: compose is offered, only when no pre-made kind fits; pre-made only leaves it out; custom makes it the default', () => {
    expect(surfaceToolDescription('both')).toMatch(/compose \{[^}]*\}[^;]*ONLY when no kind above fits/);
    expect(surfaceToolDescription('premade')).not.toContain('compose');
    const custom = surfaceToolDescription('custom');
    expect(custom).toMatch(/your default/);
    expect(custom).not.toContain('ONLY when no kind above fits');
    expect(surfaceToolDescription()).toBe(surfaceToolDescription('both'));
  });

  it('the tool carries the mode in its description and holds to it', async () => {
    const { svc } = await setup('premade');
    const tool = surfaceTool(svc, undefined, 'premade');
    expect(tool.description).toBe(surfaceToolDescription('premade'));
    const t = await h.newThread();
    const sent = await h.send(t, call(FIRST_TRY));
    await h.settle(sent.run_id);
    const [r] = await resultsOf(sent.assistant_message_id);
    const out = r?.result as { ok: boolean; what_to_do: string };
    expect(out.ok).toBe(false);
    expect(out.what_to_do).toMatch(/Custom cards are turned off/);
  });

  it('is read where the tool is built: the stored choice builds the tool again for the next answer', async () => {
    const registered: { description: string }[] = [];
    let stored: unknown;
    const { svc } = await setup();
    const cards = wireCards({
      sql: {} as never,
      tools: { register: (t: { description: string }) => void registered.push(t) } as never,
      make: (mode) => surfaceTool(svc, undefined, mode),
      read: async () => stored,
      every: 0,
    });
    expect(registered.at(-1)?.description).toBe(surfaceToolDescription('both'));
    stored = 'premade';
    expect(await cards.refresh()).toBe('premade');
    expect(registered.at(-1)?.description).toBe(surfaceToolDescription('premade'));
    stored = 'custom';
    await cards.refresh();
    expect(registered.at(-1)?.description).toBe(surfaceToolDescription('custom'));
    const before = registered.length;
    await cards.refresh(); // nothing changed: nothing is built again
    expect(registered).toHaveLength(before);
    stored = 'nonsense';
    expect(await cards.refresh()).toBe('both');
    cards.stop();
  });
});

describe('a card’s button that runs an action', () => {
  it('is decided at the gate on the registry action, with the card’s run', async () => {
    const taint = new TaintLedger();
    const gate = await gateIn('balanced', { taint });
    const seen: Parameters<typeof gate.check>[0][] = [];
    const store = new MemorySurfaceStore();
    const svc = new SurfaceService({
      store,
      workspaceId: 'ws_1',
      keepsLocal: async () => false,
      tier: async () => 'balanced',
      tainted: async () => false,
      openApproval: async () => false,
      resume: async () => true,
      principal: { userId: 'u', principal: 'person:owner' },
      gate: {
        check: async (r) => {
          seen.push(r);
          return gate.check(r);
        },
      },
    });
    const s = await svc.store(
      {
        kind: 'compose',
        spec: {
          blocks: [
            { type: 'button', id: 'go', label: 'Start a new thread', action: 'new-thread' },
            { type: 'text', text: 'x' },
          ],
        },
      } as never,
      { threadId: 'thr_1', notebookId: null },
      { runId: 'run_1', callId: 'c1' },
      null,
    );
    const r = await svc.press(s.id, 'go');
    expect(r.action).toBe('new-thread');
    expect(['allow', 'ask', 'deny']).toContain(r.outcome);
    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatchObject({ tool: 'surface_press', runId: 'run_1' });
    // A button id that is not on the card is refused: nothing runs.
    await expect(svc.press(s.id, 'nothing')).rejects.toThrow();
    expect(seen).toHaveLength(1);
  });
});
