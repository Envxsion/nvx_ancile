/**
 * ------------------------------------------------------------------
 *  Title    |  compose: the checker, the normaliser and the shapes a model writes first
 *  Ref      |  roadmap DI1, GU1 (CMP1)
 *  ID       |  contracts tests
 * ------------------------------------------------------------------
 *  Purpose  |  Prove a card of building blocks is drawn, not refused,
 *           |  when the model writes it the way models write it, and
 *           |  that every safety line still holds.
 * ------------------------------------------------------------------
 */

import { describe, expect, it } from 'vitest';
import {
  AVAILABLE_SURFACE_KINDS,
  COMPOSE_INFO,
  COMPOSE_LIMITS,
  COMPOSE_TYPES,
  type ComposeBlock,
  type ComposeSpec,
  checkSurface,
  composeActions,
  composeText,
  lowerSurface,
  normaliseSurfaceCall,
  SURFACE_CATALOG,
  surfaceGuide,
  surfaceIndex,
  surfaceLine,
  surfaceText,
} from '../src';
import { normaliseCompose } from '../src/surface-kinds/compose';
import { a2uiProblems } from './a2ui-schema';

const check = (spec: unknown, ctx = {}) => {
  const n = normaliseSurfaceCall({ kind: 'compose', spec });
  return checkSurface(n.call, ctx);
};
const ok = (spec: unknown, ctx = {}): ComposeSpec => {
  const c = check(spec, ctx);
  if (!c.ok) throw new Error(c.problems.map((p) => p.message).join('; '));
  return c.call.spec as ComposeSpec;
};
const flat = (bs: ComposeBlock[] | undefined): ComposeBlock[] =>
  (bs ?? []).flatMap((b) => [
    b,
    ...flat(b.children),
    ...((b.tabs as { children: ComposeBlock[] }[] | undefined) ?? []).flatMap((t) => flat(t.children)),
    ...((b.items as { children?: ComposeBlock[] }[] | undefined) ?? []).flatMap((t) => flat(t.children)),
  ]);

describe('compose in the catalogue', () => {
  it('is a drawn kind with a guide, an index line and an example that passes', () => {
    expect(AVAILABLE_SURFACE_KINDS).toContain('compose');
    expect(surfaceIndex()).toContain('compose {');
    expect(surfaceGuide('compose')).toContain('Example:');
    const e = COMPOSE_INFO.example as { kind: string; spec: Record<string, unknown> };
    expect(checkSurface(e).ok).toBe(true);
    // The use line says: only when no pre-made kind fits, then freely.
    expect(SURFACE_CATALOG.compose.use).toMatch(/ONLY when no kind above fits/);
    expect(SURFACE_CATALOG.compose.use).toMatch(/freely/);
  });

  it('names every block type in its guide', () => {
    for (const t of COMPOSE_TYPES) expect(COMPOSE_INFO.guide, t).toContain(t);
  });
});

describe('shapes a model writes on its first try', () => {
  it('reads HTML-ish names, a bare string and items for children', () => {
    const s = ok({
      title: 'Weekend',
      content: [
        { type: 'h2', text: 'Plan' },
        { type: 'div', items: ['Land at 3 pm', { type: 'p', content: 'Dinner at 8' }] },
        { type: 'ul', items: ['Passport', 'Charger'] },
        { type: 'hr' },
      ],
    });
    expect(s.title).toBe('Weekend');
    const types = flat(s.blocks).map((b) => b.type);
    expect(types).toEqual(['heading', 'stack', 'text', 'text', 'list', 'divider']);
    expect(s.blocks[0]?.level).toBe(2);
  });

  it('reads A2UI basic names and a child or an explicit list', () => {
    const s = ok({
      components: [
        {
          component: 'Column',
          children: {
            explicitList: [
              { component: 'Text', text: 'Hello' },
              { component: 'Card', child: { component: 'Text', text: 'Inside' } },
              { component: 'Button', text: 'Go' },
              { component: 'CheckBox', label: 'Remember me' },
              { component: 'TextField', label: 'Your name' },
              { component: 'Slider', label: 'Hours', min: 0, max: 8, value: 2 },
              { component: 'ChoicePicker', label: 'Seat', options: ['Aisle', 'Window'] },
            ],
          },
        },
      ],
    });
    expect(flat(s.blocks).map((b) => b.type)).toEqual([
      'stack',
      'text',
      'card',
      'text',
      'button',
      'toggle',
      'input',
      'slider',
      'select',
    ]);
    const sel = flat(s.blocks).find((b) => b.type === 'select');
    expect(sel?.options).toEqual([
      { value: 'Aisle', label: 'Aisle' },
      { value: 'Window', label: 'Window' },
    ]);
  });

  it('reads a blocks list that is one block, a string, or called sections', () => {
    expect(ok({ sections: ['one', 'two'] }).blocks).toHaveLength(2);
    expect(ok({ type: 'card', title: 'Solo', children: ['hello'] }).blocks[0]?.type).toBe('card');
  });

  it('fills a block from data with from', () => {
    const s = ok({
      title: 'Pack',
      data: { pack: ['Passport', 'Charger', 'Socks'] },
      blocks: [{ type: 'checklist', from: 'pack' }],
    });
    const c = s.blocks[0] as ComposeBlock;
    expect((c.items as { text: string }[]).map((i) => i.text)).toEqual(['Passport', 'Charger', 'Socks']);
    expect(JSON.stringify(s)).not.toContain('"data"');
  });

  it('reads a chart from the three ways models give points', () => {
    for (const data of [
      [3, 5, 4],
      [
        ['Mon', 3],
        ['Tue', 5],
      ],
      [
        { label: 'a', value: 2 },
        { name: 'b', y: 7 },
      ],
    ]) {
      const c = ok({ blocks: [{ type: 'barchart', values: data }] }).blocks[0] as ComposeBlock;
      expect(c.type).toBe('chart');
      expect((c.data as unknown[]).length).toBeGreaterThanOrEqual(2);
    }
    expect(ok({ blocks: [{ type: 'linechart', data: [1, 2, 3] }] }).blocks[0]?.mark).toBe('line');
  });

  it('reads a table of objects, a kv from an object and a timeline of strings', () => {
    const s = ok({
      blocks: [
        {
          type: 'table',
          rows: [
            { city: 'Lisbon', price: '£184' },
            { city: 'Porto', price: '£160' },
          ],
        },
        { type: 'kv', items: { Flights: '£184', Hotel: '£210' } },
        { type: 'timeline', steps: ['Land', 'Eat', 'Sleep'] },
      ],
    });
    expect(s.blocks[0]?.columns).toEqual(['city', 'price']);
    expect(((s.blocks[1] as ComposeBlock).items as { label: string }[]).map((i) => i.label)).toEqual([
      'Flights',
      'Hotel',
    ]);
    expect(s.blocks[2]?.steps as unknown[]).toHaveLength(3);
  });

  it('normaliseCompose notes what it read differently', () => {
    const notes: string[] = [];
    normaliseCompose({ components: [{ type: 'div', children: [] }] }, notes);
    expect(notes.join(' ')).toMatch(/div read as stack/);
  });
});

describe('text is text, and a problem is drawn as text with its reason', () => {
  it('takes Markdown and HTML off words and keeps what they wrapped', () => {
    const s = ok({ blocks: [{ type: 'text', text: '**Bold** <b>move</b> [link](http://x.test) `code`' }] });
    expect(s.blocks[0]?.text).toBe('Bold move link code');
  });

  it('an unknown block becomes a line saying so, and the rest still draws', () => {
    const s = ok({ blocks: [{ type: 'hologram' }, { type: 'text', text: 'Still here' }] });
    expect(s.blocks[0]).toMatchObject({ type: 'text', problem: true });
    expect(String(s.blocks[0]?.text)).toMatch(/Not drawn: "hologram" is not a block/);
    expect(s.blocks[1]?.text).toBe('Still here');
  });

  it('refuses only when nothing at all can be drawn', () => {
    const c = check({ blocks: [{ type: 'hologram' }] });
    expect(c.ok).toBe(false);
    if (!c.ok) expect(c.problems[0]?.code).toBe('compose_empty');
    expect(check({ blocks: [] }).ok).toBe(false);
    expect(check({}).ok).toBe(false);
  });

  it('a refusal says why each block could not be drawn, so the model can mend that card', () => {
    const c = check({ blocks: [{ type: 'hologram' }, { type: 'laser' }] });
    expect(c.ok).toBe(false);
    const said = c.ok ? '' : String(c.problems[0]?.message);
    expect(said).toMatch(/^Nothing in this card could be drawn: "hologram" is not a block/);
    expect(said).toMatch(/"laser" is not a block/);
    expect(said).not.toMatch(/Not drawn:/);
    expect(said).toMatch(/Fix those blocks and send the card again/);
    // With no block to name (nothing sent at all), the example stays.
    const none = check({ blocks: [] });
    expect(none.ok ? '' : String(none.problems[0]?.message)).toMatch(/Send blocks like/);
  });

  it('a link is http or https only, and a script address is dropped', () => {
    const s = ok({
      blocks: [
        { type: 'text', text: 'a', href: 'javascript:alert(1)' },
        { type: 'text', text: 'b', href: 'https://example.test/x' },
        { type: 'button', label: 'Open', href: 'data:text/html,<script>' },
        { type: 'image', src: 'javascript:alert(1)', alt: 'bad' },
        { type: 'text', text: 'keep' },
      ],
    });
    expect(s.blocks[0]?.href).toBeUndefined();
    expect(s.blocks[1]?.href).toBe('https://example.test/x');
    // A button with an unsafe address has nothing else to do, so it sends.
    expect(s.blocks[2]).toMatchObject({ type: 'button', send: true });
    expect(s.blocks[3]).toMatchObject({ type: 'text', problem: true });
  });

  it('refuses a secret-like field and a gate-like button, as text', () => {
    const s = ok({
      blocks: [
        { type: 'input', label: 'Your password' },
        { type: 'input', id: 'api_key', label: 'Key' },
        { type: 'button', label: 'Approve and allow' },
        { type: 'input', label: 'Nickname' },
      ],
    });
    expect(s.blocks.slice(0, 3).every((b) => b.type === 'text' && b.problem === true)).toBe(true);
    expect(String(s.blocks[0]?.text)).toMatch(/never asks for a secret/);
    expect(String(s.blocks[2]?.text)).toMatch(/permission gate/);
    expect(s.blocks[3]?.type).toBe('input');
  });

  it('steers the person’s own spend, usage, runs and cache to the data kinds with one sentence', () => {
    for (const title of [
      'My spend by model',
      'Token usage this week',
      'Your usage',
      'Recent runs',
      'Cache hit rate',
    ]) {
      const c = check({
        blocks: [
          { type: 'heading', text: title },
          { type: 'text', text: 'x' },
        ],
      });
      expect(c.ok, title).toBe(false);
      if (!c.ok) expect(c.problems[0]?.message).toMatch(/views, so compose never carries those numbers/);
    }
    // Everyday money and numbers are fine.
    expect(check({ blocks: [{ type: 'stat', label: 'Flights', value: '£184' }] }).ok).toBe(true);
    expect(
      check({
        blocks: [
          { type: 'heading', text: 'Cost of the trip' },
          { type: 'text', text: 'ok' },
        ],
      }).ok,
    ).toBe(true);
  });

  it('a button names a registry action only when it exists, and never on a tainted card', () => {
    const actions = { has: (id: string) => id === 'theme.night', destructive: () => false };
    const spec = {
      blocks: [
        { type: 'button', label: 'Go night', action: 'theme.night' },
        { type: 'button', label: 'Nope', action: 'rm.everything' },
      ],
    };
    const s = ok(spec, { actions });
    expect(s.blocks[0]).toMatchObject({ type: 'button', action: 'theme.night' });
    expect(s.blocks[1]).toMatchObject({ type: 'text', problem: true });
    const t = ok({ blocks: [...spec.blocks, { type: 'text', text: 'hi' }] }, { actions, tainted: true });
    expect(t.blocks[0]).toMatchObject({ type: 'text', problem: true });
    expect(composeActions(s as unknown as Record<string, unknown>)).toEqual([
      { id: s.blocks[0]?.id, label: 'Go night', action: 'theme.night' },
    ]);
  });
});

describe('caps stop a runaway, not a rich card', () => {
  it('draws a big card of 300 blocks', () => {
    const blocks = Array.from({ length: 300 }, (_, i) => ({ type: 'text', text: `Line ${i}` }));
    expect(flat(ok({ blocks }).blocks)).toHaveLength(300);
  });

  it('cuts blocks past the cap and nests past the depth cap as text', () => {
    let deep: unknown = { type: 'text', text: 'bottom' };
    for (let i = 0; i < 14; i++) deep = { type: 'stack', children: [deep] };
    const s = ok({ blocks: [deep] });
    expect(flat(s.blocks).some((b) => b.problem === true && /nested more than/.test(String(b.text)))).toBe(
      true,
    );
    const many = Array.from({ length: COMPOSE_LIMITS.blocks + 50 }, () => ({ type: 'text', text: 'x' }));
    expect(ok({ blocks: many }).blocks.length).toBeLessThanOrEqual(COMPOSE_LIMITS.blocks);
  });

  it('refuses a spec over its byte cap with a way to cut it', () => {
    const big = Array.from({ length: 40 }, () => ({ type: 'text', text: 'y'.repeat(3900) }));
    const c = check({ blocks: big });
    expect(c.ok).toBe(false);
    if (!c.ok) expect(c.problems[0]?.code).toBe('compose_too_big');
  });
});

describe('what is kept', () => {
  it('gives every interactive block an id, once', () => {
    const s = ok({
      blocks: [
        { type: 'toggle', label: 'A', id: 'x' },
        { type: 'toggle', label: 'B', id: 'x' },
        { type: 'checklist', items: ['a', 'b'] },
      ],
    });
    const ids = flat(s.blocks)
      .map((b) => b.id)
      .filter(Boolean);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('a check of a stored spec is the same again', () => {
    const first = ok(COMPOSE_INFO.example?.spec);
    const again = checkSurface({ kind: 'compose', spec: first });
    expect(again.ok).toBe(true);
    if (again.ok) expect(again.call.spec).toEqual(first);
  });

  it('has a text form, a history line and a lowering to A2UI basic', () => {
    const s = ok(COMPOSE_INFO.example?.spec);
    const t = composeText(s);
    expect(t).toContain('Weekend in Lisbon');
    expect(t).toContain('[ ] Passport');
    expect(surfaceLine({ kind: 'compose', spec: s })).toMatch(/^Card: Weekend in Lisbon \(\d+ blocks\)/);
    expect(surfaceText({ kind: 'compose', spec: s })).toBe(t);
    const msgs = lowerSurface({
      id: 'sf_aaaaaaaaaaaaaaaa',
      kind: 'compose',
      spec: s as never,
      status: 'shown',
      answer: null,
    });
    const comps = (msgs[0] as unknown as { createSurface: { components: { component: string }[] } })
      .createSurface.components;
    const names = new Set(comps.map((c) => c.component));
    for (const n of ['Column', 'Text', 'Tabs', 'CheckBox', 'Button']) expect(names.has(n), n).toBe(true);
    // A progress block has no basic component, so its words are written instead.
    expect(JSON.stringify(comps)).toContain('Packed: 38%');
  });
});

describe('Cards in answers (the setting)', () => {
  it('is a row at the end of the registry, in Answers, defaulting to both', async () => {
    const { REGISTRY, entryById, PREF_DEFAULTS } = await import('../src');
    const row = entryById('reading.surfaceCards');
    expect(row?.section).toBe('Answers');
    // The two card rows sit together, last in Answers: Cards in answers, then Live canvas in answers beside it (CMP1b).
    // (26 Nov: rows of other groups, such as the web search ones in Privacy, may come after them in the registry.)
    const at = REGISTRY.findIndex((e) => e.id === 'reading.surfaceCards');
    expect(REGISTRY[at + 1]?.id).toBe('reading.liveCanvas');
    const answers = REGISTRY.filter((e) => e.group === row?.group && e.section === 'Answers');
    expect(answers.at(-1)?.id).toBe('reading.liveCanvas');
    expect((PREF_DEFAULTS as { reading: { surfaceCards: string } }).reading.surfaceCards).toBe('both');
    const control = row?.control as unknown as { options: { value: string }[] };
    const opts = control.options.map((o) => o.value);
    expect(opts).toEqual(['both', 'premade', 'custom']);
  });

  it('Live canvas in answers is a plain toggle in Answers, on by default, with help a person can read', async () => {
    const { entryById, PREF_DEFAULTS, DEFAULT_PREFERENCES, asLiveCanvas } = await import('../src');
    const row = entryById('reading.liveCanvas');
    expect(row).toMatchObject({
      section: 'Answers',
      label: 'Live canvas in answers',
      pref: 'reading.liveCanvas',
      control: { kind: 'toggle' },
      default: true,
    });
    expect((PREF_DEFAULTS as { reading: { liveCanvas: boolean } }).reading.liveCanvas).toBe(true);
    expect(DEFAULT_PREFERENCES.reading.liveCanvas).toBe(true);
    // Sentence case, British, no em dash, no hype.
    expect(`${row?.line} ${row?.help}`).not.toMatch(/\u2014|!|\bamazing\b|\bpowerful\b/);
    expect(row?.help).toMatch(/Off:/);
    expect(asLiveCanvas(undefined)).toBe(true);
    expect(asLiveCanvas(false)).toBe(false);
    expect(asLiveCanvas('no')).toBe(true);
  });

  it('the index and the description follow the mode, and an unknown word reads as both', async () => {
    const { asCardsMode, surfaceIndex, surfaceToolDescription } = await import('../src');
    expect(surfaceIndex([], 'premade')).not.toContain('compose {');
    expect(surfaceIndex([], 'both')).toContain('ONLY when no kind above fits');
    expect(surfaceIndex([], 'custom')).toContain('your default');
    expect(surfaceToolDescription('premade')).not.toContain('compose');
    expect(asCardsMode('premade')).toBe('premade');
    expect(asCardsMode('nonsense')).toBe('both');
    expect(asCardsMode(undefined)).toBe('both');
  });
});

describe('Copy as A2UI', () => {
  const EVERY = {
    title: 'Every block',
    blocks: [
      { type: 'heading', text: 'A heading' },
      { type: 'text', text: 'Words', href: 'https://example.com/x' },
      { type: 'list', items: ['one', 'two'], ordered: true },
      { type: 'quote', text: 'A quote', by: 'Someone' },
      { type: 'badge', text: 'Tag', tone: 'success' },
      { type: 'callout', tone: 'warn', title: 'Careful', text: 'Mind the step' },
      { type: 'stat', label: 'Flights', value: '£184', change: '-£22' },
      { type: 'progress', label: 'Packed', value: 3, max: 8 },
      { type: 'kv', items: [{ label: 'Hotel', value: '£210' }] },
      { type: 'image', src: 'https://example.com/a.jpg', alt: 'A tram' },
      { type: 'icon', name: 'check' },
      {
        type: 'chart',
        mark: 'bar',
        data: [
          { label: 'a', value: 1 },
          { label: 'b', value: 3 },
        ],
      },
      { type: 'timeline', steps: [{ title: 'First', state: 'done' }, { title: 'Second' }] },
      { type: 'table', columns: ['City', 'Price'], rows: [['Lisbon', '£184']] },
      { type: 'divider' },
      { type: 'card', title: 'A card', children: [{ type: 'text', text: 'Inside' }] },
      { type: 'grid', children: [{ type: 'text', text: 'In a grid' }] },
      { type: 'tabs', tabs: [{ label: 'One', children: [{ type: 'text', text: 'Tab one' }] }] },
      { type: 'accordion', items: [{ title: 'Fold', children: [{ type: 'text', text: 'Inside' }] }] },
      { type: 'checklist', id: 'pack', title: 'Pack', items: [{ text: 'Passport' }, { text: 'Charger' }] },
      { type: 'tickgrid', id: 'h', rows: ['Walk'], cols: ['M', 'T'] },
      { type: 'toggle', id: 'bag', label: 'Checked bag' },
      { type: 'input', id: 'note', label: 'A note', long: true },
      {
        type: 'select',
        id: 'seat',
        label: 'Seat',
        options: [
          { value: 'a', label: 'Aisle' },
          { value: 'w', label: 'Window' },
        ],
      },
      { type: 'slider', id: 'hrs', label: 'Hours', min: 0, max: 8, value: 2 },
      { type: 'button', label: 'Send it back' },
    ],
  };

  it('writes every block as valid A2UI 1.0 against the pinned basic catalogue, and every child exists', () => {
    const spec = ok(EVERY);
    const msgs = lowerSurface({
      id: 'sf_0123456789abcdef',
      kind: 'compose',
      spec: spec as never,
      status: 'shown',
      answer: null,
    });
    for (const m of msgs) expect(a2uiProblems(m)).toEqual([]);
    const first = msgs[0] as {
      createSurface: {
        components: { id: string; child?: string; children?: string[]; tabs?: { child: string }[] }[];
      };
    };
    const comps = first.createSurface.components;
    const ids = new Set(comps.map((c) => c.id));
    expect(ids.size).toBe(comps.length);
    for (const c of comps) {
      for (const k of [c.child, ...(c.children ?? []), ...(c.tabs ?? []).map((t) => t.child)])
        if (k) expect(ids.has(k), `${c.id} -> ${k}`).toBe(true);
    }
    expect(comps[0]?.id).toBe('root');
  });
});
