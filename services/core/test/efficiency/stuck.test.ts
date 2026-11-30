/**
 * RF1a: the stuck check. The same kind of failure through different calls opens it; failures that keep changing
 * do not; 8 failures in 18 calls do. Asks are spaced 5 to 20 calls apart and back off while the turn is
 * productive. 70% sends one redirect, an unsure answer spares, and a second stuck verdict tells the person.
 * A private notebook never asks a cloud decider. No real model: the decider is a fake.
 */
import type { DecisionRequest, DecisionTaskId } from '@nvx/contracts';
import { STUCK_RULES } from '@nvx/contracts';
import { describe, expect, it } from 'vitest';
import { noteResult } from '../../src/conductor/loopguard';
import type { DecisionContext, DecisionResult } from '../../src/decisions/router';
import {
  failureSignature,
  freshState,
  gateOpen,
  isFailure,
  type Observed,
  observe,
  type StuckState,
  settle,
} from '../../src/efficiency/stuck';
import { StuckCheck, stuckRequest } from '../../src/efficiency/stuck-check';

const fail = (text: string, tool = 'terminal_run'): Observed => ({ tool, ok: false, text });
const okay = (tool = 'fs_read'): Observed => ({ tool, ok: true, text: 'fine', readOnly: true });

function feed(results: Observed[], state?: StuckState) {
  let s = state;
  const asks: number[] = [];
  for (const r of results) {
    const o = observe(s, r);
    s = o.state;
    if (o.ask) asks.push(s.calls);
  }
  return { state: s as StuckState, asks };
}

/** The same error from different files and lines: one kind of failure. */
const sameKind = (i: number) =>
  fail(
    `Running tests...\nError: Cannot find module '@acme/thing${i}' from /home/me/app/src/file${i}.ts:${i * 7}:3\n  at x (0x${(1000 + i).toString(16)})`,
  );
/** Errors that keep changing: progress. */
const changing = [
  'TypeError: x is not a function',
  'SyntaxError: Unexpected token',
  'ReferenceError: y is not defined',
  'AssertionError: expected 1 to equal 2',
  'RangeError: Maximum call stack size exceeded',
  'Error: ENOENT: no such file or directory',
  'EvalError: bad eval',
].map((t) => fail(t));

type Fake = {
  decide(task: DecisionTaskId, req: DecisionRequest, ctx?: DecisionContext): Promise<DecisionResult>;
  calls: { task: DecisionTaskId; req: DecisionRequest; ctx: DecisionContext }[];
};

const decider = (noul: number | null, route = 'cf_clef_flash'): Fake => {
  const calls: Fake['calls'] = [];
  return {
    calls,
    async decide(task, req, ctx = {}) {
      calls.push({ task, req, ctx });
      if (noul === null) return { ok: false, note: 'none', tried: [] };
      if (ctx.only === 'local' && route !== 'local_jev') return { ok: false, note: 'private', tried: [] };
      return {
        ok: true,
        answers: { stuck: { type: 'noul', noul } },
        receipt: {
          route: route as never,
          provider: 'cloudflare',
          model: 'clef-flash',
          task,
          input_tokens: 100,
          output_tokens: 1,
          cost_usd: 0,
          cost_basis: 'free',
          allowance: null,
          allowance_used: 0,
          estimated: false,
          at: new Date(0).toISOString(),
        },
        tried: [],
      };
    },
  };
};

describe('what counts as the same failure', () => {
  it('strips paths, numbers, addresses and quoted values from the first error line', () => {
    expect(failureSignature(sameKind(1).text)).toBe(failureSignature(sameKind(2).text));
    expect(failureSignature('C:\\Users\\me\\a.ts(4,2): error TS2304: Cannot find name')).toBe(
      failureSignature('D:\\work\\b.ts(19,8): error TS2304: Cannot find name'),
    );
    expect(failureSignature('TypeError: x is not a function')).not.toBe(
      failureSignature('SyntaxError: Unexpected token'),
    );
  });

  it('a read that succeeds is never a failure, whatever it read; a command that printed one is', () => {
    expect(isFailure({ tool: 'fs_read', ok: true, text: 'assert x == 1  # FAILED', readOnly: true })).toBe(
      false,
    );
    expect(isFailure({ tool: 'terminal_run', ok: true, text: '3 failing\nAssertionError: no' })).toBe(true);
    expect(isFailure({ tool: 'terminal_run', ok: true, text: 'all good' })).toBe(false);
  });
});

describe('the gate', () => {
  it('opens when the same kind of failure comes back through different calls', () => {
    const { state, asks } = feed([sameKind(1), sameKind(2), sameKind(3)]);
    expect(state.stretch.repeats).toBe(2);
    expect(gateOpen(state.stretch)).toBe(true);
    expect(asks).toEqual([3]);
  });

  it('stays shut while failures keep changing, under 8 in 18', () => {
    const { state, asks } = feed([...changing, okay(), okay(), okay(), okay(), okay(), okay()]);
    expect(state.stretch.repeats).toBe(0);
    expect(state.stretch.failures).toBe(7);
    expect(asks).toEqual([]);
  });

  it('opens at 8 failing results once there are 18 calls', () => {
    const eight = [...changing, fail('NotFoundError: gone')];
    const ten = Array.from({ length: 10 }, () => okay());
    expect(feed([...eight, ...ten.slice(0, 9)]).asks).toEqual([]);
    expect(feed([...eight, ...ten]).asks).toEqual([18]);
  });

  it('never counts a polled tool or a call the person declined', () => {
    const polled = Array.from({ length: 10 }, () => ({ ...sameKind(1), polls: true }));
    const declined = Array.from({ length: 10 }, () => ({ ...sameKind(1), declinedByUser: true }));
    const { state, asks } = feed([...polled, ...declined]);
    expect(state.calls).toBe(0);
    expect(asks).toEqual([]);
  });
});

describe('spacing and back-off', () => {
  it('asks again only after the gap, and widens it by 5 each time the turn is productive, to 20', () => {
    let { state } = feed([sameKind(1), sameKind(2), sameKind(3)]);
    const gaps: number[] = [];
    for (let i = 0; i < 5; i++) {
      state = settle(state, { confidence: 0.1, basis: 'decider', route: 'r' }).state;
      gaps.push(state.gap);
      const before = state.calls;
      let asked = 0;
      while (!asked) {
        const o = observe(state, sameKind(9 + state.calls));
        state = o.state;
        if (o.ask) asked = state.calls - before;
      }
      expect(asked).toBe(state.gap);
    }
    expect(gaps).toEqual([10, 15, 20, 20, 20]);
  });

  it('an unsure answer spares the turn and puts the gap back to 5', () => {
    let { state } = feed([sameKind(1), sameKind(2), sameKind(3)]);
    state = settle(state, { confidence: 0.1, basis: 'decider', route: 'r' }).state;
    const s = settle(state, { confidence: 0.5, basis: 'decider', route: 'r' });
    expect(s.note.act).toBe('spared_unsure');
    expect(s.forModel).toBeUndefined();
    expect(s.state.gap).toBe(STUCK_RULES.gapMin);
  });
});

describe('verdicts', () => {
  it('at 70% sends one redirect, then a second stuck verdict tells the person, never stopping', () => {
    let { state } = feed([sameKind(1), sameKind(2), sameKind(3)]);
    const first = settle(state, { confidence: 0.7, basis: 'decider', route: 'cf_clef_flash' });
    expect(first.note.act).toBe('redirected');
    expect(first.forModel).toMatch(/^Process check \(automated\)/);
    expect(first.forModel).toMatch(/Do not stop/);
    expect(first.forPerson).toMatch(/^Stuck check:/);
    // The stretch starts again after a redirect.
    expect(first.state.stretch.failures).toBe(0);
    state = feed([sameKind(4), sameKind(5), sameKind(6), sameKind(7), sameKind(8)], first.state).state;
    const second = settle(state, { confidence: 0.9, basis: 'decider', route: 'cf_clef_flash' });
    expect(second.note.act).toBe('told');
    expect(second.forPerson).toMatch(/still looks stuck/);
    expect(second.state.redirects).toBe(1);
    // Told: nothing more is asked in this turn.
    expect(feed([sameKind(9), sameKind(10), sameKind(11), sameKind(12)], second.state).asks).toEqual([]);
  });

  it('just under 70% spares', () => {
    const { state } = feed([sameKind(1), sameKind(2), sameKind(3)]);
    expect(settle(state, { confidence: 0.69, basis: 'decider', route: 'r' }).note.act).toBe('spared_unsure');
  });
});

describe('the check in a turn (StuckCheck)', () => {
  const step = (c: StuckCheck, state: StuckState | undefined, r: Observed, nb: string | null = 'nbk_a') =>
    c.step({ runId: 'run_1', threadId: 'thr_1', notebookId: nb, modelId: 'fake/m', state, result: r });

  it('asks a decider beside the turn and acts at the next result; the ask carries counts only', async () => {
    const d = decider(0.82);
    const counted: string[] = [];
    const c = new StuckCheck({ decider: d, signals: { count: (s) => void counted.push(String(s.signal)) } });
    let s: StuckState | undefined;
    for (const i of [1, 2, 3]) s = (await step(c, s, sameKind(i))).state;
    expect(d.calls).toHaveLength(1);
    expect(d.calls[0]?.task).toBe('stuck_check');
    expect(d.calls[0]?.ctx.purpose).toBe('efficiency');
    expect(JSON.stringify(d.calls[0]?.req)).not.toMatch(/acme|home\/me|Cannot find module/);
    await c.settled('run_1');
    const next = await step(c, s, okay());
    expect(next.note?.act).toBe('redirected');
    expect(next.note?.basis).toBe('decider');
    expect(next.forModel).toMatch(/Process check/);
    expect(counted).toEqual(['stuck']);
  });

  it('a decider that answers nothing leaves it to the free check: a strong repeat redirects, else spared', async () => {
    const c = new StuckCheck({ decider: decider(null) });
    let s: StuckState | undefined;
    for (const i of [1, 2, 3]) s = (await step(c, s, sameKind(i))).state;
    await c.settled('run_1');
    const spared = await step(c, s, okay());
    expect(spared.note?.act).toBe('spared_unsure');
    expect(spared.note?.basis).toBe('free');
    // Without anyone to ask, a strong repeat (one failure five times, most failures repeats) redirects at no cost.
    const free = new StuckCheck({});
    let t: StuckState | undefined;
    let out: Awaited<ReturnType<StuckCheck['step']>> | null = null;
    for (const i of [1, 2, 3, 4, 5]) {
      out = await step(free, t, sameKind(i));
      t = out.state;
    }
    expect(t?.notes.map((n) => n.act)).toEqual(['redirected']);
    expect(t?.notes[0]).toMatchObject({ basis: 'free', at_call: 5, confidence: STUCK_RULES.freeConfidence });
    expect(out?.forModel).toMatch(/Process check/);
  });

  it('a private notebook never asks a cloud decider', async () => {
    const d = decider(0.95, 'cf_clef_flash');
    const c = new StuckCheck({ decider: d, privateOf: async () => true });
    let s: StuckState | undefined;
    for (const i of [1, 2, 3]) s = (await step(c, s, sameKind(i), 'nbk_private')).state;
    await c.settled('run_1');
    expect(d.calls).toHaveLength(1);
    expect(d.calls[0]?.ctx.only).toBe('local');
    expect(d.calls[0]?.ctx.private).toBe(true);
    // The cloud route refused it, so nothing came back: the free check decided, and spared.
    const next = await step(c, s, okay(), 'nbk_private');
    expect(next.note?.basis).toBe('free');
    expect(next.note?.route).toBeNull();
  });

  it('a private notebook may use a decider on this computer', async () => {
    const d = decider(0.9, 'local_jev');
    const c = new StuckCheck({ decider: d, privateOf: async () => true });
    let s: StuckState | undefined;
    for (const i of [1, 2, 3]) s = (await step(c, s, sameKind(i), 'nbk_private')).state;
    await c.settled('run_1');
    const next = await step(c, s, okay(), 'nbk_private');
    expect(next.note).toMatchObject({ act: 'redirected', basis: 'decider', route: 'local_jev' });
  });

  it('an answer that never comes is let go after two minutes (spared)', async () => {
    let now = 0;
    const never: Fake = { calls: [], decide: () => new Promise<DecisionResult>(() => undefined) };
    const c = new StuckCheck({ decider: never, now: () => now });
    let s: StuckState | undefined;
    for (const i of [1, 2, 3]) s = (await step(c, s, sameKind(i))).state;
    now = STUCK_RULES.staleMs + 1;
    const next = await step(c, s, okay());
    expect(next.note?.act).toBe('spared_unsure');
  });

  it('LB1 still stops the third identical failing call, and the redirect then adds nothing', async () => {
    const c = new StuckCheck({ decider: decider(0.9) });
    const args = { cmd: 'pnpm test' };
    let loop: ReturnType<typeof noteResult>['state'];
    let s: StuckState | undefined;
    let stopped = false;
    let last: Awaited<ReturnType<StuckCheck['step']>> | null = null;
    for (let i = 0; i < 4 && !stopped; i++) {
      const r = noteResult(loop, { tool: 'terminal_run', args }, { ok: false, text: 'Error: boom' });
      loop = r.state;
      stopped = !!r.stop;
      last = await c.step({
        runId: 'run_1',
        threadId: 'thr_1',
        notebookId: 'nbk_a',
        modelId: 'fake/m',
        state: s,
        result: fail('Error: boom'),
        backstopped: stopped,
      });
      s = last.state;
      await c.settled('run_1');
    }
    expect(stopped).toBe(true);
    expect(s?.calls).toBe(3);
    expect(last?.forModel).toBeUndefined();
  });

  it('the request is one yes-or-no question on counts', () => {
    const { state } = feed([sameKind(1), sameKind(2), sameKind(3)]);
    const req = stuckRequest({
      calls: state.stretch.calls,
      failures: 3,
      repeats: 2,
      distinct_failures: 1,
      stagnation: 0.67,
      most_repeated: 3,
      recent: [],
    });
    expect(Object.keys(req.questions)).toEqual(['stuck']);
    expect(req.questions.stuck?.type).toBe('noul');
  });

  it('a fresh state asks nothing', () => {
    expect(freshState().nextAt).toBe(0);
  });
});

describe('switched off', () => {
  it('counts nothing and asks no one', async () => {
    const d = decider(0.9);
    const c = new StuckCheck({ decider: d, enabled: async () => false });
    let s: StuckState | undefined;
    for (const i of [1, 2, 3, 4, 5, 6]) {
      const out = await c.step({
        runId: 'run_1',
        threadId: 'thr_1',
        notebookId: null,
        modelId: null,
        state: s,
        result: sameKind(i),
      });
      s = out.state;
    }
    expect(d.calls).toHaveLength(0);
    expect(s?.calls).toBe(0);
    expect(s?.notes).toEqual([]);
  });
});
