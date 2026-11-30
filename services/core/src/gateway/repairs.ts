/**
 * ------------------------------------------------------------------
 *  Title    |  Repairs in the adapter
 *  Ref      |  0.2.0 row PV4 · DESIGN.md §7 · docs/self-healing.md
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Providers are strict in small ways: an option a model
 *           |  does not take, a tool name longer than they allow, a
 *           |  tool result with no call before it, a call with no
 *           |  result after it. Each of these used to end a turn that
 *           |  was otherwise fine. The adapter repairs them and says
 *           |  so, once each, where the Why panel can show it.
 *  How      |  Pure functions. The AI SDK client (providers.ts) calls
 *           |  them around the one request it makes:
 *           |  - optionalFieldNamed(): the provider's 400 names a
 *           |    field we sent that is optional; the client drops it,
 *           |    asks again once, and remembers it for that model;
 *           |  - shortenTools(): names that break the provider's rules
 *           |    go out under a short stand-in (the same one every
 *           |    time, so the cached start holds) and come back as
 *           |    themselves;
 *           |  - repairPairs(): a result with no call is dropped, a
 *           |    call with no result is given a plain one.
 *           |  Each repair is a Repair, which the client yields as a
 *           |  `repair` chunk; the conductor notes it on the answer
 *           |  (provenance.recovered, what: 'repair').
 *  Note     |  A repair never widens anything: a dropped field is one
 *           |  the provider said it does not take; a stand-in name is
 *           |  mapped back before the call reaches permissions/decide,
 *           |  which sees the real tool and its real arguments; a
 *           |  filled result says no result was recorded, and invents
 *           |  nothing.
 * ------------------------------------------------------------------
 */

import { createHash } from 'node:crypto';
import type { RepairKind } from '@nvx/contracts';

/** One thing the adapter fixed. `subject` is the field or tool it touched. */
export interface Repair {
  kind: RepairKind;
  subject: string;
}

/* ---- optional fields ------------------------------------------------------------ */

/** The request fields a provider may refuse by name, and what each is called in the request. */
export const OPTIONAL_FIELDS = ['temperature', 'effort', 'toolChoice', 'json', 'serverTools'] as const;
export type OptionalField = (typeof OPTIONAL_FIELDS)[number];

/** The request without the fields in `drop`. */
export function withoutFields<T extends object>(r: T, drop: ReadonlySet<OptionalField>): T {
  const out = { ...r } as Record<string, unknown>;
  for (const f of drop) delete out[f];
  return out as T;
}

/** The optional fields this request carries. */
export const fieldsSent = (r: Partial<Record<OptionalField, unknown>>): Set<OptionalField> =>
  new Set(OPTIONAL_FIELDS.filter((f) => r[f] !== undefined));

/** How providers write each field's name in their errors. */
const FIELD_WORDS: Record<OptionalField, RegExp> = {
  temperature: /\btemperature\b/i,
  effort: /\b(reasoning[._ ]?effort|reasoningEffort|effort)\b/i,
  toolChoice: /\b(tool[._ ]?choice|toolChoice)\b/i,
  json: /\b(response[._ ]?format|json[._ ]?schema|structured[._ ]?output)\b/i,
  // NW1: the provider's own web search (a 400 that says it is not enabled for the account, or not for the model).
  serverTools: /\b(web[._ ]?search|web[._ ]?fetch|google[._ ]?search|grounding|server[._ ]?tools?)\b/i,
};

/** A provider saying it does not take something, not a fault with our values. */
const REFUSES =
  /unsupported|unrecognized|unrecognised|not supported|does not support|doesn't support|not allowed|extra inputs|unknown (parameter|field|argument)|invalid (parameter|argument|field)|not a valid (parameter|field)|deprecated|not enabled|cannot be combined/i;

/**
 * The optional field a provider's 400 or 422 names as one it does not take, from among the ones this request
 * sent. Null for anything else: a wrong value, a rate limit, a server fault are not repaired by leaving
 * something out. Only a field in `sent` is returned, so the retry changes something.
 */
export function optionalFieldNamed(err: unknown, sent: ReadonlySet<OptionalField>): OptionalField | null {
  const e = err as { status?: number; statusCode?: number; message?: string } | null;
  const status = e?.status ?? e?.statusCode;
  if (status !== 400 && status !== 422) return null;
  const text = e?.message ?? '';
  if (!REFUSES.test(text)) return null;
  for (const field of sent) if (FIELD_WORDS[field].test(text)) return field;
  return null;
}

/** What each model has been found not to take, in this process. */
export class RefusedFields {
  private readonly byModel = new Map<string, Set<OptionalField>>();
  for(model: string): ReadonlySet<OptionalField> {
    return this.byModel.get(model) ?? new Set();
  }
  add(model: string, field: OptionalField): void {
    const set = this.byModel.get(model) ?? new Set<OptionalField>();
    set.add(field);
    this.byModel.set(model, set);
  }
}

/* ---- tool names ----------------------------------------------------------------- */

export interface NameRule {
  max: number;
  /** What a whole name must match. */
  ok: RegExp;
  /** What to put where a character is not allowed. */
  bad: RegExp;
}

const PLAIN: NameRule = { max: 64, ok: /^[A-Za-z0-9_-]+$/, bad: /[^A-Za-z0-9_-]/g };
const GOOGLE: NameRule = { max: 64, ok: /^[A-Za-z_][A-Za-z0-9_.:-]*$/, bad: /[^A-Za-z0-9_.:-]/g };

/** Each provider's rule for a tool's name. The ones not listed take the plain rule (64 of letters, digits, _ and -). */
export function nameRuleFor(provider: string): NameRule {
  if (provider === 'google' || provider === 'vertex') return GOOGLE;
  return PLAIN;
}

/** The stand-in for a name: its allowed start, a short hash of the whole name, so two long names never meet. */
export function standIn(name: string, rule: NameRule): string {
  const hash = createHash('sha256').update(name).digest('hex').slice(0, 8);
  let base = name.replace(rule.bad, '_');
  if (!/^[A-Za-z_]/.test(base)) base = `t_${base}`;
  return `${base.slice(0, rule.max - hash.length - 1)}_${hash}`;
}

export interface Shortening {
  /** The name to send for a real one (the same name when it needed no change). */
  out(name: string): string;
  /** The real name for one the provider sends back. */
  back(name: string): string;
  /** What was changed. */
  repairs: Repair[];
}

/** Make the map for a set of tool names. Names that already fit are left alone. */
export function shortenTools(names: Iterable<string>, rule: NameRule): Shortening {
  const forward = new Map<string, string>();
  const reverse = new Map<string, string>();
  const repairs: Repair[] = [];
  for (const name of new Set(names)) {
    if (name.length <= rule.max && rule.ok.test(name)) continue;
    const short = standIn(name, rule);
    forward.set(name, short);
    reverse.set(short, name);
    repairs.push({ kind: 'tool_name_shortened', subject: name });
  }
  return {
    out: (n) => forward.get(n) ?? n,
    back: (n) => reverse.get(n) ?? n,
    repairs,
  };
}

/* ---- calls and results ---------------------------------------------------------- */

interface PairCall {
  type: 'tool-call';
  toolCallId: string;
  toolName: string;
}
interface PairResult {
  type: 'tool-result';
  toolCallId: string;
  toolName: string;
  output: { type: 'text'; value: string };
}
interface PairContent {
  type: string;
  toolCallId?: string;
  toolName?: string;
}
interface PairMessage {
  role: string;
  content: unknown;
}

/** The words a filled result carries. It says what is true: nothing was recorded. */
export const NO_RESULT_RECORDED = 'No result was recorded for this call.';

const contentOf = (m: PairMessage): PairContent[] =>
  Array.isArray(m.content) ? (m.content as PairContent[]) : [];

/**
 * A result with no call before it is dropped, and a call with no result after it is given one that says none
 * was recorded. A tool message left with nothing in it goes. Messages with nothing to repair are returned as
 * they were, so the bytes a provider cached stay the same.
 */
export function repairPairs<M extends PairMessage>(messages: M[]): { messages: M[]; repairs: Repair[] } {
  const repairs: Repair[] = [];
  const called = new Set<string>();
  const kept: M[] = [];
  for (const m of messages) {
    if (m.role === 'assistant') {
      for (const c of contentOf(m)) if (c.type === 'tool-call' && c.toolCallId) called.add(c.toolCallId);
      kept.push(m);
    } else if (m.role === 'tool') {
      const content = contentOf(m);
      const live = content.filter(
        (c) => c.type !== 'tool-result' || (c.toolCallId && called.has(c.toolCallId)),
      );
      for (const c of content)
        if (c.type === 'tool-result' && !live.includes(c))
          repairs.push({ kind: 'orphan_result_dropped', subject: c.toolName ?? 'tool' });
      if (live.length === content.length) kept.push(m);
      else if (live.length > 0) kept.push({ ...m, content: live });
    } else kept.push(m);
  }

  const out: M[] = [];
  for (let i = 0; i < kept.length; i++) {
    const m = kept[i] as M;
    out.push(m);
    if (m.role !== 'assistant') continue;
    const calls = contentOf(m).filter((c): c is PairCall => c.type === 'tool-call' && !!c.toolCallId);
    if (calls.length === 0) continue;
    // The results that follow, up to the next message that is not a tool message.
    let end = i + 1;
    const answered = new Set<string>();
    while (end < kept.length && (kept[end] as M).role === 'tool') {
      for (const c of contentOf(kept[end] as M))
        if (c.type === 'tool-result' && c.toolCallId) answered.add(c.toolCallId);
      end++;
    }
    const missing = calls.filter((c) => !answered.has(c.toolCallId));
    if (missing.length === 0) continue;
    const filled: PairResult[] = missing.map((c) => ({
      type: 'tool-result',
      toolCallId: c.toolCallId,
      toolName: c.toolName,
      output: { type: 'text', value: NO_RESULT_RECORDED },
    }));
    for (const c of missing) repairs.push({ kind: 'missing_result_filled', subject: c.toolName });
    const next = kept[i + 1] as M | undefined;
    if (next?.role === 'tool') {
      // Put them with the results that are there.
      kept[i + 1] = { ...next, content: [...contentOf(next), ...filled] } as M;
    } else {
      out.push({ role: 'tool', content: filled } as unknown as M);
    }
  }
  return { messages: out, repairs };
}

/** The `Recovered.reason` for a repair: its kind and what it touched, within the 40 characters the receipt keeps. */
export function repairReason(r: Repair): string {
  return `${r.kind}:${r.subject}`.slice(0, 40);
}
