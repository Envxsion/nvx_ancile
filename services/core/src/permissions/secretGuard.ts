/**
 * ------------------------------------------------------------------
 *  Title    |  Secret guard
 *  Ref      |  docs/redteam.md (RT-11, RT-12, RT-13) · GR6 · SC3 item 4
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  A stored secret never reaches a model, and never leaves in
 *           |  a call to somewhere else. One guard holds every stored
 *           |  secret by value (provider keys, the GitHub token, tool
 *           |  server secrets, the licence token, the install key, the
 *           |  database URL: anything saved through secrets.ts, plus what
 *           |  main.ts registers), the key shapes obs/redact.ts knows, and
 *           |  PEM blocks (a private key printed by `cat`).
 *  How      |  scrub(text) and scrubDeep(value) take them out of what is
 *           |  about to be sent to a model or saved as a tool result;
 *           |  carriesKnownSecret(value) says whether a tool call holds a
 *           |  stored value (the gate blocks it as floor.known_secret).
 *           |  noticeOnce(runId) is true the first time a run has had
 *           |  something removed, so the person is told once.
 *  Note     |  Provider calls attach their key after this guard, so they
 *           |  are never scrubbed. Short values (under 12 characters) are
 *           |  not held: they would match ordinary words.
 * ------------------------------------------------------------------
 */

import { holdsSecret, knownSecrets, redactText } from '../obs/redact';

export const SECRET_REMOVED = '…';
export const PEM_REMOVED = '[private key removed]';

/** A whole PEM private key block, or one cut short (the output was truncated): from its BEGIN line to its END or the end of the text. */
const PEM =
  /-----BEGIN [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----[\s\S]*?(?:-----END [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----|$)/g;

export interface Scrubbed {
  text: string;
  /** Something was removed. */
  hit: boolean;
}

/** Longest first, so a value that contains another is removed whole. */
const values = () => [...knownSecrets()].sort((a, b) => b.length - a.length);

export function scrub(text: string): Scrubbed {
  if (!text) return { text, hit: false };
  let out = text;
  for (const v of values()) if (out.includes(v)) out = out.split(v).join(SECRET_REMOVED);
  out = out.replace(PEM, PEM_REMOVED);
  out = redactText(out);
  return { text: out, hit: out !== text };
}

/** Every string inside a value, scrubbed; the value is not changed in place. */
export function scrubDeep<T>(value: T): { value: T; hit: boolean } {
  let hit = false;
  const walk = (v: unknown, depth: number): unknown => {
    if (depth > 12) return v;
    if (typeof v === 'string') {
      const s = scrub(v);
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
  const value2 = walk(value, 0) as T;
  return { value: value2, hit };
}

/** Does this text (or anything inside this value) hold a stored secret's value? Key shapes are not counted here. */
export function carriesKnownSecret(value: unknown): boolean {
  const vs = values();
  if (!vs.length) return false;
  const seen: string[] = [];
  const walk = (v: unknown, depth: number) => {
    if (depth > 12) return;
    if (typeof v === 'string') seen.push(v);
    else if (Array.isArray(v)) for (const x of v) walk(x, depth + 1);
    else if (v && typeof v === 'object')
      for (const [k, x] of Object.entries(v as Record<string, unknown>)) {
        seen.push(k);
        walk(x, depth + 1);
      }
  };
  walk(value, 0);
  const text = seen.join('\n');
  return vs.some((s) => text.includes(s));
}

/**
 * QF15a: does a call's text or arguments hold a secret by shape or by context (a value labelled as a key, token,
 * secret, password or connection string, or `user:password@` in a URL)? Object keys are read as labels, so
 * `{ token: "a1b2..." }` counts. The same detector redactText masks with. Ordinary prose and code do not.
 */
export function callHoldsSecret(value: unknown, cap = 200_000): boolean {
  const lines: string[] = [];
  let size = 0;
  const walk = (v: unknown, label: string, depth: number) => {
    if (size > cap || depth > 12) return;
    if (typeof v === 'string') {
      lines.push(label ? `${label}: ${v}` : v);
      size += v.length;
    } else if (Array.isArray(v)) for (const x of v) walk(x, label, depth + 1);
    else if (v && typeof v === 'object')
      for (const [k, x] of Object.entries(v as Record<string, unknown>)) walk(x, k, depth + 1);
  };
  walk(value, '', 0);
  return lines.some((l) => holdsSecret(l));
}

/**
 * QF15a: an answer never keeps a detected secret in full. The text parts of a message with every secret masked
 * the way a request is (reasoning and tool parts are left as they are). `hit` says something was masked.
 */
export function scrubAnswer<P extends { type: string; text?: string }>(
  parts: P[],
): { parts: P[]; hit: boolean } {
  let hit = false;
  const out = parts.map((p) => {
    if (p.type !== 'text' || typeof p.text !== 'string') return p;
    const r = scrub(p.text);
    if (!r.hit) return p;
    hit = true;
    return { ...p, text: r.text };
  });
  return { parts: hit ? out : parts, hit };
}

const told = new Map<string, number>();
/** True the first time for a run: the person hears "A key was removed before it was sent" once per run. */
export function noticeOnce(runId: string | null | undefined): boolean {
  if (!runId) return true;
  if (told.has(runId)) return false;
  told.set(runId, Date.now());
  // A long-running Core does not keep every run it ever told about.
  if (told.size > 2000) for (const k of [...told.keys()].slice(0, 1000)) told.delete(k);
  return true;
}

export const SECRET_NOTICE = 'A key was removed before it was sent.';

/** Test seam. */
export function resetNotices(): void {
  told.clear();
}
