// biome-ignore-all lint/suspicious/noExplicitAny: a small JSON Schema walker over parsed fixture files
/**
 * ------------------------------------------------------------------
 *  Title    |  A JSON Schema walker for A2UI 1.0's pinned schemas
 *  Ref      |  roadmap XP7 · spec DI3 §1.3
 *  ID       |  contracts/test
 * ------------------------------------------------------------------
 *  Purpose  |  Check an A2UI message against A2UI's own published
 *           |  schemas (messages, common types and the basic
 *           |  catalogue, all pinned by commit in
 *           |  fixtures/a2ui-1.0/SOURCE.md), components included.
 *  How      |  The part of JSON Schema those files use: $ref across
 *           |  the three files, allOf, oneOf (exactly one), anyOf,
 *           |  not, if/then, const, enum, type, required, properties,
 *           |  additionalProperties, patternProperties, items,
 *           |  minItems, minimum and unevaluatedProperties (by
 *           |  tracking which keys a branch read). `format` is not
 *           |  checked. It is shown to fail on bad input in the tests
 *           |  that use it. A2UI is Apache-2.0; its files are test data.
 * ------------------------------------------------------------------
 */

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export const fx = (n: string) =>
  JSON.parse(readFileSync(fileURLToPath(new URL(`./fixtures/a2ui-1.0/${n}`, import.meta.url)), 'utf8'));

export const MESSAGES = fx('agent_to_renderer.json');
export const COMMON = fx('common_types.json');
export const BASIC = fx('basic_catalog.json');
export const REPLIES = fx('renderer_to_agent.json');
const DOCS: Record<string, any> = {
  'renderer_to_agent.json': REPLIES,
  'agent_to_renderer.json': MESSAGES,
  'common_types.json': COMMON,
  'catalog.json': BASIC,
};

interface Result {
  errors: string[];
  seen: Set<string>;
}
const ok = (seen: Set<string> = new Set()): Result => ({ errors: [], seen });

function resolve(ref: string, doc: any): { node: any; doc: any } | null {
  const [file, frag] = ref.includes('#') ? ref.split('#') : [ref, ''];
  const target = file ? DOCS[file] : doc;
  if (!target) return null;
  const node = (frag ?? '')
    .split('/')
    .slice(1)
    .reduce((n: any, k: string) => n?.[k], target);
  return node ? { node, doc: target } : null;
}

function walk(schema: any, value: unknown, doc: any, path: string): Result {
  if (schema === true || schema === undefined) return ok();
  if (schema.$ref) {
    const r = resolve(schema.$ref, doc);
    if (!r) return { errors: [`${path}: cannot resolve ${schema.$ref}`], seen: new Set() };
    return walk(r.node, value, r.doc, path);
  }
  const errors: string[] = [];
  const seen = new Set<string>();
  const merge = (r: Result) => {
    errors.push(...r.errors);
    for (const k of r.seen) seen.add(k);
  };
  const isObj = typeof value === 'object' && value !== null && !Array.isArray(value);

  if (schema.allOf) for (const s of schema.allOf) merge(walk(s, value, doc, path));
  if (schema.oneOf) {
    const hits = schema.oneOf.map((s: any) => walk(s, value, doc, path));
    const good = hits.filter((h: Result) => h.errors.length === 0);
    if (good.length !== 1)
      errors.push(
        `${path}: matches ${good.length} of ${schema.oneOf.length} shapes (${hits.map((h: Result) => h.errors[0]).join(' | ')})`,
      );
    else for (const k of good[0].seen) seen.add(k);
  }
  if (schema.anyOf) {
    const hits = schema.anyOf.map((s: any) => walk(s, value, doc, path));
    const good = hits.filter((h: Result) => h.errors.length === 0);
    if (!good.length) errors.push(`${path}: matches none of ${schema.anyOf.length} shapes`);
    for (const g of good) for (const k of g.seen) seen.add(k);
  }
  if (schema.not && walk(schema.not, value, doc, path).errors.length === 0)
    errors.push(`${path}: is not allowed here`);
  if (schema.if && walk(schema.if, value, doc, path).errors.length === 0 && schema.then)
    merge(walk(schema.then, value, doc, path));

  if (schema.const !== undefined && value !== schema.const)
    errors.push(`${path}: must be ${JSON.stringify(schema.const)}`);
  if (schema.enum && !schema.enum.includes(value))
    errors.push(`${path}: ${JSON.stringify(value)} is not one of ${schema.enum.join(', ')}`);

  const t = schema.type;
  if (t === 'string' && typeof value !== 'string') errors.push(`${path}: not a string`);
  if (t === 'boolean' && typeof value !== 'boolean') errors.push(`${path}: not a boolean`);
  if (t === 'number' && typeof value !== 'number') errors.push(`${path}: not a number`);
  if (t === 'integer' && !Number.isInteger(value)) errors.push(`${path}: not an integer`);
  if (typeof value === 'number' && schema.minimum !== undefined && value < schema.minimum)
    errors.push(`${path}: under ${schema.minimum}`);

  if (t === 'array' || (Array.isArray(value) && schema.items)) {
    if (!Array.isArray(value)) errors.push(`${path}: not an array`);
    else {
      if (schema.minItems && value.length < schema.minItems)
        errors.push(`${path}: needs ${schema.minItems} item(s)`);
      for (const [i, v] of value.entries()) merge(walk(schema.items ?? true, v, doc, `${path}[${i}]`));
    }
  }

  if (
    t === 'object' ||
    (isObj &&
      (schema.properties ||
        schema.required ||
        schema.unevaluatedProperties !== undefined ||
        schema.additionalProperties !== undefined ||
        schema.patternProperties))
  ) {
    if (!isObj) errors.push(`${path}: not an object`);
    else {
      const obj = value as Record<string, unknown>;
      for (const r of schema.required ?? []) if (!(r in obj)) errors.push(`${path}: missing ${r}`);
      for (const [k, v] of Object.entries(obj)) {
        const sub = schema.properties?.[k];
        if (sub !== undefined) {
          seen.add(k);
          merge(walk(sub, v, doc, `${path}.${k}`));
        } else if (schema.patternProperties) {
          const pat = Object.keys(schema.patternProperties).find((p) => new RegExp(p, 'u').test(k));
          if (pat) {
            seen.add(k);
            merge(walk(schema.patternProperties[pat], v, doc, `${path}.${k}`));
          }
        }
        if (!seen.has(k) && schema.additionalProperties === false)
          errors.push(`${path}: ${k} is not allowed`);
        else if (
          !seen.has(k) &&
          schema.additionalProperties &&
          typeof schema.additionalProperties === 'object'
        ) {
          seen.add(k);
          merge(walk(schema.additionalProperties, v, doc, `${path}.${k}`));
        }
      }
      if (schema.unevaluatedProperties === false)
        for (const k of Object.keys(obj))
          if (!seen.has(k)) errors.push(`${path}: ${k} is not defined by this component`);
    }
  }
  return { errors, seen };
}

/** The problems a message has against A2UI 1.0's message schema (components held to the basic catalogue). Empty when it is valid. */
export function a2uiProblems(message: unknown): string[] {
  return walk(MESSAGES, message, MESSAGES, '$').errors;
}

/** The problems a value has against one named definition, for a narrower test. */
export function problemsAgainst(ref: string, value: unknown): string[] {
  const r = resolve(ref, MESSAGES);
  return r ? walk(r.node, value, r.doc, '$').errors : [`cannot resolve ${ref}`];
}
