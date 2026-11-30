/**
 * ------------------------------------------------------------------
 *  Title    |  Tool result masking
 *  Ref      |  DESIGN.md §5.8 · QF15f (security review 3)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  What a tool returns is masked only where a secret is
 *           |  certain: stored values, vendor key shapes, passwords in a
 *           |  URL, Basic and Bearer credentials, and private key blocks.
 *  How      |  scrubToolDeep(value) walks every string. It is not the
 *           |  request guard: a request to a model keeps the label rule.
 *  Note     |  A label rule on tool results damaged ordinary code: a
 *           |  file read back with `STORAGE_KEY = "…"` was written back
 *           |  with the mask. The gate still asks about labelled values
 *           |  through holdsSecret.
 * ------------------------------------------------------------------
 */

import { redactToolText } from './redact';

const PEM_REMOVED = '[private key removed]';
const PEM =
  /-----BEGIN [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----[\s\S]*?(?:-----END [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----|$)/g;

export function scrubToolText(text: string): { text: string; hit: boolean } {
  if (!text) return { text, hit: false };
  const out = redactToolText(text.replace(PEM, PEM_REMOVED));
  return { text: out, hit: out !== text };
}

/** Every string inside a value, masked narrowly; the value is not changed in place. */
export function scrubToolDeep<T>(value: T): { value: T; hit: boolean } {
  let hit = false;
  const walk = (v: unknown, depth: number): unknown => {
    if (depth > 12) return v;
    if (typeof v === 'string') {
      const s = scrubToolText(v);
      if (s.hit) hit = true;
      return s.text;
    }
    if (Array.isArray(v)) return v.map((x) => walk(x, depth + 1));
    if (v && typeof v === 'object' && !(v instanceof Date) && !ArrayBuffer.isView(v)) {
      const out: Record<string, unknown> = {};
      for (const [k, x] of Object.entries(v as Record<string, unknown>)) out[k] = walk(x, depth + 1);
      return out;
    }
    return v;
  };
  return { value: walk(value, 0) as T, hit };
}
