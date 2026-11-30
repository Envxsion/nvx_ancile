/**
 * ------------------------------------------------------------------
 *  Title    |  DI1/GU1: the surface format and its catalogue
 *  Ref      |  roadmap DI1, GU1 · spec DI3 §2.1
 *  ID       |  contracts/test
 * ------------------------------------------------------------------
 *  Purpose  |  Keep guide, schema and examples equal: every example
 *           |  passes the checker, every field of a schema is in its
 *           |  guide, no guide is over 350 tokens, and the fence reads
 *           |  an id only once it is whole.
 * ------------------------------------------------------------------
 */

import { describe, expect, it } from 'vitest';
import type { z } from 'zod';
import {
  ActionSpec,
  ChoicesSpec,
  CompareSpec,
  FormSpec,
  SURFACE_CATALOG_ID,
  SURFACE_FENCE,
  SURFACE_KINDS,
  surfaceIdOf,
} from '../src/surface';
import {
  AVAILABLE_SURFACE_KINDS,
  estimateTokens,
  isSurfaceKind,
  SURFACE_CATALOG,
  SURFACE_GUIDE_MAX_TOKENS,
  surfaceGuide,
  surfaceIndex,
  surfaceToolDescription,
} from '../src/surface-catalog';
import { checkSurface } from '../src/surface-check';

/** Every key name in a zod schema, walking objects, arrays, optionals and unions. */
function keysOf(schema: z.ZodType, out = new Set<string>()): Set<string> {
  const s = schema as unknown as { _zod: { def: Record<string, unknown> } };
  const def = s._zod.def;
  switch (def.type) {
    case 'object':
      for (const [k, v] of Object.entries(def.shape as Record<string, z.ZodType>)) {
        out.add(k);
        keysOf(v, out);
      }
      break;
    case 'array':
      keysOf(def.element as z.ZodType, out);
      break;
    case 'optional':
    case 'default':
    case 'nullable':
      keysOf(def.innerType as z.ZodType, out);
      break;
    case 'union':
      for (const o of def.options as z.ZodType[]) keysOf(o, out);
      break;
    default:
  }
  return out;
}

const SPECS: Record<string, z.ZodType> = {
  choices: ChoicesSpec,
  form: FormSpec,
  compare: CompareSpec,
  action: ActionSpec,
};

describe('the catalogue', () => {
  it('names the fifteen kinds (the nine of part A, the four that came after, compose and canvas) and draws all of them', () => {
    const nine = ['choices', 'form', 'compare', 'timeline', 'figures', 'chart', 'diagram', 'table', 'action'];
    expect(SURFACE_KINDS).toEqual(expect.arrayContaining(nine));
    expect(SURFACE_KINDS).toHaveLength(15);
    expect([...AVAILABLE_SURFACE_KINDS].sort()).toEqual([
      'action',
      'canvas',
      'changes',
      'chart',
      'choices',
      'compare',
      'compose',
      'diagram',
      'figures',
      'form',
      'memory',
      'plan',
      'schedule',
      'table',
      'timeline',
    ]);
    expect(isSurfaceKind('choices')).toBe(true);
    expect(isSurfaceKind('pie')).toBe(false);
  });

  it('has an example for every kind drawn today, and each one passes the checker', () => {
    for (const k of AVAILABLE_SURFACE_KINDS) {
      const ex = SURFACE_CATALOG[k].example;
      expect(ex, `${k} has an example`).toBeTruthy();
      const r = checkSurface(ex, { actions: { has: () => true, destructive: () => false } });
      expect(r.ok, `${k}: ${JSON.stringify(r.ok ? '' : r.problems)}`).toBe(true);
    }
  });

  it('names every field of a schema in its kind guide', () => {
    for (const [kind, schema] of Object.entries(SPECS)) {
      const guide = SURFACE_CATALOG[kind as keyof typeof SURFACE_CATALOG].guide;
      for (const key of keysOf(schema)) expect(guide, `${kind} guide names "${key}"`).toContain(key);
    }
  });

  it('keeps every guide, with its example, under 350 tokens', () => {
    for (const k of SURFACE_KINDS) {
      const g = surfaceGuide(k);
      // CMP1: compose has some thirty blocks to name and is read once, only when used: it may be twice as long.
      // The sketch block (seven flat shapes, two solids, repeat and g, eight tones, five fills) and its example take
      // a fifth more again, still read once: CMP1c, 851 to 1028 tokens, so a board in three dimensions is one call.
      // The canvas guide names the page's colour roles (CMP1c): 393 tokens, read once, when a canvas is drawn.
      const max =
        k === 'compose'
          ? Math.round(SURFACE_GUIDE_MAX_TOKENS * 3)
          : k === 'canvas'
            ? 400
            : SURFACE_GUIDE_MAX_TOKENS;
      expect(estimateTokens(g), `${k} is ${estimateTokens(g)} tokens`).toBeLessThanOrEqual(max);
    }
  });

  it('tells a model when a question is critical, and that a minor ambiguity is not', () => {
    for (const k of ['choices', 'form'] as const) {
      const g = surfaceGuide(k);
      expect(g, k).toContain('critical');
      expect(g, k).toContain('assumption');
      expect(g, k).toMatch(/minor ambiguity is not critical/);
    }
    expect(surfaceGuide('choices')).toMatch(/On Auto.*(taste|previews).*irreversible.*critical/s);
  });

  it('says an action card after outside content is allowed, carries a note and asks at each press', () => {
    const g = surfaceGuide('action');
    expect(g).not.toMatch(/any action after this answer read outside content/);
    expect(g).toMatch(/outside content.*note/s);
    expect(g).toMatch(/gate/);
  });

  it('keeps the tool description in budget (every kind carries its shape, so no guide read) and the rule first in the index', () => {
    // DI3b, DI3e and DI3f: each kind drawn adds a line with its compact shape; the data kinds also list their views.
    expect(estimateTokens(surfaceToolDescription())).toBeLessThanOrEqual(940); // 25 Nov: 924 with the bolder opening, the canvas line and the whole call for each live view (765 before), so a model draws without being pushed and writes the stock call right first time. Hard ceiling 950. CMP1: 707 with compose's line. PX4: measured 665 (was 745): the views are named once, the opening list is gone (each kind says when)
    expect(surfaceIndex().split('\n')[0]).toMatch(/^Draw it when a picture, map, diagram/);
    expect(surfaceIndex().split('\n')[0]).toMatch(/never say you have no drawing tool/);
    expect(surfaceIndex()).toContain('choices {');
    expect(surfaceIndex()).toContain('chart {');
  });

  it('tells a model the views a data kind can draw, and that it never sends the data', () => {
    expect(surfaceGuide('chart')).toContain('usage.spend');
    expect(surfaceGuide('chart')).toMatch(/never see or send a row/);
  });

  it('has a catalogue id that is a URL and is not fetched', () => {
    expect(SURFACE_CATALOG_ID).toBe('https://ancile.nvx.sh/catalogs/surfaces/v0/catalog.json');
  });
});

describe('the fence', () => {
  it('reads an id only once it is whole', () => {
    expect(SURFACE_FENCE).toBe('ancile-surface');
    expect(surfaceIdOf('sf_0123456789abcdef\n')).toBe('sf_0123456789abcdef');
    expect(surfaceIdOf('sf_0123456789abcde')).toBeNull();
    expect(surfaceIdOf('dg_0123456789abcdef')).toBeNull();
    expect(surfaceIdOf('')).toBeNull();
  });
});
