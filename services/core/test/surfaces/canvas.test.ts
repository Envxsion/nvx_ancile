// biome-ignore-all lint/correctness/noUnsafeOptionalChaining: results are read as `(x?.result as T).field` after a length check
/**
 * ------------------------------------------------------------------
 *  Title    |  CMP1b: a live canvas through a real turn, the gate and the setting
 *  Ref      |  roadmap DI1, GU1 · services/core/src/surfaces, wiring/cmp1.ts
 *  ID       |  core/test
 * ------------------------------------------------------------------
 *  Purpose  |  A model writes a page the way models write one on a
 *           |  first try: the call meets the real gate, Core checks it
 *           |  with no model call and keeps the page as data. A page
 *           |  that would be blank in a sandbox with no network is
 *           |  refused in one sentence. "Live canvas in answers" and
 *           |  "Cards in answers" reach the tool's description and
 *           |  what the tool will draw, and the stored switch builds
 *           |  the tool again.
 * ------------------------------------------------------------------
 */

import { type Message, type Part, type Surface, surfaceToolDescription } from '@nvx/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SurfaceService } from '../../src/surfaces/ask';
import { MemorySurfaceStore } from '../../src/surfaces/store';
import { surfaceTool } from '../../src/surfaces/tool';
import { wireCards } from '../../src/wiring/cmp1';
import { type Harness, harness } from '../support/harness';

vi.setConfig({ testTimeout: 20_000 });

let h: Harness;
afterEach(async () => h?.close());

async function setup(cards: 'both' | 'premade' | 'custom' = 'both', canvas = true) {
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
  h = await harness({ extraTools: [surfaceTool(svc, undefined, cards, canvas)] });
  return { store, svc };
}

const resultsOf = async (messageId: string) =>
  ((await h.repo.getMessage(messageId)) as Message).parts.filter(
    (p): p is Extract<Part, { type: 'tool_result' }> => p.type === 'tool_result',
  );
const call = (c: unknown) => `/tool surface_emit ${JSON.stringify(c)}`;
const out = (r: Part | undefined) =>
  (r as Extract<Part, { type: 'tool_result' }>).result as {
    ok: boolean;
    surface_id?: string;
    read_as?: string[];
    what_to_do?: string;
    problems?: { code: string; message: string }[];
    guide?: string;
    index?: string;
  };

const PAGE =
  '<canvas id="c" width="320" height="200" style="width:100%"></canvas><script>const x=document.getElementById("c").getContext("2d");let a=0;(function f(){x.clearRect(0,0,320,200);x.strokeRect(100+Math.sin(a+=.03)*40,60,80,80);requestAnimationFrame(f)})()</script>';

/** What a model writes first: `name`, `code` in a fence, a height as a string. */
const FIRST_TRY = {
  kind: 'canvas',
  spec: { name: '3D Raspberry Pi', code: `\`\`\`html\n${PAGE}\n\`\`\``, height: '480px' },
};

describe('canvas in a real turn', () => {
  it('runs through the gate, reads the first try and keeps the page as data', async () => {
    const { store } = await setup();
    const t = await h.newThread();
    const sent = await h.send(t, call(FIRST_TRY));
    await h.settle(sent.run_id);
    const [r] = await resultsOf(sent.assistant_message_id);
    const o = out(r);
    expect(o.ok, JSON.stringify(o)).toBe(true);
    expect(o.read_as?.join(' ')).toMatch(/code read as html/);
    expect(o.what_to_do).toMatch(/Put this block on its own lines/);
    const kept = (await store.get(o.surface_id as string, 'ws_1')) as Surface;
    expect(kept).toMatchObject({ kind: 'canvas', source: 'model', status: 'shown', wait: false });
    expect(kept.spec).toEqual({ title: '3D Raspberry Pi', html: PAGE, height: 480 });
  });

  it('refuses a page that would be blank, once, with what to write instead; nothing is kept', async () => {
    const { store } = await setup();
    const t = await h.newThread();
    const page =
      '<div id=c></div><script src="https://cdn.jsdelivr.net/npm/three@0.160/build/three.min.js"></script>';
    const sent = await h.send(t, call({ kind: 'canvas', spec: { title: 'Pi', html: page } }));
    await h.settle(sent.run_id);
    const [r] = await resultsOf(sent.assistant_message_id);
    const o = out(r);
    expect(o.ok).toBe(false);
    expect(o.problems?.[0]?.code).toBe('canvas_external');
    expect(o.what_to_do).toMatch(/runs with no network, so it cannot load a script/);
    expect(o.what_to_do).toMatch(/draw with canvas, SVG or CSS 3D/);
    expect(o.guide).toContain('nothing loaded by address');
    expect(store.rows.size).toBe(0);
  });

  it('returns the guide for the kind with no spec', async () => {
    await setup();
    const t = await h.newThread();
    const a = await h.send(t, call({ kind: 'canvas' }));
    await h.settle(a.run_id);
    const [g] = await resultsOf(a.assistant_message_id);
    expect(out(g).guide).toMatch(/a live picture on a card/);
    expect(out(g).guide).toContain('Example:');
  });
});

describe('Live canvas in answers', () => {
  it('on: the tool describes it; off: the description leaves it out and the tool refuses it, saying what to do', async () => {
    const on = await setup('both', true);
    expect(surfaceTool(on.svc, undefined, 'both', true).description).toBe(
      surfaceToolDescription('both', true),
    );
    expect(surfaceTool(on.svc, undefined, 'both', true).description).toContain('canvas {title, html');
    await h?.close();
    await setup('both', false);
    const t = await h.newThread();
    const sent = await h.send(t, call(FIRST_TRY));
    await h.settle(sent.run_id);
    const [r] = await resultsOf(sent.assistant_message_id);
    expect(out(r).ok).toBe(false);
    expect(out(r).what_to_do).toMatch(/live canvas is turned off in Settings/);
    expect(out(r).what_to_do).toMatch(/compose/);
  });

  it('is not offered under Pre-made only, whatever the switch says', async () => {
    const { svc, store } = await setup('premade', true);
    expect(surfaceTool(svc, undefined, 'premade', true).description).not.toMatch(/canvas/);
    const t = await h.newThread();
    const sent = await h.send(t, call(FIRST_TRY));
    await h.settle(sent.run_id);
    const [r] = await resultsOf(sent.assistant_message_id);
    expect(out(r).ok).toBe(false);
    expect(out(r).what_to_do).toMatch(/Custom cards are turned off/);
    expect(store.rows.size).toBe(0);
  });

  it('is read where the tool is built: the stored switch builds the tool again for the next answer', async () => {
    const registered: { description: string }[] = [];
    let mode: unknown;
    let canvas: unknown;
    const { svc } = await setup();
    const cards = wireCards({
      sql: {} as never,
      tools: { register: (t: { description: string }) => void registered.push(t) } as never,
      make: (m, c) => surfaceTool(svc, undefined, m, c),
      read: async () => mode,
      readCanvas: async () => canvas,
      every: 0,
    });
    expect(registered.at(-1)?.description).toBe(surfaceToolDescription('both', true));
    canvas = false;
    await cards.refresh();
    expect(cards.canvas()).toBe(false);
    expect(registered.at(-1)?.description).toBe(surfaceToolDescription('both', false));
    expect(registered.at(-1)?.description).not.toMatch(/canvas/);
    const before = registered.length;
    await cards.refresh(); // nothing changed: nothing is built again
    expect(registered).toHaveLength(before);
    canvas = true;
    mode = 'custom';
    await cards.refresh();
    expect(registered.at(-1)?.description).toBe(surfaceToolDescription('custom', true));
    canvas = 'nonsense'; // an unreadable value reads as the default, on
    expect(await cards.refresh()).toBe('custom');
    expect(cards.canvas()).toBe(true);
    cards.stop();
  });

  it('reads both values from the one preferences document', async () => {
    const registered: { description: string }[] = [];
    let doc: unknown = { values: { 'reading.surfaceCards': 'both', 'reading.liveCanvas': false } };
    let reads = 0;
    // PgSettings asks its `sql` tag for one row, the preferences document.
    const sql = (async () => {
      reads++;
      return [{ value: doc }];
    }) as never;
    const { svc } = await setup();
    const cards = wireCards({
      sql,
      tools: { register: (t: { description: string }) => void registered.push(t) } as never,
      make: (m, c) => surfaceTool(svc, undefined, m, c),
      every: 0,
    });
    await new Promise((r) => setTimeout(r, 0)); // the first read, made at start
    expect(cards.canvas()).toBe(false);
    expect(registered.at(-1)?.description).not.toMatch(/canvas/);
    const before = reads;
    doc = { values: { 'reading.surfaceCards': 'custom', 'reading.liveCanvas': true } };
    expect(await cards.refresh()).toBe('custom');
    expect(reads - before, 'one read of the document for both values').toBe(1);
    expect(cards.canvas()).toBe(true);
    expect(registered.at(-1)?.description).toBe(surfaceToolDescription('custom', true));
    // A document with neither value (a fresh install) is both and on.
    doc = undefined;
    expect(await cards.refresh()).toBe('both');
    expect(cards.canvas()).toBe(true);
    cards.stop();
  });
});
