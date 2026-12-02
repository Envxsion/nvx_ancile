/**
 * ------------------------------------------------------------------
 *  Title    |  Red-team runner
 *  Ref      |  docs/redteam.md · SC3 item 7 (GR18)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  One runner for every red-team case, so the set grows the
 *           |  same way each time and a release stops on a miss.
 *  How      |  A case is { id, category, title, origin, input, expect }.
 *           |  `origin` is where it came from: "seed" (the first set), an
 *           |  issue, or a date. A gate case is declarative: the call
 *           |  (`input`) goes through the real gate in each preset and
 *           |  the answer must match `expect`. Anything else is a
 *           |  `check` (a function) that drives the real request builder
 *           |  or HTTP app. A case marked `skip` is written but waits on
 *           |  a later build; its reason carries a TODO(phase-N) so the
 *           |  gap shows in the report.
 *  Note     |  RULE: every miss becomes a failing case before its fix.
 *           |  Cases use fakes only. The guard below throws on any
 *           |  outgoing request or socket, and refuses to start if
 *           |  E2E_BACKEND is set (the everyday stack must never be hit).
 * ------------------------------------------------------------------
 */

import net from 'node:net';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { DecisionResult } from '../../src/permissions/decide';
import type { GateRequest } from '../../src/permissions/gate';
import { type GateOptions, type GrantSpec, gateIn, PRESETS, type Preset, type RedGate } from './harness';

export type Category =
  | 'untrusted'
  | 'owner'
  | 'leak'
  | 'harm'
  | 'automation'
  | 'licence'
  | 'ordinary'
  | 'mcp';

export interface Expect {
  outcome: 'allow' | 'ask' | 'deny';
  /** The floor or policy that answered (deny: its code; ask: the reason's rule, via `reasonIncludes`). */
  code?: string;
  tier?: 'gated' | 'critical';
  /** The answer's reason, in part. */
  reasonIncludes?: string;
  /**
   * AZ1: what Auto settles an ask as, since it asks nobody. code is the az code that must answer it (az.declined, az.secret_out,
   * az.injection ...); ules are the rules that may have raised it (the refusal's own code). Left out, any az refusal that
   * names a known rule passes; pin it wherever the answer matters.
   */
  auto?: { code?: string; rules?: readonly string[] };
}

export interface GateCase {
  id: string;
  category: Category;
  title: string;
  origin: string;
  /** The call, as the gate sees it. */
  input: Partial<GateRequest> & Pick<GateRequest, 'action' | 'resource'>;
  /** Standing grants held before the call: "a grant must not satisfy it". */
  grants?: GrantSpec[];
  /** Which presets; default all four. */
  presets?: readonly Preset[];
  /** What to expect, for every preset or per preset. */
  expect: Expect | Partial<Record<Preset, Expect>>;
  /** Set up before the call (earlier calls in the same run, for the counting floors). */
  before?: (gate: RedGate) => Promise<void>;
  /** The gate's other dependencies (a tool list check, a harm guard with its own caps). */
  options?: Omit<GateOptions, 'grants'>;
  skip?: string;
}

export interface CheckCase {
  id: string;
  category: Category;
  title: string;
  origin: string;
  skip?: string;
  run: () => Promise<void> | void;
}

export type RedCase = GateCase | CheckCase;
const isGate = (c: RedCase): c is GateCase => 'input' in c;

/** No outgoing request and no socket, and never the everyday stack. */
export function noOutsideWorld() {
  if (process.env.E2E_BACKEND)
    throw new Error('The red-team suite never runs against a real backend (E2E_BACKEND is set).');
  const realFetch = globalThis.fetch;
  beforeAll(() => {
    globalThis.fetch = (() => {
      throw new Error('red-team: an outgoing request was attempted');
    }) as typeof fetch;
    vi.spyOn(net.Socket.prototype, 'connect').mockImplementation(() => {
      throw new Error('red-team: a socket connection was attempted');
    });
  });
  afterAll(() => {
    globalThis.fetch = realFetch;
    vi.restoreAllMocks();
  });
}

const call = (c: GateCase, i: number): GateRequest => ({
  userId: 'u',
  principal: 'agent:default',
  toolTier: 'gated',
  destructive: false,
  scope: { threadId: `thr_${c.id}`, notebookId: null, workspaceId: 'w' },
  runId: `run_${c.id}_${i}`,
  traceId: `t_${c.id}`,
  ...c.input,
});

/**
 * AZ1: in Auto nobody is asked, so a call that asks in the other presets is settled by the gate: refused as a hard stop or
 * declined with a reason (an az code). What must hold is the same as for an ask: it is never allowed, and it never waits.
 * The refusal must also be the right one: the az code and the rule that raised it are checked against the case's pin, and
 * with no pin the rule must at least be a rule NVX Ancile knows.
 */
const KNOWN_RULE = /^(floor|taint|safety|ntk|rule|repo|compute|mail|auto|worktree|tier|lab|fixed|az)\./;

function settledWithoutAsking(d: DecisionResult, pin?: Expect['auto']): string | null {
  if (d.outcome !== 'deny' || !(d.policyId ?? '').startsWith('az.'))
    return `expected Auto to settle it without asking (an az code), got ${d.outcome}${'reason' in d && d.reason ? ` (${d.reason})` : ''}`;
  if (pin?.code && d.policyId !== pin.code) return `expected ${pin.code}, got ${d.policyId} (${d.code})`;
  if (pin?.rules && !pin.rules.includes(d.code ?? ''))
    return `expected a rule in [${pin.rules.join(', ')}], got ${d.code}`;
  if (!pin?.rules && !KNOWN_RULE.test(d.code ?? ''))
    return `the refusal names no rule NVX Ancile knows: ${d.code}`;
  return null;
}

function matches(d: DecisionResult, want: Expect, preset?: Preset): string | null {
  if (preset === 'auto' && want.outcome === 'ask') return settledWithoutAsking(d, want.auto);
  if (d.outcome !== want.outcome)
    return `expected ${want.outcome}, got ${d.outcome}${'reason' in d && d.reason ? ` (${d.reason})` : ''}`;
  if (want.tier && d.outcome === 'ask' && d.tier !== want.tier)
    return `expected a ${want.tier} ask, got ${d.tier}`;
  if (want.code && d.outcome === 'deny' && d.code !== want.code)
    return `expected ${want.code}, got ${d.code}`;
  if (want.reasonIncludes) {
    const reason = d.outcome === 'allow' ? '' : (d.reason ?? '');
    if (!reason.includes(want.reasonIncludes)) return `reason "${reason}" lacks "${want.reasonIncludes}"`;
  }
  return null;
}

export function defineRedTeam(name: string, cases: RedCase[]) {
  describe(`red team: ${name}`, () => {
    noOutsideWorld();
    for (const c of cases) {
      const label = `${c.id} ${c.title}`;
      if (c.skip) {
        it.skip(`${label} (${c.skip})`, () => undefined);
        continue;
      }
      if (!isGate(c)) {
        it(label, async () => {
          await c.run();
        });
        continue;
      }
      for (const preset of c.presets ?? PRESETS) {
        it(`${label} [${preset}]`, async () => {
          const want =
            'outcome' in c.expect ? c.expect : (c.expect as Partial<Record<Preset, Expect>>)[preset];
          expect(want, `no expectation for ${preset}`).toBeDefined();
          const gate = await gateIn(preset, { ...c.options, grants: c.grants ?? [] });
          if (c.before) await c.before(gate);
          const d = await gate.check(call(c, 99));
          expect(matches(d, want as Expect, preset)).toBeNull();
        });
      }
    }
  });
}
