// biome-ignore-all lint/suspicious/noExplicitAny: the A2UI messages are read as plain JSON in these checks
// biome-ignore-all lint/suspicious/noTemplateCurlyInString: A2UI writes its placeholders as ${path} inside ordinary strings
/**
 * ------------------------------------------------------------------
 *  Title    |  XP7a items 2 and 4: A2UI from outside, read and checked
 *  Ref      |  roadmap XP7 · spec DI3 §1.3, §8
 *  ID       |  contracts/test
 * ------------------------------------------------------------------
 *  Purpose  |  A file or a tool result of A2UI 1.0 messages is parsed,
 *           |  split, counted against the caps, mapped or turned into
 *           |  text before anything draws it. The demo's sample files
 *           |  are held to A2UI's own pinned schemas, so what a
 *           |  person opens is valid A2UI and not only what we accept.
 * ------------------------------------------------------------------
 */

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { SURFACE_CATALOG_ID } from '../src/surface';
import { failedChecks, resolveText, resolveValue } from '../src/surface-a2ui-eval';
import {
  A2UI_IN_LIMITS,
  a2uiTextForm,
  checkInbound,
  fromOurCatalog,
  invalidFunctionCall,
  parseA2uiMessages,
  prepareInbound,
  splitSurfaces,
  WITHHELD_GATE,
  WITHHELD_SECRET,
} from '../src/surface-a2ui-in';
import { A2UI_BASIC_CATALOG_ID } from '../src/surface-basic';
import { SURFACE_CATALOG } from '../src/surface-catalog';
import { checkSurface } from '../src/surface-check';
import { type A2uiMessage, compileSurface } from '../src/surface-wire';
import { a2uiProblems, problemsAgainst } from './a2ui-schema';

const demo = (n: string) =>
  readFileSync(fileURLToPath(new URL(`../../../docs/demo/a2ui/${n}`, import.meta.url)), 'utf8');

const create = (
  components: object[],
  over: Record<string, unknown> = {},
  dataModel: object = {},
): A2uiMessage =>
  ({
    version: '1.0',
    createSurface: { surfaceId: 's1', catalogId: A2UI_BASIC_CATALOG_ID, components, dataModel, ...over },
  }) as A2uiMessage;

describe('the demo files', () => {
  for (const name of ['cards.a2ui.json', 'booking.a2ui.json', 'choices-lowered.a2ui.json']) {
    it(`${name}: every message is valid A2UI 1.0 against the pinned schemas, and is drawn natively`, () => {
      const parsed = parseA2uiMessages(demo(name));
      expect(parsed.ok).toBe(true);
      if (!parsed.ok) return;
      expect(parsed.ignored).toBe(0);
      for (const m of parsed.messages) expect(a2uiProblems(m)).toEqual([]);
      const [s] = prepareInbound(parsed.messages);
      expect(s?.check.mode).toBe('basic');
      expect(s?.check.notDrawn).toEqual([]);
      expect(s?.text.length).toBeGreaterThan(10);
    });
  }
});

describe('reading a file', () => {
  const one = create([{ id: 'root', component: 'Text', text: 'hi' }]);
  it('takes an array, one message, { messages } and JSON Lines', () => {
    for (const text of [
      JSON.stringify([one]),
      JSON.stringify(one),
      JSON.stringify({ messages: [one] }),
      `${JSON.stringify(one)}\n${JSON.stringify(one)}\n`,
    ]) {
      const p = parseA2uiMessages(text);
      expect(p.ok).toBe(true);
    }
  });
  it('says what is wrong, in a sentence, for a file that is not A2UI', () => {
    for (const bad of [
      '',
      'not json at all {',
      JSON.stringify({ hello: 'world' }),
      JSON.stringify([{ version: '0.9', createSurface: { surfaceId: 'a' } }]),
    ]) {
      const p = parseA2uiMessages(bad);
      expect(p.ok).toBe(false);
      if (!p.ok) expect(p.why).toMatch(/\./);
    }
  });
  it('refuses a file over the byte cap and a list over the message cap, without reading it', () => {
    expect(parseA2uiMessages('x'.repeat(A2UI_IN_LIMITS.bytes + 1)).ok).toBe(false);
    expect(
      parseA2uiMessages(JSON.stringify(Array.from({ length: A2UI_IN_LIMITS.messages + 1 }, () => one))).ok,
    ).toBe(false);
  });
  it('counts messages it does not know as ignored and keeps the rest', () => {
    const p = parseA2uiMessages(JSON.stringify([one, { version: '1.0', whatever: {} }, 5]));
    expect(p.ok && p.ignored).toBe(2);
  });
  it('follows creates and deletes: a surface deleted at the end is not kept', () => {
    const a = create([{ id: 'root', component: 'Text', text: 'a' }]);
    const b = { ...create([{ id: 'root', component: 'Text', text: 'b' }]) } as A2uiMessage;
    (b as { createSurface: { surfaceId: string } }).createSurface.surfaceId = 's2';
    const del = { version: '1.0', deleteSurface: { surfaceId: 's1' } } as A2uiMessage;
    expect(splitSurfaces([a, b, del]).map((s) => s.surfaceId)).toEqual(['s2']);
  });
});

describe('the caps and the refusals', () => {
  const text = (id: string, t: string) => ({ id, component: 'Text', text: t });
  it('draws a plain surface with the basic renderer', () => {
    const c = checkInbound([
      create([{ id: 'root', component: 'Column', children: ['t'] }, text('t', 'hello')]),
    ]);
    expect(c).toMatchObject({ mode: 'basic', why: null, notDrawn: [] });
  });
  it('shows a surface with no root, or over the component cap, as text with a reason', () => {
    expect(checkInbound([create([text('a', 'x')])]).mode).toBe('text');
    const many = Array.from({ length: A2UI_IN_LIMITS.components + 1 }, (_, i) =>
      text(i === 0 ? 'root' : `t${i}`, 'x'),
    );
    const c = checkInbound([create(many)]);
    expect(c.mode).toBe('text');
    expect(c.why).toMatch(/larger than/);
  });
  it('shows a surface nested past the depth cap as text, and one that loops without hanging', () => {
    const deep = Array.from({ length: A2UI_IN_LIMITS.depth + 3 }, (_, i) => ({
      id: i === 0 ? 'root' : `n${i}`,
      component: 'Column',
      children: [`n${i + 1}`],
    }));
    expect(checkInbound([create(deep)]).why).toMatch(/nests deeper/);
    const loop = [
      { id: 'root', component: 'Column', children: ['b'] },
      { id: 'b', component: 'Column', children: ['root'] },
    ];
    expect(checkInbound([create(loop)]).mode).toBe('text');
  });
  it('shows a surface with too much data as text', () => {
    const big = { blob: 'x'.repeat(A2UI_IN_LIMITS.dataBytes + 10) };
    expect(checkInbound([create([text('root', 'x')], {}, big)]).why).toMatch(/more data/);
  });
  it('names the components it does not draw, so the renderer can say so once', () => {
    const c = checkInbound([
      create([
        { id: 'root', component: 'Column', children: ['v', 't'] },
        { id: 'v', component: 'Video', url: 'x' },
        text('t', 'hi'),
      ]),
    ]);
    expect(c.mode).toBe('basic');
    expect(c.notDrawn).toEqual(['Video']);
  });
  it('holds back a field that asks for a secret, as the checker does for a model, and draws the rest', () => {
    for (const field of [
      { id: 'f', component: 'TextField', label: 'Your password', value: '' },
      { id: 'f', component: 'TextField', label: 'Code', variant: 'obscured', value: '' },
      { id: 'f', component: 'TextField', label: 'Token', value: { '@path': '/api_key' } },
    ]) {
      const c = checkInbound([
        create([{ id: 'root', component: 'Column', children: ['f', 't'] }, field, text('t', 'Still here')]),
      ]);
      // Never the whole surface refused: one component is held back, and the rest is drawn.
      expect(c.mode).toBe('basic');
      expect(c.withheld).toEqual({ f: WITHHELD_SECRET });
    }
  });
  it('holds back a button or a choice dressed as the gate, one by one', () => {
    const btn = checkInbound([
      create([
        { id: 'root', component: 'Column', children: ['b', 'ok'] },
        { id: 'b', component: 'Button', child: 't', action: { event: { name: 'x' } } },
        text('t', 'Approve and run'),
        { id: 'ok', component: 'Button', child: 'ot', action: { event: { name: 'y' } } },
        text('ot', 'Book'),
      ]),
    ]);
    expect(btn.mode).toBe('basic');
    expect(btn.withheld).toEqual({ b: WITHHELD_GATE });
    const pick = checkInbound([
      create([
        { id: 'root', component: 'ChoicePicker', options: [{ label: 'Allow once', value: 'a' }], value: [] },
      ]),
    ]);
    expect(pick.withheld).toEqual({ root: WITHHELD_GATE });
  });
  it('draws what it can of a catalogue it does not have: components it does not know are shown as text, never the whole surface refused', () => {
    const c = checkInbound([
      create(
        [
          { id: 'root', component: 'Column', children: ['t', 'chart'] },
          text('t', 'x'),
          { id: 'chart', component: 'Chart', series: [] },
        ],
        {},
        { catalogId: 'https://example.com/other.json' },
      ),
    ]);
    expect(c.mode).toBe('basic');
    expect(c.notDrawn).toEqual(['Chart']);
    // A component that names another catalogue is the same: not drawn, the rest is.
    const one = checkInbound([
      create([
        { id: 'root', component: 'Column', children: ['a', 'b'] },
        { id: 'a', component: 'Text', text: 'x', '@catalogId': 'https://example.com/other.json' },
        text('b', 'y'),
      ]),
    ]);
    expect(one.mode).toBe('basic');
    expect(one.notDrawn).toEqual(['Text']);
  });
  it('the caps stop a runaway, not a real surface: a few hundred parts, a deep layout and a big table all pass', () => {
    const kids = Array.from({ length: 400 }, (_, i) => text(`t${i}`, 'x'));
    const wide = checkInbound([
      create([{ id: 'root', component: 'Column', children: kids.map((k) => k.id) }, ...kids]),
    ]);
    expect(wide.mode).toBe('basic');
    const deep = Array.from({ length: 20 }, (_, i) => ({
      id: i === 0 ? 'root' : `n${i}`,
      component: 'Column',
      children: [`n${i + 1}`],
    }));
    expect(checkInbound([create([...deep, text('n20', 'end')])]).mode).toBe('basic');
    const rows = Array.from({ length: 2000 }, (_, i) => ({
      id: i,
      name: `Row ${i}`,
      note: 'some words here',
    }));
    expect(checkInbound([create([text('root', 'x')], { rows })]).mode).toBe('basic');
  });
  it('knows its own catalogue, and a surface with no catalogue id is read as the basic one', () => {
    expect(checkInbound([create([text('root', 'x')], { catalogId: SURFACE_CATALOG_ID })]).mode).toBe('ours');
    expect(checkInbound([create([text('root', 'x')], { catalogId: undefined })]).mode).toBe('basic');
  });
  it("answers a function the renderer is asked to run with A2UI's own error, which matches the pinned schema", () => {
    const e = invalidFunctionCall('call_1', 'a function');
    expect(e.error.code).toBe('INVALID_FUNCTION_CALL');
    expect(problemsAgainst('renderer_to_agent.json#', e)).toEqual([]);
    expect(
      problemsAgainst('renderer_to_agent.json#', {
        version: '1.0',
        error: { code: 'VALIDATION_FAILED', message: 'x' },
      }).length,
    ).toBeGreaterThan(0);
  });
});

describe('the text form', () => {
  it('reads a card list with bindings, each card on its own lines, buttons by their label, images by their description', () => {
    const parsed = parseA2uiMessages(demo('cards.a2ui.json'));
    if (!parsed.ok) throw new Error('should parse');
    const t = a2uiTextForm(parsed.messages);
    expect(t).toContain('Three things to try this week');
    expect(t).toContain('3 ideas, each one prompt away.');
    expect(t).toContain('Spend by model');
    expect(t).toContain('[Button: Try this]');
    expect(t).toContain('[Image: Four bars of different heights]');
    // No address is written into the text.
    expect(t).not.toContain('data:');
  });
  it('is bounded, and a hostile string stays a string', () => {
    const t = a2uiTextForm([
      create([{ id: 'root', component: 'Text', text: `<script>alert(1)</script> ${'x'.repeat(5000)}` }]),
    ]);
    expect(t.length).toBeLessThanOrEqual(4000);
    expect(t).toContain('<script>');
  });
});

describe('values and functions', () => {
  const data = { user: { name: 'Sam' }, n: 3, list: [{ t: 'a' }, { t: 'b' }] };
  const ctx = {
    read: (p: string) =>
      p
        .split('/')
        .filter(Boolean)
        .reduce<any>((o, k) => o?.[k], data),
  };
  it('reads a binding, a relative one against a template item, and the closed functions', () => {
    expect(resolveText({ '@path': '/user/name' }, ctx)).toBe('Sam');
    expect(resolveText({ '@path': 't' }, { ...ctx, scope: '/list/1' })).toBe('b');
    expect(
      resolveText({ '@call': 'formatString', args: { value: 'Hi ${/user/name}, ${/n} left' } }, ctx),
    ).toBe('Hi Sam, 3 left');
    expect(resolveValue({ '@call': 'required', args: { value: { '@path': '/user/name' } } }, ctx)).toBe(true);
    expect(resolveValue({ '@call': 'required', args: { value: { '@path': '/nothing' } } }, ctx)).toBe(false);
    expect(
      resolveValue({ '@call': 'numeric', args: { value: { '@path': '/n' }, min: 1, max: 2 } }, ctx),
    ).toBe(false);
    expect(resolveValue({ '@call': 'not', args: { value: false } }, ctx)).toBe(true);
    expect(
      resolveText({ '@call': 'pluralize', args: { value: 1, one: 'one thing', other: 'many things' } }, ctx),
    ).toBe('one thing');
  });
  it('does not run what it should not: regex, openUrl and an unknown function give nothing, and never throw', () => {
    for (const c of [
      { '@call': 'regex', args: { value: 'a', pattern: '(a+)+$' } },
      { '@call': 'openUrl', args: { url: 'javascript:alert(1)' } },
      { '@call': 'constructor', args: {} },
      { '@call': '__proto__', args: {} },
    ])
      expect(resolveValue(c, ctx)).toBeUndefined();
  });
  it('a check that fails says its own message, and one it cannot run does not fail', () => {
    const checks = [
      {
        condition: { '@call': 'required', args: { value: { '@path': '/gone' } } },
        message: 'A name is needed.',
      },
      { condition: { '@call': 'regex', args: { value: 'x', pattern: 'y' } }, message: 'never shown' },
    ];
    expect(failedChecks(checks, ctx)).toEqual(['A name is needed.']);
  });
  it('a template path escapes its scope only by being absolute, and formatString does not run an expression', () => {
    expect(resolveText({ '@call': 'formatString', args: { value: '${1+1} ${/n}' } }, ctx)).toBe(' 3');
  });
});

describe('our own catalogue, mapped back', () => {
  it('a surface we compiled maps back onto its kind and passes the checker (with the run read from outside)', () => {
    for (const kind of ['choices', 'form', 'compare'] as const) {
      const ex = checkSurface(SURFACE_CATALOG[kind].example, {
        actions: { has: () => true, destructive: () => false },
      });
      if (!ex.ok) throw new Error('example should pass');
      const msg = compileSurface({
        id: 'sf_0123456789abcdef',
        kind,
        spec: ex.call.spec as never,
        source: 'ancile',
        run_id: null,
        wait: false,
        private: false,
        tainted: false,
      });
      const back = fromOurCatalog([msg]);
      expect(back?.kind).toBe(kind);
      const again = checkSurface(back, { byPerson: true, tainted: true });
      expect(again.ok).toBe(true);
    }
  });
  it('anything that is not one of our components is not mapped', () => {
    expect(
      fromOurCatalog([create([{ id: 'root', component: 'Weird' }], { catalogId: SURFACE_CATALOG_ID })]),
    ).toBeNull();
  });
});
