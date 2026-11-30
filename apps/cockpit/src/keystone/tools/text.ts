/**
 * ------------------------------------------------------------------
 *  Title    |  Keystone tools: colour, regex, JSON, base64 and hashes
 *  Ref      |  K2a · K2a §3
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  "#5a3fd6", "#333 on #fff" (with its contrast and whether
 *           |  it passes), "regex ^a.+z$ on abcz", "json {…}", "base64
 *           |  hello", "base64 decode aGVsbG8=", "sha256 hello".
 *  How      |  Contrast is WCAG 2's (relative luminance, 4.5 for text,
 *           |  3 for large text, 7 for the higher level). A regex runs
 *           |  only on short input and is refused when it nests
 *           |  repeats ("(a+)+"), which can freeze the window. Hashes
 *           |  use the browser's own Web Crypto (SHA-1, SHA-256,
 *           |  SHA-384, SHA-512). Text is UTF-8 throughout.
 *  Note     |  The colours drawn are the ones typed: content, not the
 *           |  app's own colours.
 * ------------------------------------------------------------------
 */

import type { ToolAnswer } from './types';

/* ---- colour ---------------------------------------------------------------------------- */

type RGB = [number, number, number];

export function parseColour(raw: string): RGB | null {
  const s = raw.trim().toLowerCase();
  let m = /^#([0-9a-f]{3}|[0-9a-f]{6})$/.exec(s);
  if (m) {
    const h = m[1] as string;
    const full = h.length === 3 ? [...h].map((c) => c + c).join('') : h;
    return [0, 2, 4].map((i) => Number.parseInt(full.slice(i, i + 2), 16)) as RGB;
  }
  m = /^rgba?\(\s*(\d{1,3})\s*,?\s*(\d{1,3})\s*,?\s*(\d{1,3})\s*(?:[,/]\s*[\d.]+%?\s*)?\)$/.exec(s);
  if (m) {
    const c = [m[1], m[2], m[3]].map(Number) as RGB;
    return c.every((v) => v <= 255) ? c : null;
  }
  if (s === 'white') return [255, 255, 255];
  if (s === 'black') return [0, 0, 0];
  return null;
}

export const hexOf = (c: RGB) => `#${c.map((v) => v.toString(16).padStart(2, '0')).join('')}`;

function luminance([r, g, b]: RGB): number {
  const lin = (v: number) => {
    const x = v / 255;
    return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

export function contrast(a: RGB, b: RGB): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

function hsl([r, g, b]: RGB): string {
  const [R, G, B] = [r / 255, g / 255, b / 255];
  const max = Math.max(R, G, B);
  const min = Math.min(R, G, B);
  const l = (max + min) / 2;
  let h = 0;
  let s = 0;
  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    h = max === R ? (G - B) / d + (G < B ? 6 : 0) : max === G ? (B - R) / d + 2 : (R - G) / d + 4;
    h *= 60;
  }
  return `hsl(${Math.round(h)}, ${Math.round(s * 100)}%, ${Math.round(l * 100)}%)`;
}

const verdict = (ratio: number) =>
  ratio >= 7
    ? 'Passes for all text (AAA)'
    : ratio >= 4.5
      ? 'Passes for text (AA)'
      : ratio >= 3
        ? 'Large text only (AA large)'
        : 'Fails for text';

export function colour(query: string): ToolAnswer | null {
  const q = query
    .trim()
    .toLowerCase()
    .replace(/^(colou?r|contrast( of)?)\s+/, '');
  const pair =
    /^(.+?)\s+(?:on|vs|against|and|over)\s+(.+)$/.exec(q) ?? /^(#[0-9a-f]{3,6})\s+(#[0-9a-f]{3,6})$/.exec(q);
  if (pair) {
    const fg = parseColour(pair[1] as string);
    const bg = parseColour(pair[2] as string);
    if (!fg || !bg) return null;
    const r = contrast(fg, bg);
    return {
      tool: 'colour',
      title: `Contrast ${r.toFixed(2)} to 1`,
      detail: `${verdict(r)}: ${hexOf(fg)} on ${hexOf(bg)}`,
      copy: r.toFixed(2),
      swatches: [{ fg: hexOf(fg), bg: hexOf(bg) }],
    };
  }
  if (!/^(#|rgb)/.test(q)) return null;
  const c = parseColour(q);
  if (!c) return null;
  const onWhite = contrast(c, [255, 255, 255]);
  const onBlack = contrast(c, [0, 0, 0]);
  return {
    tool: 'colour',
    title: `${hexOf(c)} · rgb(${c.join(', ')}) · ${hsl(c)}`,
    detail: `On white ${onWhite.toFixed(2)} to 1, on black ${onBlack.toFixed(2)} to 1`,
    copy: hexOf(c),
    swatches: [{ bg: hexOf(c) }],
  };
}

/* ---- regex ------------------------------------------------------------------------------ */

export const REGEX_MAX_PATTERN = 200;
export const REGEX_MAX_TEXT = 2000;

/** Repeats inside a repeated group ("(a+)+", "(\w*)*", "(a|aa)+") can take seconds on a short line. */
export function risky(pattern: string): boolean {
  // A group holding a repeat, itself repeated.
  return /\((?:[^()\\]|\\.)*(?:[+*]|\{\d+,\d*\})(?:[^()\\]|\\.)*\)\s*(?:[+*]|\{\d+,)/.test(pattern);
}

export function regex(query: string): ToolAnswer | null {
  const m =
    /^(?:regex|regexp|re)\s+\/(.+)\/([dgimsuy]*)\s+(?:on |in |against |test )?([\s\S]*)$/i.exec(
      query.trim(),
    ) ?? /^(?:regex|regexp|re)\s+(\S+)\s+(?:on|in|against)\s+([\s\S]*)$/i.exec(query.trim());
  if (!m) return null;
  const pattern = m[1] as string;
  const flags = m.length === 4 ? (m[2] as string) : '';
  const text = (m.length === 4 ? m[3] : m[2]) as string;
  if (pattern.length > REGEX_MAX_PATTERN || text.length > REGEX_MAX_TEXT)
    return {
      tool: 'regex',
      title: 'Too long to test here',
      detail: `Keep the pattern under ${REGEX_MAX_PATTERN} characters and the text under ${REGEX_MAX_TEXT}.`,
      problem: true,
    };
  if (risky(pattern))
    return {
      tool: 'regex',
      title: 'Not run: this pattern repeats inside a repeat',
      detail:
        'Patterns like (a+)+ can freeze the window on a short line. Rewrite the inner repeat, then try again.',
      problem: true,
    };
  let re: RegExp;
  try {
    re = new RegExp(pattern, flags.includes('g') ? flags : `${flags}g`);
  } catch (e) {
    return { tool: 'regex', title: 'Not a valid pattern', detail: (e as Error).message, problem: true };
  }
  const found = [...text.matchAll(re)].slice(0, 20);
  if (!found.length)
    return { tool: 'regex', title: 'No match', detail: `/${pattern}/${flags} on ${text.length} characters` };
  const first = found[0] as RegExpExecArray;
  const groups = first.slice(1).filter((g) => g !== undefined);
  return {
    tool: 'regex',
    title: `${found.length}${found.length === 20 ? '+' : ''} ${found.length === 1 ? 'match' : 'matches'}: “${first[0]}”`,
    detail: groups.length
      ? `Groups: ${groups.map((g) => `“${g}”`).join(', ')}`
      : `At character ${(first.index ?? 0) + 1}`,
    copy: found.map((f) => f[0]).join('\n'),
  };
}

/* ---- JSON ---------------------------------------------------------------------------------- */

export function json(query: string): ToolAnswer | null {
  const t = query.trim();
  const body = /^json\s+/i.test(t) ? t.replace(/^json\s+/i, '') : /^[[{][\s\S]*[\]}]$/.test(t) ? t : null;
  if (body === null) return null;
  try {
    const v = JSON.parse(body) as unknown;
    const what = Array.isArray(v)
      ? `a list of ${v.length} ${v.length === 1 ? 'item' : 'items'}`
      : v && typeof v === 'object'
        ? `an object with ${Object.keys(v).length} ${Object.keys(v).length === 1 ? 'key' : 'keys'}`
        : `a ${typeof v}`;
    return {
      tool: 'json',
      title: `Valid JSON: ${what}`,
      detail: 'Enter copies it, laid out.',
      copy: JSON.stringify(v, null, 2),
    };
  } catch (e) {
    return { tool: 'json', title: 'Not valid JSON', detail: (e as Error).message, problem: true };
  }
}

/* ---- base64 ---------------------------------------------------------------------------------- */

const toB64 = (s: string) => {
  let bin = '';
  for (const b of new TextEncoder().encode(s)) bin += String.fromCharCode(b);
  return btoa(bin);
};
const fromB64 = (s: string) => {
  const bin = atob(s.replace(/-/g, '+').replace(/_/g, '/'));
  return new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)));
};

export function base64(query: string): ToolAnswer | null {
  const t = query.trim();
  const dec = /^(?:base64 decode|decode base64|from base64|b64d)\s+(.+)$/is.exec(t);
  if (dec) {
    try {
      const out = fromB64((dec[1] as string).trim());
      return {
        tool: 'base64',
        title: out.length > 120 ? `${out.slice(0, 120)}…` : out,
        detail: 'Decoded from base64 (UTF-8)',
        copy: out,
      };
    } catch {
      return {
        tool: 'base64',
        title: 'Not valid base64',
        detail: 'It has characters base64 does not use, or is not UTF-8 text.',
        problem: true,
      };
    }
  }
  const enc = /^(?:base64(?: encode)?|to base64|b64)\s+(.+)$/is.exec(t);
  if (!enc) return null;
  const out = toB64(enc[1] as string);
  return {
    tool: 'base64',
    title: out.length > 120 ? `${out.slice(0, 120)}…` : out,
    detail: 'Encoded as base64 (UTF-8)',
    copy: out,
  };
}

/* ---- hashes ------------------------------------------------------------------------------------ */

const ALGOS: Readonly<Record<string, string>> = {
  sha1: 'SHA-1',
  'sha-1': 'SHA-1',
  sha256: 'SHA-256',
  'sha-256': 'SHA-256',
  sha384: 'SHA-384',
  'sha-384': 'SHA-384',
  sha512: 'SHA-512',
  'sha-512': 'SHA-512',
};

export async function hash(query: string): Promise<ToolAnswer | null> {
  const m = /^(sha-?(?:1|256|384|512)|md5)(?: of)?\s+([\s\S]+)$/i.exec(query.trim());
  if (!m) return null;
  const name = (m[1] as string).toLowerCase();
  if (name === 'md5')
    return {
      tool: 'hash',
      title: 'MD5 is not offered',
      detail: 'It is broken for anything that matters. Try sha256.',
      problem: true,
    };
  const algo = ALGOS[name] as string;
  if (!globalThis.crypto?.subtle)
    return {
      tool: 'hash',
      title: 'Hashes need a secure page',
      detail: 'Open NVX Ancile on localhost or https.',
      problem: true,
    };
  const digest = await crypto.subtle.digest(algo, new TextEncoder().encode(m[2] as string));
  const hex = [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
  return {
    tool: 'hash',
    title: hex,
    detail: `${algo} of ${(m[2] as string).length} characters (UTF-8)`,
    copy: hex,
  };
}
