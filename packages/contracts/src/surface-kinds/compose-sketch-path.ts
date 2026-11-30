/**
 * ------------------------------------------------------------------
 *  Title    |  compose sketch: the path parser
 *  Ref      |  roadmap DI1, GU1 (CMP1)
 *  ID       |  contracts
 * ------------------------------------------------------------------
 *  Purpose  |  A path's `d`, checked command by command and written
 *           |  again from numbers, so no model text reaches the page.
 *  How      |  Only M L H V C Q A Z, capital letters (absolute
 *           |  positions). Each number is held to the canvas.
 * ------------------------------------------------------------------
 */

import { type Canvas, pos, r2, SKETCH_LIMITS, SKETCH_PATH_COMMANDS } from './compose-sketch-spec';

/** A path's `d`, checked command by command and written again from numbers. Only M L H V C Q A Z, capital letters. */
export function parsePath(d: unknown, c: Canvas): { ok: true; d: string } | { ok: false; why: string } {
  if (typeof d !== 'string' || !d.trim())
    return { ok: false, why: 'a path needs a "d" with commands such as M 10 10 L 50 10 Z' };
  if (d.length > SKETCH_LIMITS.pathChars)
    return { ok: false, why: `a path "d" is at most ${SKETCH_LIMITS.pathChars} characters` };
  const ARGS: Record<string, number> = { M: 2, L: 2, H: 1, V: 1, C: 6, Q: 4, A: 7, Z: 0 };
  const tokens = d.match(/[A-Za-z]|[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?|[\s,]+|./gi) ?? [];
  const out: string[] = [];
  let cmd = '';
  let have: number[] = [];
  let segs = 0;
  let first = true;
  const flush = (): string | null => {
    if (!cmd) return null;
    const need = ARGS[cmd] as number;
    if (need === 0) {
      if (have.length) return `Z takes no numbers`;
      out.push('Z');
      segs++;
    } else {
      if (have.length === 0 || have.length % need !== 0)
        return `${cmd} needs ${need} number${need > 1 ? 's' : ''} for each segment (it got ${have.length})`;
      for (let i = 0; i < have.length; i += need) {
        const part = have.slice(i, i + need).map((n, k) => {
          // The axis of each argument: x or y for positions; an arc's radii, rotation and flags are kept as they are.
          if (cmd === 'A') {
            if (k === 0 || k === 1) return r2(Math.min(Math.max(c.w, c.h), Math.abs(n)));
            if (k === 2) return r2(Math.min(360, Math.max(-360, n)));
            if (k === 3 || k === 4) return n ? 1 : 0;
            return k === 5 ? (pos(n, c.w, c.lo) as number) : (pos(n, c.h, c.lo) as number);
          }
          const isX = cmd === 'H' || (cmd !== 'V' && k % 2 === 0);
          return isX ? (pos(n, c.w, c.lo) as number) : (pos(n, c.h, c.lo) as number);
        });
        out.push(`${cmd === 'M' && i > 0 ? 'L' : cmd} ${part.join(' ')}`);
        segs++;
      }
    }
    if (segs > SKETCH_LIMITS.pathSegments) return `a path has at most ${SKETCH_LIMITS.pathSegments} segments`;
    return null;
  };
  for (const t of tokens) {
    if (/^[\s,]+$/.test(t)) continue;
    if (/^[A-Za-z]$/.test(t)) {
      if (t !== t.toUpperCase() && SKETCH_PATH_COMMANDS.includes(t.toUpperCase()))
        return {
          ok: false,
          why: `the path command "${t}" is lowercase, which means relative positions; use the capital ${t.toUpperCase()} with absolute positions`,
        };
      if (!SKETCH_PATH_COMMANDS.includes(t))
        return { ok: false, why: `the path command "${t}" is not drawn; use only M, L, H, V, C, Q, A and Z` };
      const err = flush();
      if (err) return { ok: false, why: err };
      if (first && t !== 'M') return { ok: false, why: 'a path starts with M and a position' };
      first = false;
      cmd = t;
      have = [];
      continue;
    }
    const n = Number(t);
    if (!Number.isFinite(n) || !/^[-+.\d]/.test(t))
      return {
        ok: false,
        why: `"${t.slice(0, 12)}" is not a number or a path command (M, L, H, V, C, Q, A, Z)`,
      };
    if (!cmd) return { ok: false, why: 'a path starts with M and a position' };
    have.push(n);
  }
  const err = flush();
  if (err) return { ok: false, why: err };
  if (!out.length) return { ok: false, why: 'a path needs commands such as M 10 10 L 50 10 Z' };
  return { ok: true, d: out.join(' ') };
}
