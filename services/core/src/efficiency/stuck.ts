/**
 * ------------------------------------------------------------------
 *  Title    |  The stuck check: rules
 *  Ref      |  RF1a · DESIGN.md §1.3
 *           |  (tool loop) · contracts/efficiency.ts STUCK_RULES
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Notice a turn that keeps hitting the same kind of
 *           |  failure, even through different calls, and send it one
 *           |  short redirect; if it is still stuck after that, tell
 *           |  the person. Never stop the turn: LB1 (loopguard.ts)
 *           |  stays the backstop for identical failing calls.
 *  How      |  Pure functions over a small state kept in the turn's
 *           |  checkpoint. Each settled tool result is observed: a
 *           |  failure gets a signature (its first error line with
 *           |  paths, numbers and addresses taken out, hashed), and a
 *           |  signature seen before in the stretch is a repeat.
 *           |  The free gate opens on repeats, or on 8 failures in 18
 *           |  calls; failures that keep changing are progress. Then a
 *           |  decider is asked (stuck-judge.ts), spaced 5 to 20 calls
 *           |  apart and backing off while the turn is productive. At
 *           |  70% or more: one redirect per turn, and the stretch
 *           |  starts again; a second stuck verdict tells the person.
 *           |  An unsure answer spares the turn.
 *  Note     |  Ported from TokenEconomizer's loop guard (Microsoft,
 *           |  Apache-2.0; loopguard/state.py, loopguard/rules.py),
 *           |  rewritten in TypeScript: the thresholds, the failure
 *           |  signature, the gate, the spacing and the redirect-once
 *           |  ladder. Changed: the person sees every redirect, and a
 *           |  strong repeat alone (the free check) can redirect when
 *           |  no decider may be asked (a private notebook).
 *           |  TODO(phase-5): LB4's Plan, Build, Review hands the
 *           |  verdict to its reviewer instead of redirecting
 *           |  (`StuckHandOver` in service.ts).
 * ------------------------------------------------------------------
 */

import { createHash } from 'node:crypto';
import { STUCK_RULES, type StuckAct, type StuckBasis, type StuckNote } from '@nvx/contracts';

export type StuckRules = typeof STUCK_RULES;

/** One stretch of the turn: since it began, or since the last redirect. */
export interface StuckStretch {
  calls: number;
  failures: number;
  /** Failures whose signature was already seen in this stretch. */
  repeats: number;
  /** Signature → times seen (at most 64 kept). */
  sigs: Record<string, number>;
}

export interface StuckState {
  /** Tool calls observed in the whole turn (polls and declines are not counted). */
  calls: number;
  stretch: StuckStretch;
  /** Calls between two asks now, and the call at which the next ask may go. */
  gap: number;
  nextAt: number;
  redirects: number;
  /** The person was told; nothing more is asked in this turn. */
  told: boolean;
  /** The last calls, for the digest: tool, ok, signature. Never arguments or output. */
  recent: { tool: string; ok: boolean; sig: string | null }[];
  notes: StuckNote[];
  /**
   * RF1c: what identical successful calls and A, B, A, B cycling are read from. Call fingerprints (hashes of the tool
   * and its arguments, 10 hex), never the arguments. Absent on an older checkpoint.
   */
  loops?: { last: string[]; same: Record<string, number> };
}

export const freshState = (): StuckState => ({
  calls: 0,
  stretch: { calls: 0, failures: 0, repeats: 0, sigs: {} },
  gap: STUCK_RULES.gapMin,
  nextAt: 0,
  redirects: 0,
  told: false,
  recent: [],
  notes: [],
});

/* ---- what counts as a failure ------------------------------------------------------------ */

/**
 * Lines that say something failed, across ecosystems (a stack trace, an "...Error", a failed assertion, a
 * test runner's summary). TokenEconomizer's ERR_RE, widened past Python.
 */
const ERR_RE =
  /(Traceback|\b[A-Z][A-Za-z]*(Error|Exception)\b|\berror(\[[A-Z]?\d+\])?:|\bFAIL(ED)?\b|\bassert(ion)?\b|# fail [1-9]|\bnot ok\b|\b[1-9]\d* failing\b|--- FAIL:|\bpanic(ked)?\b|\bfatal\b|ENOENT|EACCES|ECONNREFUSED|command not found|No such file)/i;

/** A path, a number, an address or a quoted value: the parts of an error line that change between tries. */
const VOLATILE =
  /0x[0-9a-f]+|[A-Za-z]:[\\/][^\s'"]*|(?:\/[^\s/'"]+)+\/?|https?:\/\/\S+|\d+(\.\d+)*|'[^']*'|"[^"]*"|`[^`]*`/gi;

/** The line that names the failure: the first one that reads as an error, else the first line with words. */
export function failureLine(text: string): string {
  const lines = text.split(/\r?\n/).map((l) => l.trim());
  return lines.find((l) => ERR_RE.test(l)) ?? lines.find((l) => /[A-Za-z]/.test(l)) ?? '';
}

/** The failure's signature: its line with what varies taken out, hashed to 10 hex characters. */
export function failureSignature(text: string): string {
  const line = failureLine(text).replace(VOLATILE, '').replace(/\s+/g, ' ').trim().toLowerCase();
  return createHash('md5').update(line).digest('hex').slice(0, 10);
}

export interface Observed {
  tool: string;
  ok: boolean;
  /** What the tool said (only its first error line is read, and only its signature is kept). */
  text: string;
  /** A read: it failed only if the tool itself failed (reading a file full of "assert" is not a failure). */
  readOnly?: boolean;
  /** A polled tool: failing on purpose while it waits. Never counted. */
  polls?: boolean;
  /** The person said no: their answer, not a failure. Never counted. */
  declinedByUser?: boolean;
  /** RF1c: a fingerprint of the call (tool and arguments, hashed). Without one, repeats and cycles are not looked for. */
  callSig?: string;
  /**
   * RF1c: repeating is the point (you asked to retry, watch or keep checking, an automation runs a deliberate
   * batch): identical calls and cycles are not counted. Real failures still are.
   */
  deliberate?: boolean;
}

/** Words that say the person wants a thing done again, watched or polled: repeating is then the task. */
const DELIBERATE =
  /\b(again|retry|re-?run|repeat(ed|edly)?|keep (checking|trying|polling|going|running)|watch(ing)?|poll(ing)?|monitor(ing)?|wait (for|until)|every \d+|until (it|they|the)|in a loop|loop (over|through))\b/i;
export const wantsRepeat = (userText: string): boolean => DELIBERATE.test(userText.slice(0, 4_000));

/** A call's fingerprint: the tool and its arguments, hashed. Never kept in readable form. */
export function callFingerprint(tool: string, args: unknown): string {
  let body: string;
  try {
    body = JSON.stringify(args ?? null) ?? 'null';
  } catch {
    body = String(args);
  }
  return createHash('md5').update(`${tool}\u0000${body}`).digest('hex').slice(0, 10);
}

/** Did this result fail? A tool that failed did; a command that ran but printed a failure did too. */
export function isFailure(o: Observed): boolean {
  if (!o.ok) return true;
  if (o.readOnly) return false;
  return ERR_RE.test(o.text.slice(0, 4_000));
}

/* ---- the gate ------------------------------------------------------------------------------ */

export function gateOpen(s: StuckStretch, r: StuckRules = STUCK_RULES): boolean {
  if (s.repeats >= r.gateRepeats) return true;
  return s.calls >= r.gateCalls && s.failures >= r.gateFailures;
}

/** The free check's own verdict: one failure back again and again, and most failures repeats. Null: not sure. */
export function freeVerdict(s: StuckStretch, r: StuckRules = STUCK_RULES): number | null {
  if (!s.failures) return null;
  const most = Math.max(0, ...Object.values(s.sigs));
  return most - 1 >= r.freeRepeats && s.repeats / s.failures >= r.freeStagnation ? r.freeConfidence : null;
}

/** What a decider is shown: counts, tool names and signature hashes. Never arguments, output or the task. */
export interface StuckDigest {
  calls: number;
  failures: number;
  repeats: number;
  distinct_failures: number;
  /** Repeats over failures, 0 to 1. */
  stagnation: number;
  /** The most times one failure came back. */
  most_repeated: number;
  recent: { tool: string; ok: boolean; failure: string | null }[];
}

export function digestOf(s: StuckState): StuckDigest {
  const t = s.stretch;
  return {
    calls: t.calls,
    failures: t.failures,
    repeats: t.repeats,
    distinct_failures: Object.keys(t.sigs).length,
    stagnation: t.failures ? Math.round((t.repeats / t.failures) * 100) / 100 : 0,
    most_repeated: Math.max(0, ...Object.values(t.sigs)),
    recent: s.recent.map((r) => ({ tool: r.tool, ok: r.ok, failure: r.sig })),
  };
}

const RECENT = 24;
const SIGS = 64;

/**
 * Observe one settled result. `ask` is true when the gate is open and the spacing allows a look now; the
 * caller asks the decider (or uses the free check) and hands the answer to `settle`.
 */
export function observe(
  state: StuckState | undefined,
  o: Observed,
  r: StuckRules = STUCK_RULES,
): { state: StuckState; ask: boolean } {
  const s = structuredClone(state ?? freshState());
  if (o.polls || o.declinedByUser) return { state: s, ask: false };
  s.calls++;
  s.stretch.calls++;
  const failed = isFailure(o);
  let sig: string | null = null;
  if (failed) {
    sig = failureSignature(o.text);
    s.stretch.failures++;
    const seen = s.stretch.sigs[sig] ?? 0;
    if (seen > 0) s.stretch.repeats++;
    if (seen > 0 || Object.keys(s.stretch.sigs).length < SIGS) s.stretch.sigs[sig] = seen + 1;
  } else if (o.callSig && !o.deliberate) {
    // RF1c: calls that worked but go nowhere: the same call again with nothing changed, or A, B, A, B, A, B.
    s.loops ??= { last: [], same: {} };
    const loops = s.loops;
    const write = o.readOnly !== true;
    const again = (loops.same[o.callSig] ?? 0) + 1;
    // A write that worked changed something, so what was being repeated is a new question now; only this call's
    // own count carries on (the same write twice in a row is a repeat, not progress).
    loops.same = write ? { [o.callSig]: again } : { ...loops.same, [o.callSig]: again };
    if (Object.keys(loops.same).length > SIGS) loops.same = { [o.callSig]: again };
    loops.last = [...loops.last, o.callSig].slice(-r.cycleLen);
    const l = loops.last;
    const cycling = l.length === r.cycleLen && l[0] !== l[1] && l.every((x, i) => x === l[i % 2]);
    if (again > r.identicalRepeats || cycling) {
      sig = `loop:${cycling ? [...new Set(l)].sort().join('+') : o.callSig}`;
      s.stretch.failures++;
      s.stretch.repeats++;
      const seen = s.stretch.sigs[sig] ?? 0;
      if (seen > 0 || Object.keys(s.stretch.sigs).length < SIGS) s.stretch.sigs[sig] = seen + 1;
    }
  }
  s.recent = [...s.recent, { tool: o.tool.slice(0, 80), ok: !failed, sig }].slice(-RECENT);
  const ask = !s.told && s.calls >= s.nextAt && gateOpen(s.stretch, r);
  return { state: s, ask };
}

/** A verdict: how sure the decider (or the free check) is that the turn is stuck; null when nothing answered. */
export interface Verdict {
  confidence: number | null;
  basis: StuckBasis;
  route: string | null;
}

export interface Settled {
  state: StuckState;
  note: StuckNote;
  /** Added to the tool result the model reads next. */
  forModel?: string;
  /** Shown to the person in the thread. */
  forPerson?: string;
}

const restart = (s: StuckState): StuckState => ({
  ...s,
  stretch: { calls: 0, failures: 0, repeats: 0, sigs: {} },
});

/** Act on a verdict. A decider that did not answer falls back to the free check; nothing sure spares. */
export function settle(state: StuckState, v: Verdict, r: StuckRules = STUCK_RULES): Settled {
  let confidence = v.confidence;
  let basis = v.basis;
  let route = v.route;
  if (confidence === null) {
    confidence = freeVerdict(state.stretch, r) ?? 0.5;
    basis = 'free';
    route = null;
  }
  const t = state.stretch;
  const base = {
    basis,
    confidence,
    at_call: Math.max(1, state.calls),
    failures: t.failures,
    repeats: t.repeats,
    route,
  };
  let s: StuckState;
  let act: StuckAct;
  let forModel: string | undefined;
  let forPerson: string | undefined;
  if (confidence >= r.stuck) {
    if (state.redirects < r.redirects) {
      act = 'redirected';
      s = restart({ ...state, redirects: state.redirects + 1 });
      forModel = redirectText(t);
      forPerson = `Stuck check: the same kind of failure came back ${t.repeats} ${t.repeats === 1 ? 'time' : 'times'}, so the model was asked to step back and try a different approach.`;
    } else {
      act = 'told';
      s = restart({ ...state, told: true });
      forModel =
        'Process check (automated): this still looks like the same loop, and the person has now been told. Say plainly what is blocking you and what you need from them, then carry on only with a different approach.';
      forPerson =
        'This answer still looks stuck on the same failure after a redirect. It is carrying on; you can stop it, or tell it what to try.';
    }
    s.gap = r.gapMin;
  } else if (confidence <= r.productive) {
    act = 'spared_productive';
    s = { ...state, gap: Math.min(r.gapMax, state.gap + r.gapStep) };
  } else {
    act = 'spared_unsure';
    s = { ...state, gap: r.gapMin };
  }
  s.nextAt = s.calls + s.gap;
  const note: StuckNote = { act, ...base, confidence: Math.round(confidence * 100) / 100 };
  s.notes = [...s.notes, note].slice(-40);
  return { state: s, note, ...(forModel && { forModel }), ...(forPerson && { forPerson }) };
}

/** The redirect, from counts only (TokenEconomizer's template, in our words): never "stop", never a solution. */
export function redirectText(t: StuckStretch): string {
  const most = Math.max(0, ...Object.values(t.sigs));
  return [
    `Process check (automated): in the last ${t.calls} tool calls, ${t.failures} failed, and the same kind of failure came back ${t.repeats} ${t.repeats === 1 ? 'time' : 'times'} (one of them ${most} times).`,
    'This looks like a loop. Do not stop: step back and try a materially different approach. Re-read what the error says, consider another cause or another place than the ones you have been changing, and check the new idea directly before changing anything else.',
  ].join(' ');
}
