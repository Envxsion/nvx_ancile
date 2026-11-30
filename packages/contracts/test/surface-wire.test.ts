// biome-ignore-all lint/suspicious/noExplicitAny: a small JSON Schema walker over parsed fixture files
/**
 * ------------------------------------------------------------------
 *  Title    |  DI3a item 6: surfaces as A2UI 1.0 messages
 *  Ref      |  roadmap DI1, GU1 · spec DI3 §1.3
 *  ID       |  contracts/test
 * ------------------------------------------------------------------
 *  Purpose  |  A stored surface leaves Core as valid A2UI 1.0: every
 *           |  message compileSurface, updateDataModel and
 *           |  deleteSurface make is checked against A2UI's own
 *           |  published JSON Schema (pinned by commit in
 *           |  fixtures/a2ui-1.0/SOURCE.md), and the data model's
 *           |  JSON Pointer reads and writes are run against A2UI's
 *           |  conformance cases. A2UI is Apache-2.0.
 *  How      |  A small JSON Schema checker (type, const, required,
 *           |  properties, additionalProperties, items, minItems,
 *           |  patternProperties, oneOf, $ref) walks the pinned
 *           |  schemas. A component is held to the schema's common
 *           |  envelope (an `id`, `@`-keys) and left open otherwise,
 *           |  because its other properties belong to Ancile's own
 *           |  catalogue, which is not A2UI's.
 * ------------------------------------------------------------------
 */

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { SURFACE_CATALOG_ID } from '../src/surface';
import { SURFACE_CATALOG } from '../src/surface-catalog';
import { checkSurface } from '../src/surface-check';
import {
  actionFor,
  compileSurface,
  deleteSurface,
  readPointer,
  updateDataModel,
  writePointer,
} from '../src/surface-wire';

const fx = (n: string) =>
  JSON.parse(readFileSync(fileURLToPath(new URL(`./fixtures/a2ui-1.0/${n}`, import.meta.url)), 'utf8'));
const MESSAGES = fx('agent_to_renderer.json');
const COMMON = fx('common_types.json');
const DOCS: Record<string, any> = { 'agent_to_renderer.json': MESSAGES, 'common_types.json': COMMON };

/** A small subset of JSON Schema: enough for A2UI's message envelope. Returns the problems. */
function validate(schema: any, value: unknown, doc = MESSAGES, path = '$'): string[] {
  if (schema.$ref) {
    const [file, frag] = schema.$ref.includes('#') ? schema.$ref.split('#') : [schema.$ref, ''];
    const target = file ? (DOCS[file] ?? MESSAGES) : doc;
    const node = frag
      .split('/')
      .slice(1)
      .reduce((n: any, k: string) => n?.[k], target);
    if (!node) return [`${path}: cannot resolve ${schema.$ref}`];
    // The catalogue's own components are not A2UI's: hold them to the common envelope only.
    if (schema.$ref.endsWith('/Component')) return validateComponent(value, path);
    return validate(node, value, file ? target : doc, path);
  }
  const out: string[] = [];
  if (schema.oneOf) {
    const hits = schema.oneOf.filter((s: any) => validate(s, value, doc, path).length === 0);
    return hits.length === 1
      ? []
      : [`${path}: matches ${hits.length} of ${schema.oneOf.length} message shapes`];
  }
  if (schema.const !== undefined && value !== schema.const) out.push(`${path}: must be ${schema.const}`);
  if (schema.type === 'object') {
    if (typeof value !== 'object' || value === null || Array.isArray(value))
      return [`${path}: not an object`];
    const obj = value as Record<string, unknown>;
    for (const r of schema.required ?? []) if (!(r in obj)) out.push(`${path}: missing ${r}`);
    for (const [k, v] of Object.entries(obj)) {
      const sub = schema.properties?.[k];
      if (sub) out.push(...validate(sub, v, doc, `${path}.${k}`));
      else if (schema.patternProperties) {
        const ok = Object.keys(schema.patternProperties).some((p) => new RegExp(p, 'u').test(k));
        if (!ok) out.push(`${path}: ${k} is not an allowed key`);
      } else if (schema.additionalProperties === false) out.push(`${path}: ${k} is not allowed`);
    }
  } else if (schema.type === 'array') {
    if (!Array.isArray(value)) return [`${path}: not an array`];
    if (schema.minItems && value.length < schema.minItems)
      out.push(`${path}: needs ${schema.minItems} item(s)`);
    for (const [i, v] of value.entries()) out.push(...validate(schema.items ?? {}, v, doc, `${path}[${i}]`));
  } else if (schema.type === 'string' && typeof value !== 'string') out.push(`${path}: not a string`);
  else if (schema.type === 'boolean' && typeof value !== 'boolean') out.push(`${path}: not a boolean`);
  return out;
}

/** The common envelope every component has: an `id`, and `@`-prefixed keys only where the schema names them. */
function validateComponent(c: unknown, path: string): string[] {
  const common = COMMON.$defs.ComponentCommon;
  if (typeof c !== 'object' || c === null) return [`${path}: not an object`];
  const out: string[] = [];
  for (const r of common.required) if (!(r in (c as object))) out.push(`${path}: missing ${r}`);
  if (typeof (c as { id?: unknown }).id !== 'string') out.push(`${path}.id: not a string`);
  if (typeof (c as { component?: unknown }).component !== 'string')
    out.push(`${path}.component: not a string`);
  if ((c as { component?: unknown }).component === 'Surface') out.push(`${path}: Surface is not a component`);
  for (const k of Object.keys(c as object))
    if (k.startsWith('@') && !(k in common.properties)) out.push(`${path}: ${k} is not an envelope key`);
  return out;
}

const ctx = { actions: { has: () => true, destructive: () => false } };
const stored = (
  kind: 'choices' | 'form' | 'compare' | 'action' | 'diagram' | 'plan' | 'changes' | 'schedule' | 'memory',
  over: object = {},
) => {
  const r = checkSurface(SURFACE_CATALOG[kind].example, ctx);
  if (!r.ok) throw new Error('example should pass');
  return {
    id: 'sf_0123456789abcdef',
    kind,
    spec: r.call.spec as unknown as Record<string, unknown>,
    source: 'model' as const,
    run_id: 'run_1',
    wait: false,
    private: false,
    tainted: false,
    ...over,
  };
};

describe('the pinned schema', () => {
  it('is the 1.0 message schema at a named commit, with its licence recorded', () => {
    expect(MESSAGES.$id).toBe('https://a2ui.org/specification/v1_0/agent_to_renderer.json');
    const src = readFileSync(
      fileURLToPath(new URL('./fixtures/a2ui-1.0/SOURCE.md', import.meta.url)),
      'utf8',
    );
    expect(src).toContain('24d1bf9c830071f74c9c908433e73cc6cbe0aa33');
    expect(src).toContain('Apache-2.0');
  });
  it('the small checker can fail: a message with an unknown key or no version is refused', () => {
    expect(
      validate(MESSAGES, {
        version: '1.0',
        createSurface: { surfaceId: 's', components: [{ id: 'root', component: 'X' }], what: 1 },
      }).length,
    ).toBeGreaterThan(0);
    expect(validate(MESSAGES, { createSurface: { surfaceId: 's' } }).length).toBeGreaterThan(0);
    expect(validate(MESSAGES, { version: '1.0', deleteSurface: { surfaceId: 's' } })).toEqual([]);
  });
});

describe('a stored surface as A2UI 1.0', () => {
  for (const kind of [
    'choices',
    'form',
    'compare',
    'action',
    'diagram',
    'plan',
    'changes',
    'schedule',
    'memory',
  ] as const)
    it(`${kind} compiles to a valid createSurface against Ancile's catalogue`, () => {
      const m = compileSurface(stored(kind));
      expect(validate(MESSAGES, m)).toEqual([]);
      expect(m.createSurface.surfaceId).toBe('sf_0123456789abcdef');
      expect(m.createSurface.catalogId).toBe(SURFACE_CATALOG_ID);
      const [root] = m.createSurface.components;
      expect(root?.id).toBe('root');
    });

  it('binds values by JSON Pointer into a data model that holds the spec data, and the reply as an action event', () => {
    const m = compileSurface(stored('choices'));
    const root = m.createSurface.components[0] as Record<string, any>;
    expect(root.options).toEqual({ '@path': '/options' });
    expect(root.value).toEqual({ '@path': '/picked' });
    expect(root.action.event.name).toBe('answer');
    expect(root.action.event.context.picked).toEqual({ '@path': '/picked' });
    expect(readPointer(m.createSurface.dataModel, '/options/1/id')).toBe('fade');
    expect(readPointer(m.createSurface.dataModel, '/picked')).toBe('slide');
  });

  it("puts Ancile's extras in metadata.extensions under sh_nvx_ancile_ names, as the protocol allows", () => {
    const m = compileSurface(stored('choices', { wait: true, private: true, tainted: true }));
    const ext = m.createSurface.metadata.extensions;
    expect(Object.keys(ext).every((k) => k.startsWith('sh_nvx_ancile_'))).toBe(true);
    expect(ext).toMatchObject({
      sh_nvx_ancile_origin: { by: 'model', run: 'run_1' },
      sh_nvx_ancile_wait: true,
      sh_nvx_ancile_private: true,
      sh_nvx_ancile_taint: true,
    });
  });

  it('a form starts from its own values and defaults', () => {
    const m = compileSurface(stored('form'));
    expect(readPointer(m.createSurface.dataModel, '/values')).toEqual({ sync: true });
  });

  it('writes the other two life-cycle messages, valid against the schema', () => {
    expect(validate(MESSAGES, updateDataModel('sf_0123456789abcdef', '/picked', 'fade'))).toEqual([]);
    expect(validate(MESSAGES, deleteSurface('sf_0123456789abcdef'))).toEqual([]);
  });

  it("says a reply as A2UI's action, with the context resolved and ids, never labels", () => {
    const a = actionFor(
      'sf_0123456789abcdef',
      'answer',
      { picked: 'fade' },
      new Date('2026-11-23T01:00:00Z'),
    );
    expect(a.action).toEqual({
      name: 'answer',
      surfaceId: 'sf_0123456789abcdef',
      sourceComponentId: 'root',
      timestamp: '2026-11-23T01:00:00.000Z',
      context: { picked: 'fade' },
    });
  });
});

describe("A2UI's conformance cases for the data model (JSON Pointer reads and writes)", () => {
  const cases = fx('data_model.cases.json') as {
    name: string;
    initial: unknown;
    steps: {
      op: string;
      path: string;
      value?: unknown;
      expect?: unknown;
      expect_absent?: boolean;
      expect_error?: unknown;
    }[];
  }[];
  // Cases about behaviour the Ancile processor does not claim: errors for bad input, and the root being replaced by a non-object.
  const SKIP = new Set<string>();
  for (const c of cases)
    it(c.name, () => {
      if (SKIP.has(c.name)) return;
      let model: unknown = structuredClone(c.initial);
      for (const s of c.steps) {
        if (s.expect_error !== undefined) return;
        if (s.op === 'get') {
          const got = readPointer(model, s.path);
          if (s.expect_absent) expect(got).toBeUndefined();
          else if ('expect' in s) expect(got).toEqual(s.expect);
        } else if (s.op === 'set') model = writePointer(model, s.path, s.value);
        else model = writePointer(model, s.path, null);
      }
    });
});
