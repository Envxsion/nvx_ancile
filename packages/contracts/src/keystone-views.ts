/**
 * ------------------------------------------------------------------
 *  Title    |  Keystone: matching a question to a view
 *  Ref      |  K4 · DI3c · spec DI3 §6.1 (rung 1)
 *  ID       |  contracts
 * ------------------------------------------------------------------
 *  Purpose  |  "spend by model this week" and "my runs today" are asked
 *           |  of Ancile's own data, not of a model. A view declares a
 *           |  few phrases; this reads the words a person typed, finds
 *           |  the one view they name and the parameters they set (how
 *           |  far back, by what), and says so in a short label. No
 *           |  model, no network, the same answer every time.
 *  How      |  Pure. The text is folded, the time words are read by the
 *           |  same reader the bar's grammar uses (time-words.ts), and
 *           |  the filler is dropped ("show me", "my", "what did").
 *           |  A view matches when every word of one of its phrases is
 *           |  present and NOTHING else is left over: a question with a
 *           |  word the view does not know ("what is the cost of the
 *           |  sky") is not matched, so it goes to a model instead of
 *           |  drawing a chart that does not answer it. Two views that
 *           |  fit equally well match nothing: it never guesses. One
 *           |  word alone does not match (that is a search), unless a
 *           |  time word comes with it.
 *           |  K5b: a view with `symbols` is a stock lookup. It names
 *           |  companies or tickers (keystone-stocks.ts), needs a stock
 *           |  cue ("stock", "price", "vs") and nothing else left over,
 *           |  and takes how far back from the time words.
 *  Note     |  The Cockpit uses it to offer the row and Core uses it to
 *           |  answer, over the same list (GET /keystone/views), so what
 *           |  the row promises is what Enter does.
 * ------------------------------------------------------------------
 */

import { z } from 'zod';
import { readStockWords } from './keystone-stocks';
import { daysBack, readTime } from './time-words';

export type ViewParamValue = string | number | boolean;

/** How the words of a question set a view's parameters. */
export const KeystoneViewParams = z
  .object({
    /** The values used when the words say nothing. */
    defaults: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])),
    /** Words that choose a value: { by: { model: ['model', 'models'], job: ['job'] } }. */
    words: z.record(z.string(), z.record(z.string(), z.array(z.string()))).optional(),
    /** The time words set this parameter: a number of days, rounded up to a step the view offers. */
    time: z.object({ param: z.string(), steps: z.array(z.number().int().positive()).min(1) }).optional(),
    /**
     * What the row says it will draw, with the parameters in braces: "{measure} by {by}, {window}". `{window}` is
     * the time parameter in words ("last 7 days"); `names` turns a value into the word shown ("cost" is "Spend").
     * Absent: the view's title and its window.
     */
    label: z.string().max(80).optional(),
    names: z.record(z.string(), z.record(z.string(), z.string().max(40))).optional(),
    /**
     * K5: a lookup that takes a few free words from the question (a place). Each pattern is words with `{x}` where
     * the captured words sit: "weather in {x}". The words become the parameter `param`.
     */
    capture: z
      .object({
        param: z.string().min(1).max(30),
        patterns: z
          .array(
            z
              .string()
              .min(3)
              .max(60)
              .refine((p) => p.includes('{x}'), 'a pattern holds {x}'),
          )
          .min(1)
          .max(30),
        /** The most words taken (a place is one to five). */
        words: z.number().int().min(1).max(8).optional(),
      })
      .strict()
      .optional(),
    /**
     * K5b: a lookup that names companies or tickers (keystone-stocks.ts). The tickers become the parameter `param`
     * ("AAPL, MSFT"); the time words set the `time` parameter. More than `max` tickers match nothing.
     */
    symbols: z
      .object({ param: z.string().min(1).max(30), max: z.number().int().min(1).max(6).optional() })
      .strict()
      .optional(),
  })
  .strict();
export type KeystoneViewParams = z.infer<typeof KeystoneViewParams>;

export const KeystoneViewDecl = z
  .object({
    /** The view's id in the registry: `usage.spend`. */
    id: z.string().min(1).max(60),
    /** What the row says: "Spend by model". Sentence case. */
    title: z.string().min(1).max(60),
    /** Each phrase is words that must all be present, in any order. */
    phrases: z.array(z.string().min(1).max(60)).min(1).max(40),
    /** Where the data comes from, for the line under the surface: "your usage records". */
    from: z.string().min(1).max(60).optional(),
    params: KeystoneViewParams,
  })
  .strict();
export type KeystoneViewDecl = z.infer<typeof KeystoneViewDecl>;

/** GET /keystone/views: what the bar may offer without asking a model. */
export const KeystoneViewList = z.object({ views: z.array(KeystoneViewDecl) });
export type KeystoneViewList = z.infer<typeof KeystoneViewList>;

export interface KeystoneViewMatch {
  id: string;
  title: string;
  params: Record<string, ViewParamValue>;
  /** What will be drawn, in words: "Spend by model, last 7 days". */
  label: string;
}

/** Words that carry no meaning of their own in a request for a view. */
const FILLER = new Set(
  (
    'a an the my me i our we you your please can could would will show give get draw chart graph plot ' +
    'see view display list what whats which how much many did do does is are was were of for in on at ' +
    'by per over with all and to from so far now just this that these those it here there'
  ).split(' '),
);

/** A rough stem, so "spending" meets "spend" and "runs" meets "run". */
const stem = (w: string): string => {
  let s = w;
  if (s.length > 3 && s.endsWith('s') && !s.endsWith('ss')) s = s.slice(0, -1);
  if (s.length > 5 && s.endsWith('ing')) s = s.slice(0, -3);
  else if (s.length > 4 && s.endsWith('ed')) s = s.slice(0, -2);
  return s;
};

const tokens = (text: string): string[] =>
  text
    .toLowerCase()
    .replace(/['’]/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .split(' ')
    .filter(Boolean);

/** "today", "last 7 days", "last 30 days": the window a number of days names. */
export const windowWords = (days: number): string =>
  days === 1 ? 'today' : days === 7 ? 'last 7 days' : `last ${days} days`;

/** The smallest step that holds `needed` days (the largest, when none does). */
const roundUp = (needed: number, steps: readonly number[]): number => {
  const sorted = [...steps].sort((a, b) => a - b);
  return sorted.find((s) => s >= needed) ?? (sorted.at(-1) as number);
};

/* ---- K5: a lookup that takes a few words from the question (a place) -------------------------------------------- */

/** What a person may say around the words that matter: "what's the weather in X right now, please". */
const PREFACE =
  "(?:(?:please|can you|could you|would you|tell me|show me|give me|get me|what'?s|what is|what are|whats|how'?s|how is)\\s+)*(?:the\\s+)?";
const TAIL = '(?:\\s+(?:today|now|right now|currently|at the moment|like|please))*';

/** Words that mean the question is about something other than a named place (a time, a person, a question word). */
const NOT_A_PLACE = new Set(
  (
    'what whats how hows is are was were will it its today tonight tomorrow yesterday now here there me my you your ' +
    'outside forecast weather rain raining report please can could would do does i we this that week weekend month ' +
    'morning afternoon evening night next later monday tuesday wednesday thursday friday saturday sunday hourly daily'
  ).split(' '),
);
const SMALL = new Set(['of', 'on', 'the', 'de', 'la', 'le', 'du', 'del', 'upon', 'and', 'in', 'am', 'an']);
const PATTERNS = new Map<string, RegExp>();

const patternRegex = (pattern: string): RegExp => {
  const hit = PATTERNS.get(pattern);
  if (hit) return hit;
  const [before = '', after = ''] = pattern.split('{x}').map((part) =>
    part
      .trim()
      .split(/\s+/)
      .filter(Boolean)
      .map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
      .join('\\s+'),
  );
  const re = new RegExp(
    `^\\s*${PREFACE}${before ? `${before}\\s+` : ''}(.{1,60}?)${after ? `\\s+${after}` : ''}${TAIL}\\s*[?.!]*\\s*$`,
    'iu',
  );
  if (PATTERNS.size >= 200) PATTERNS.delete(PATTERNS.keys().next().value as string);
  PATTERNS.set(pattern, re);
  return re;
};

/** "melbourne" is shown as "Melbourne", "stoke on trent" as "Stoke on Trent"; what a person capitalised is kept. */
const shown = (words: string): string =>
  words === words.toLowerCase()
    ? words
        .split(' ')
        .map((w, i) => (i > 0 && SMALL.has(w) ? w : w.charAt(0).toUpperCase() + w.slice(1)))
        .join(' ')
    : words;

/** The words a pattern takes from a question, or null when they are not a place's name. Pure. */
export function captureWords(text: string, patterns: readonly string[], maxWords = 5): string | null {
  const t = text.trim();
  if (!t || t.length > 200) return null;
  for (const pattern of patterns) {
    const m = patternRegex(pattern).exec(t);
    const raw = m?.[1]?.trim().replace(/^(?:the|a)\s+/i, '');
    if (!raw) continue;
    if (!/^[\p{L}\p{M}0-9 ,'’.-]+$/u.test(raw)) continue;
    const words = raw.split(/[\s,]+/).filter(Boolean);
    if (!words.length || words.length > maxWords) continue;
    if (words.length === 1 && /^(?:the|an?)$/i.test(words[0] ?? '')) continue;
    if (words.some((w) => NOT_A_PLACE.has(w.toLowerCase().replace(/[^\p{L}]/gu, '')))) continue;
    return shown(raw.replace(/\s*,\s*/g, ', ').replace(/\s+/g, ' '));
  }
  return null;
}

/** The first lookup in the list whose patterns the question fits, with the words it takes. */
function matchCapture(text: string, decls: readonly KeystoneViewDecl[]): KeystoneViewMatch | null {
  for (const decl of decls) {
    const cap = decl.params.capture;
    if (!cap) continue;
    const value = captureWords(text, cap.patterns, cap.words ?? 5);
    if (!value) continue;
    const params: Record<string, ViewParamValue> = { ...decl.params.defaults, [cap.param]: value };
    return { id: decl.id, title: decl.title, params, label: viewLabel(decl, params) };
  }
  return null;
}

/* ---- K5b: a lookup that names companies or tickers (a stock comparison) ---------------------------------------- */

/** Words that say the question is about a stock as a market quote, and not about a thing. */
const STOCK_CUES = new Set(
  (
    'stock stocks share shares price prices ticker tickers volatility volatile volatilities quote quotes ' +
    'performance perform performed performing'
  ).split(' '),
);
/** Words that say "put these side by side". With two tickers typed in capitals they are cue enough. */
const COMPARE_CUES = new Set('vs versus compare compared comparison against between'.split(' '));
/** Words a stock question may carry besides the names and the cues, and still be only that question. */
const STOCK_FILLER = new Set(
  (
    'has have had been done doing do does trading traded market equity equities close closing change changed ' +
    'return returns gain gained loss lost volume moved moving trend value worth up down higher lower better worse ' +
    'each other both history historical year years twelve'
  ).split(' '),
);
/** The year words the shared time reader does not know. */
const YEAR_WORDS = /\b(?:so far )?(?:this year|year to date|ytd|(?:over )?the past year|past year)\b/;

/** The days a stock question asks for (null: it did not say), and the words that are left. `refuse`: a window that does not end today. */
function stockWindow(rawRest: string, now: Date): { days: number | null; rest: string } | 'refuse' {
  // "over 3 months", "for 6 weeks", "across 2 years" name a window that ends today, as "the last 3 months" does
  // (a comparison over 3 months once went to a model that could not see prices).
  const rest = rawRest.replace(
    /\b(?:over|for|across|during|within)\s+(?:a|one|\d+|two|three|four|five|six|nine|twelve)\s+(?:days?|weeks?|months?|years?)\b/g,
    (m) => `the last ${m.replace(/^\S+\s+/, '').replace(/^(?:a|one)\s/, '1 ')}`,
  );
  const year = YEAR_WORDS.exec(rest);
  if (year) {
    const stripped = `${rest.slice(0, year.index)} ${rest.slice(year.index + year[0].length)}`
      .replace(/\s+/g, ' ')
      .trim();
    const toDate = /ytd|year to date|this year/.test(year[0]);
    return { days: toDate ? daysBack(`${now.getFullYear()}-01-01`, now) : 365, rest: stripped };
  }
  const timed = readTime(rest, now);
  if (!timed.range) return { days: null, rest };
  if (!timed.range.from || timed.range.to) return 'refuse';
  // "this month" is a month of prices, whatever day of the month it is.
  const days = timed.range.words === 'from this month' ? 30 : daysWanted(timed.range, now);
  return { days, rest: timed.rest };
}

function matchSymbols(text: string, decls: readonly KeystoneViewDecl[], now: Date): KeystoneViewMatch | null {
  for (const decl of decls) {
    const sym = decl.params.symbols;
    if (!sym) continue;
    const read = readStockWords(text);
    if (!read || read.tickers.length > (sym.max ?? 4)) continue;
    const window = stockWindow(read.left.join(' '), now);
    if (window === 'refuse') continue;
    const words = tokens(window.rest);
    const cue = words.some((w) => STOCK_CUES.has(w));
    const compare = read.typed >= 2 && words.some((w) => COMPARE_CUES.has(w));
    if (!cue && !compare) continue;
    // Anything else in the question is a different question ("the price of a Tesla Model 3"): leave it to a model.
    if (!words.every((w) => FILLER.has(w) || STOCK_CUES.has(w) || COMPARE_CUES.has(w) || STOCK_FILLER.has(w)))
      continue;
    const params: Record<string, ViewParamValue> = {
      ...decl.params.defaults,
      [sym.param]: read.tickers.join(', '),
    };
    const time = decl.params.time;
    if (time && window.days !== null) {
      // Under three weeks of prices is too little to call a volatility: that is not this view's question.
      if (window.days < 20) continue;
      params[time.param] = roundUp(window.days, time.steps);
    }
    return { id: decl.id, title: decl.title, params, label: viewLabel(decl, params) };
  }
  return null;
}

interface Hit {
  decl: KeystoneViewDecl;
  score: number;
  params: Record<string, ViewParamValue>;
  /** Words (stems) the match accounted for. */
  used: Set<string>;
}

/** A value from the words, as the type of its default (a true or a number is not the word "true" or "30"). */
const typed = (was: ViewParamValue | undefined, value: string): ViewParamValue =>
  typeof was === 'boolean' ? value === 'true' : typeof was === 'number' ? Number(value) : value;

/** The parameters the words set (the time words and the words that choose a value), over the defaults. */
function paramsFrom(
  decl: KeystoneViewDecl,
  words: string[],
  days: number | null,
  used: Set<string>,
): { params: Record<string, ViewParamValue>; hits: number } {
  const have = new Set(words.map(stem));
  const params: Record<string, ViewParamValue> = { ...decl.params.defaults };
  let hits = 0;
  for (const [param, byValue] of Object.entries(decl.params.words ?? {})) {
    for (const [value, spoken] of Object.entries(byValue)) {
      const found = spoken.map((s) => tokens(s).map(stem)).find((need) => need.every((w) => have.has(w)));
      if (!found) continue;
      params[param] = typed(decl.params.defaults[param], value);
      for (const w of found) used.add(w);
      hits += 1;
      break;
    }
  }
  if (decl.params.time && days !== null) {
    params[decl.params.time.param] = roundUp(days, decl.params.time.steps);
    hits += 1;
  }
  return { params, hits };
}

/**
 * The words a phrase needs. A view's phrases are whole sentences ("what did this cost", "usage this week"): the
 * filler and the time words in them are not what names the view, so a person who types "cost" and "this week" is read
 * the same as one who types the sentence. A phrase of nothing but filler keeps its words.
 */
function needs(phrase: string, now: Date): { need: string[]; raw: string[] } {
  // What a phrase needs does not depend on the day, and the bar asks on every key: keep the last few hundred.
  const hit = NEEDS.get(phrase);
  if (hit) return hit;
  const all = tokens(readTime(tokens(phrase).join(' '), now).rest);
  const kept = all.filter((w) => !FILLER.has(w));
  const own = kept.length ? kept : all;
  const out = { need: own.map(stem), raw: all.map(stem) };
  if (NEEDS.size >= 400) NEEDS.delete(NEEDS.keys().next().value as string);
  NEEDS.set(phrase, out);
  return out;
}
const NEEDS = new Map<string, { need: string[]; raw: string[] }>();

function tryDecl(decl: KeystoneViewDecl, words: string[], days: number | null, now: Date): Hit | null {
  const have = new Set(words.map(stem));
  let best: { need: string[]; complete: number } | null = null;
  for (const phrase of decl.phrases) {
    const { need, raw } = needs(phrase, now);
    if (!need.length || !need.every((w) => have.has(w))) continue;
    // A phrase said whole ("what did the last run do") is more specific than one that shares its words.
    const complete = raw.every((w) => have.has(w)) ? raw.length : 0;
    if (
      !best ||
      need.length > best.need.length ||
      (need.length === best.need.length && complete > best.complete)
    )
      best = { need, complete };
  }
  if (!best) return null;
  const used = new Set(best.need);
  const { params, hits } = paramsFrom(decl, words, days, used);
  const left = words.filter((w) => !FILLER.has(w) && !used.has(stem(w)));
  if (left.length) return null;
  return { decl, score: best.need.length * 2 + hits + best.complete / 100, params, used };
}

/** The days a range asks for: "last 30 days" is thirty of them, "this week" runs from Monday to today. */
function daysWanted(range: { from?: string; words: string }, now: Date): number | null {
  if (!range.from) return null;
  const n = daysBack(range.from, now);
  return range.words.startsWith('from the past') ? Math.max(1, n - 1) : n;
}

/**
 * The parameters for a view that something other than the phrases chose (a decision model): the time words and
 * the words that set a value, over the defaults. A window that cannot be a window back from today is ignored.
 */
export function matchViewParams(
  decl: KeystoneViewDecl,
  text: string,
  now: Date = new Date(),
): Record<string, ViewParamValue> {
  const timed = readTime(tokens(text).join(' '), now);
  const usable = timed.range?.from && !timed.range.to ? timed.range : null;
  const days = usable ? daysWanted(usable, now) : null;
  return paramsFrom(decl, tokens(timed.rest), days, new Set()).params;
}

/** The label of what a match draws: its template when it has one, else its title and, where it has one, its window. */
export function viewLabel(decl: KeystoneViewDecl, params: Record<string, ViewParamValue>): string {
  const t = decl.params.time;
  const days = t ? params[t.param] : undefined;
  const window = typeof days === 'number' ? windowWords(days) : '';
  const template = decl.params.label;
  if (!template) return window ? `${decl.title}, ${window}` : decl.title;
  return template
    .replace(/\{(\w+)\}/g, (_, key: string) => {
      if (key === 'window') return window;
      const v = params[key];
      return v === undefined ? '' : (decl.params.names?.[key]?.[String(v)] ?? String(v));
    })
    .replace(/\s+,/g, ',')
    .replace(/,\s*$/, '')
    .trim();
}

/**
 * The one view these words name, or null. `now` is the person's clock (the time words are the days they see).
 * Never throws: whatever is typed is either a match or nothing.
 */
export function matchView(
  text: string,
  decls: readonly KeystoneViewDecl[],
  now: Date = new Date(),
): KeystoneViewMatch | null {
  const folded = tokens(text).join(' ');
  if (!folded || folded.length > 200) return null;
  // K5: "weather in Melbourne" names a place, not a time or a measure: lookups read their own words first.
  const looked = matchCapture(text, decls) ?? matchSymbols(text, decls, now);
  if (looked) return looked;
  const timed = readTime(folded, now);
  // A view draws a window that ends today. "older than a month" has no start and "yesterday", "last week" and
  // "last month" end before today: asking for one and being shown the last 7 days would be a different answer.
  if (timed.range && (!timed.range.from || timed.range.to)) return null;
  const days = timed.range ? daysWanted(timed.range, now) : null;
  const words = tokens(timed.rest);
  // One word alone is a search, not a request, unless a time word comes with it.
  if (words.length + (timed.range ? 1 : 0) < 2) return null;
  // A stock lookup matches only through the names and tickers it reads (matchSymbols), never by its phrases.
  const hits = decls
    .filter((d) => !d.params.symbols)
    .map((d) => tryDecl(d, words, days, now))
    .filter((h): h is Hit => h !== null);
  if (!hits.length) return null;
  hits.sort((a, b) => b.score - a.score);
  const [first, second] = hits as [Hit, Hit | undefined];
  if (second && second.score === first.score && second.decl.id !== first.decl.id) return null;
  return {
    id: first.decl.id,
    title: first.decl.title,
    params: first.params,
    label: viewLabel(first.decl, first.params),
  };
}
