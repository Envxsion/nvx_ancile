/**
 * ------------------------------------------------------------------
 *  Title    |  Auto mode: the text inside a value
 *  Ref      |  docs/auto-mode.md (Floors) · permissions/auto/floors.ts
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Flatten every string inside a call's arguments, keys
 *           |  included, so the floors can scan what a call carries.
 *  How      |  Pure. Capped, so a huge write stays cheap. floors.ts
 *           |  re-exports it, so importers do not change.
 * ------------------------------------------------------------------
 */

/** Every string inside a value, flattened (keys too), capped so a huge write stays cheap. */
export function textOf(value: unknown, cap = 200_000): string {
  const out: string[] = [];
  let size = 0;
  const walk = (v: unknown, depth: number) => {
    if (size > cap || depth > 12) return;
    if (typeof v === 'string') {
      out.push(v);
      size += v.length;
    } else if (typeof v === 'number' || typeof v === 'boolean') out.push(String(v));
    else if (Array.isArray(v)) for (const x of v) walk(x, depth + 1);
    else if (v && typeof v === 'object')
      for (const [k, x] of Object.entries(v)) {
        out.push(k);
        walk(x, depth + 1);
      }
  };
  walk(value, 0);
  return out.join('\n').slice(0, cap);
}
