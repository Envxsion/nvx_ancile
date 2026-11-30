/**
 * ------------------------------------------------------------------
 *  Title    |  The engine contract
 *  Ref      |  WB2 §3 (One engine contract) · docs/search.md
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  What every search engine declares, so adding one is a
 *           |  reviewed file of data plus a small adapter: its id, the
 *           |  kinds of question it serves, how to build a request and
 *           |  read the reply, its limits, whether it needs a key, its
 *           |  terms in a line with a link, and how it identifies us.
 *  How      |  An adapter never fetches by itself: it builds requests
 *           |  and parses replies, and the layer sends them (honest
 *           |  User-Agent, the proxy, the address checks, the rate).
 *           |  A reply that does not have the shape an adapter expects
 *           |  throws ShapeError, which rests the engine with a Health
 *           |  note. Our own design, from studying how metasearch
 *           |  engines are built; no code from any of them.
 *  Note     |  TODO(phase-5): XP0 lets an extension add an engine; the
 *           |  signed engine list served by nvx.sh (WB2 §7) can rest or
 *           |  remove one without a release.
 * ------------------------------------------------------------------
 */

import {
  AncileError,
  type DdgsReply,
  type DdgsRequestInput,
  type WebAnswer,
  type WebEngineId,
  type WebEngineTier,
  type WebResultType,
  type WebSearchKind,
} from '@nvx/contracts';

/** One request an adapter wants sent. */
export interface EngineRequest {
  url: string;
  method?: 'GET' | 'POST';
  headers?: Record<string, string>;
  /** JSON or form text. */
  body?: string;
}

/** What came back, read to text (the layer caps its size). */
export interface EngineReply {
  status: number;
  headers: Headers;
  text: string;
}

/** One result as an engine gave it, before merging. */
export interface RawResult {
  url: string;
  title: string;
  snippet: string;
  type?: WebResultType;
  published?: string | null;
  authors?: string[];
}

export interface Parsed {
  results: RawResult[];
  answers?: Omit<WebAnswer, 'engine'>[];
  /** Stack Exchange's `backoff`: wait this long before the next request (seconds). */
  backoffS?: number;
  /** Diagnostics for the engine's row in the reply: DDGS names the backends it skipped, and why. */
  notes?: string[];
}

/** Asks the Knowledge service for a DDGS search (the layer rate-gates it and adds Core's proxy). */
export type DdgsCall = (req: DdgsRequestInput) => Promise<DdgsReply>;

export interface EngineCtx {
  query: string;
  kind: WebSearchKind;
  max: number;
  /** The person's key, when the engine takes one and it is set. */
  key?: string | undefined;
  /** The person's contact address, only when they entered one and the engine asks for it. */
  contact?: string | null | undefined;
  /** SearXNG: its base address. */
  baseUrl?: string | undefined;
  /** DDGS: the call to the Knowledge service, when it is wired. */
  ddgs?: DdgsCall | undefined;
}

/** Sends one request through the layer (it adds the User-Agent and every check). */
export type Send = (req: EngineRequest) => Promise<EngineReply>;

export interface Engine {
  id: WebEngineId;
  name: string;
  kinds: readonly WebSearchKind[];
  tier: WebEngineTier;
  key: 'none' | 'optional' | 'required';
  /** The polite rate, from the engine's own published figure (cited in each adapter). */
  rate: {
    /** Least time between two requests. */
    minIntervalMs: number;
    /** Requests in flight at once. */
    concurrency: number;
    /** With a contact address the engine allows more (Crossref's polite pool, Open Library identified). */
    withContactMs?: number;
    /** With a key the engine allows more. */
    withKeyMs?: number;
  };
  /** Allowances counted locally; the engine rests at 90%. */
  quota?: { day?: number; month?: number; dayWithKey?: number };
  /** About what one query costs past any free allowance (paid engines only); null when unknown. */
  costPerQueryUsd?: number | null;
  /** The terms in one line, and the page. */
  terms: string;
  termsUrl: string;
  /** The terms limit commercial use: only ever the person's own key (WB2 §2). */
  nonCommercial?: boolean;
  /** How long its results may be kept, within its licence. 0: never cached. */
  cacheTtlMs: number;
  /** It asks for a contact address (sent only when the person entered one). */
  asksContact?: boolean;
  /** Its weight in ranking: primary sources a little above general indexes. */
  weight: number;
  /** Ask it, with `send` for each request; most adapters make one request. */
  search(ctx: EngineCtx, send: Send): Promise<Parsed>;
  /** A 401 or 403 means something more specific than a refused key (SearXNG: its JSON output is off). */
  onRefused?(status: number): Error | undefined;
}

/** The reply was not what this adapter knows: the engine changed its shape. */
export class ShapeError extends Error {
  constructor(engine: string, detail: string) {
    super(`${engine}: ${detail}`);
    this.name = 'ShapeError';
  }
}

/** The engine is asking a person to prove they are not a robot, or blocked us: never solved, never evaded. */
export class BotCheckError extends Error {
  constructor(engine: string) {
    super(`${engine} answered with a bot check`);
    this.name = 'BotCheckError';
  }
}

/* ---- how a request can fail, for the layer's health rules ---------------------- */

/** Our own rate gate held the request back. */
export class Throttled extends Error {}
/** A 429, or a 503 with Retry-After: rest for that long. */
export class RateLimited extends Error {
  constructor(readonly ms: number) {
    super('rate limited');
  }
}
/** A 401 or 403: the key (or the request) was refused. */
export class KeyRefused extends Error {}
/** A server error or a reply that is not an answer. */
export class Unanswered extends Error {}

/**
 * An engine that must rest, with the words to say why (a user-facing AncileError). DDGS uses it when every
 * backend throttled or showed a robot check; SearXNG when its JSON output is off. Nothing is solved or got
 * round: the engine is left alone for `ms`.
 */
export class EngineRested extends AncileError {
  constructor(
    readonly reason: 'rate' | 'captcha' | 'parse',
    readonly ms: number,
    init: { code: string; title: string; hint: string; status?: number },
  ) {
    super({ ...init, status: init.status ?? 503, errorClass: 'capacity', retryable: false });
  }
}

/* ---- helpers every adapter shares --------------------------------------------- */

const ENTITY: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  hellip: '…',
  mdash: '\u2014',
  ndash: '–',
  rsquo: '’',
  lsquo: '‘',
  rdquo: '”',
  ldquo: '“',
};

/** HTML entities in a string, decoded (numeric and the common named ones). */
export function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
    if (e[0] === '#') {
      const n = e[1] === 'x' || e[1] === 'X' ? Number.parseInt(e.slice(2), 16) : Number(e.slice(1));
      return Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : m;
    }
    return ENTITY[e.toLowerCase()] ?? m;
  });
}

/** Text without tags or entities, on one line, at most `max` characters. */
export function plain(v: unknown, max = 400): string {
  if (typeof v !== 'string') return '';
  return decodeEntities(v.replace(/<[^>]*>/g, ' '))
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);
}

/** A public http(s) address, or null. */
export function httpUrl(v: unknown): string | null {
  if (typeof v !== 'string') return null;
  const t = v.trim();
  return /^https?:\/\/[^\s]+$/i.test(t) ? t.slice(0, 2_000) : null;
}

/** JSON from a reply, or a ShapeError. */
export function json(engine: string, reply: EngineReply): unknown {
  try {
    return JSON.parse(reply.text);
  } catch {
    throw new ShapeError(engine, 'the reply was not JSON');
  }
}

/** An array at `v`, or a ShapeError naming what was expected. */
export function list(engine: string, v: unknown, what: string): unknown[] {
  if (!Array.isArray(v)) throw new ShapeError(engine, `no ${what} list in the reply`);
  return v;
}

export const obj = (v: unknown): Record<string, unknown> =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {};

/** A query string from pairs, skipping empty values. */
export function qs(params: Record<string, string | number | undefined | null>): string {
  const u = new URLSearchParams();
  for (const [k, v] of Object.entries(params))
    if (v !== undefined && v !== null && v !== '') u.set(k, String(v));
  return u.toString();
}

/** An ISO date from a year, a date string or parts; null when there is none. */
export function isoDate(v: unknown): string | null {
  if (typeof v === 'number' && v > 1000 && v < 3000) return `${v}`;
  if (typeof v !== 'string' || !v.trim()) return null;
  const t = v.trim().replace(/^(\d{4})\/(\d{2})\/(\d{2})/, '$1-$2-$3');
  if (/^\d{4}(-\d{2}(-\d{2})?)?/.test(t)) return t.slice(0, 10);
  const d = Date.parse(t);
  return Number.isNaN(d) ? null : new Date(d).toISOString().slice(0, 10);
}

/** One adapter that makes one request and reads one reply. */
export function oneRequest(
  build: (ctx: EngineCtx) => EngineRequest,
  parse: (reply: EngineReply, ctx: EngineCtx) => Parsed,
): Engine['search'] {
  return async (ctx, send) => parse(await send(build(ctx)), ctx);
}

export const HOUR = 3_600_000;
export const DAY = 24 * HOUR;
