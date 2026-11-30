// biome-ignore-all lint/suspicious/noExplicitAny: the A2UI messages are read as plain JSON in these checks
// biome-ignore-all lint/suspicious/noTemplateCurlyInString: A2UI writes its placeholders as ${path} inside ordinary strings
/**
 * ------------------------------------------------------------------
 *  Title    |  XP7a item 1: a surface lowered to A2UI's basic catalogue
 *  Ref      |  roadmap XP7 · spec DI3 §1.3
 *  ID       |  contracts/test
 * ------------------------------------------------------------------
 *  Purpose  |  Every lowered message is valid A2UI 1.0 against the
 *           |  pinned schemas, components included (the basic
 *           |  catalogue, pinned by commit). The checker used here is
 *           |  shown to fail on a bad component, so a pass means
 *           |  something. A2UI is Apache-2.0; its files are test data.
 * ------------------------------------------------------------------
 */

import { describe, expect, it } from 'vitest';
import { A2UI_BASIC_CATALOG_ID, answerFromAction, lowerSurface } from '../src/surface-basic';
import { SURFACE_CATALOG } from '../src/surface-catalog';
import { checkSurface } from '../src/surface-check';
import { a2uiProblems, BASIC } from './a2ui-schema';

const ctx = { actions: { has: () => true, destructive: () => false } };
const stored = (kind: 'choices' | 'form' | 'compare' | 'action' | 'diagram', over: object = {}) => {
  const r = checkSurface(SURFACE_CATALOG[kind].example, ctx);
  if (!r.ok) throw new Error('example should pass');
  return {
    id: 'sf_0123456789abcdef',
    kind,
    spec: r.call.spec as unknown as Record<string, unknown>,
    status: 'shown' as const,
    answer: null,
    ...over,
  };
};

describe('the pinned basic catalogue', () => {
  it('is the 1.0 catalogue, with the eighteen components named', () => {
    expect(BASIC.catalogId).toBe(A2UI_BASIC_CATALOG_ID);
    expect(Object.keys(BASIC.components)).toHaveLength(18);
  });
  it('the walker can fail: a bad component, an unknown property and a missing child are each refused', () => {
    const make = (c: object) => ({
      version: '1.0',
      createSurface: { surfaceId: 's', catalogId: A2UI_BASIC_CATALOG_ID, components: [{ id: 'root', ...c }] },
    });
    expect(a2uiProblems(make({ component: 'Text', text: 'ok' }))).toEqual([]);
    expect(a2uiProblems(make({ component: 'Text', text: 'ok', colour: 'red' })).length).toBeGreaterThan(0);
    expect(a2uiProblems(make({ component: 'Card' })).length).toBeGreaterThan(0);
    expect(a2uiProblems(make({ component: 'Chart', text: 'x' })).length).toBeGreaterThan(0);
    expect(
      a2uiProblems(make({ component: 'Button', child: 'a', action: { event: {} } })).length,
    ).toBeGreaterThan(0);
    expect(a2uiProblems(make({ component: 'Text', text: 5 })).length).toBeGreaterThan(0);
  });
});

describe('lowering every kind', () => {
  for (const kind of ['choices', 'form', 'compare', 'action', 'diagram'] as const) {
    it(`${kind}: each message is valid A2UI 1.0 against the basic catalogue`, () => {
      const msgs = lowerSurface(stored(kind));
      expect(msgs.length).toBeGreaterThan(0);
      for (const m of msgs) expect(a2uiProblems(m)).toEqual([]);
      const first = msgs[0] as { createSurface: { catalogId: string; components: { id: string }[] } };
      expect(first.createSurface.catalogId).toBe(A2UI_BASIC_CATALOG_ID);
      expect(first.createSurface.components[0]?.id).toBe('root');
    });
  }

  it('every component id is unique and every child reference names a component that exists', () => {
    for (const kind of ['choices', 'form', 'compare', 'action', 'diagram'] as const) {
      const first = lowerSurface(stored(kind))[0] as {
        createSurface: { components: { id: string; child?: string; children?: string[] }[] };
      };
      const comps = first.createSurface.components;
      const ids = new Set(comps.map((c) => c.id));
      expect(ids.size).toBe(comps.length);
      for (const c of comps) {
        if (c.child) expect(ids.has(c.child)).toBe(true);
        for (const k of c.children ?? []) expect(ids.has(k)).toBe(true);
      }
    }
  });

  it('a choices surface is a Card of Text, a mutually exclusive ChoicePicker and a Button whose action carries the pick', () => {
    const [m] = lowerSurface(stored('choices')) as unknown as {
      createSurface: { components: Record<string, any>[]; dataModel: Record<string, any> };
    }[];
    const comps = m?.createSurface.components ?? [];
    expect(comps.find((c) => c.id === 'root')?.component).toBe('Card');
    const picker = comps.find((c) => c.component === 'ChoicePicker');
    expect(picker?.variant).toBe('mutuallyExclusive');
    expect(
      picker?.options?.every((o: any) => typeof o.value === 'string' && typeof o.label === 'string'),
    ).toBe(true);
    const button = comps.find((c) => c.component === 'Button');
    expect(button?.action.event.name).toBe('answer');
    expect(button?.action.event.context.picked).toEqual({ '@path': '/picked' });
    expect(Array.isArray(m?.createSurface.dataModel.picked)).toBe(true);
  });

  it('a form becomes the basic inputs, with its checks on the field and on the button', () => {
    const [m] = lowerSurface(stored('form')) as unknown as {
      createSurface: { components: Record<string, any>[] };
    }[];
    const comps = m?.createSurface.components ?? [];
    const kinds = new Set(comps.map((c) => c.component));
    expect(kinds.has('TextField') || kinds.has('DateTimeInput') || kinds.has('ChoicePicker')).toBe(true);
    const button = comps.find((c) => c.component === 'Button');
    expect(button?.action.event.context.values).toEqual({ '@path': '/values' });
  });

  it('an answer already given is written in, so a client that opens it late sees it as it stands', () => {
    const msgs = lowerSurface(
      stored('choices', { status: 'answered', answer: { picked: 'fade' } }),
    ) as Json[];
    expect(msgs).toHaveLength(2);
    expect(msgs[1].updateDataModel).toEqual({
      surfaceId: 'sf_0123456789abcdef',
      path: '/picked',
      value: ['fade'],
    });
    for (const m of msgs) expect(a2uiProblems(m)).toEqual([]);
  });

  it('a kind the basic catalogue cannot draw is written as its text, still valid', () => {
    const msgs = lowerSurface({
      id: 'sf_0123456789abcdef',
      kind: 'chart',
      spec: { title: 'Spend' },
      status: 'shown',
      answer: null,
    });
    for (const m of msgs) expect(a2uiProblems(m)).toEqual([]);
  });
});

describe('lowering does not cut what the wider limits allow', () => {
  const long = (n: number, c = 'a') => c.repeat(n);
  it('a form of twelve fields with 72-character labels and a 300-character question lowers whole, and is valid', () => {
    const fields = Array.from({ length: 12 }, (_, i) => ({
      id: `f${i}`,
      label: `${i}${long(71)}`,
      type: i % 3 === 0 ? 'text' : i % 3 === 1 ? 'number' : 'switch',
    }));
    const spec = { ask: long(300, 'q'), fields, submit: long(30, 's') };
    const msgs = lowerSurface({
      id: 'sf_0123456789abcdef',
      kind: 'form',
      spec,
      status: 'shown',
      answer: null,
    });
    for (const m of msgs) expect(a2uiProblems(m)).toEqual([]);
    const text = JSON.stringify(msgs);
    for (const f of fields) expect(text).toContain(f.label);
    expect(text).toContain(spec.ask);
  });

  it('choices with ten options, 72-character labels and 240-character notes keep every word', () => {
    const options = Array.from({ length: 10 }, (_, i) => ({
      id: `o${i}`,
      label: `${i}${long(71)}`,
      note: long(240, 'n'),
    }));
    const msgs = lowerSurface({
      id: 'sf_0123456789abcdef',
      kind: 'choices',
      spec: { ask: long(300, 'q'), options },
      status: 'shown',
      answer: null,
    });
    for (const m of msgs) expect(a2uiProblems(m)).toEqual([]);
    const first = msgs[0] as unknown as { createSurface: { components: any[] } };
    const picker = first.createSurface.components.find((c) => c.component === 'ChoicePicker');
    expect(picker.options).toHaveLength(10);
    expect(picker.options[3].label).toContain(options[3]?.label);
    expect(picker.options[3].label).toContain(long(240, 'n'));
  });

  it('a form of one field lowers too', () => {
    const msgs = lowerSurface({
      id: 'sf_0123456789abcdef',
      kind: 'form',
      spec: { ask: 'One thing', fields: [{ id: 'a', label: 'Name', type: 'text' }], submit: 'Save' },
      status: 'shown',
      answer: null,
    });
    for (const m of msgs) expect(a2uiProblems(m)).toEqual([]);
  });
});

describe('the reply a client sends back', () => {
  const choices = stored('choices');
  it('a pick becomes the answer our own kind gives: an id, never a label', () => {
    expect(
      answerFromAction('choices', choices.spec, { name: 'answer', context: { picked: ['fade'] } }),
    ).toEqual({
      picked: 'fade',
    });
  });
  it('a value of the wrong shape, or an event for another kind, is refused', () => {
    expect(
      answerFromAction('choices', choices.spec, { name: 'answer', context: { picked: [{ label: 'x' }] } }),
    ).toEqual({});
    expect(answerFromAction('choices', choices.spec, { name: 'act', context: {} })).toBeNull();
    expect(answerFromAction('compare', stored('compare').spec, { name: 'answer', context: {} })).toBeNull();
  });
  it('a form answer reads one-of fields as one value and numbers as numbers', () => {
    const spec = {
      fields: [
        { id: 'a', type: 'one' },
        { id: 'n', type: 'number' },
        { id: 't', type: 'text' },
      ],
    };
    expect(
      answerFromAction('form', spec, {
        name: 'answer',
        context: { values: { a: ['x'], n: '4', t: 'hi', extra: 1 } },
      }),
    ).toEqual({ values: { a: 'x', n: 4, t: 'hi' } });
  });
});

type Json = any;
