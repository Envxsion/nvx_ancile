/**
 * ------------------------------------------------------------------
 *  Title    |  The attention arbiter
 *  Ref      |  UR2 · runtime/attention.ts
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Every rule of the arbiter, the six-claim scenario
 *           |  producing exactly its ledger, extension lowering,
 *           |  and Reduced motion.
 * ------------------------------------------------------------------
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { type Claim, createArbiter, LEDGER_MAX } from '../src/runtime/attention';
import { P23B_CLAIMS, P23B_LEDGER, P23B_VIEW } from '../src/runtime/attentionScenario';

const V = 'view-a';
const c = (id: string, over: Partial<Claim>): Claim => ({
  id,
  class: 'other',
  kind: 'badge',
  view: V,
  ...over,
});
const fresh = (still = false) => createArbiter({ still: () => still, log: () => undefined });

describe('safety', () => {
  it('is always granted, on layer 5, even beside another bold move', () => {
    const a = fresh();
    a.claim(c('edge', { class: 'live', kind: 'glow' }));
    const gate = a.claim(c('gate', { class: 'safety', kind: 'glow', how: 'the gate' }));
    expect(gate.get()).toMatchObject({ state: 'granted', layer: 5 });
    // It takes the view's bold move: the live edge gives way.
    expect(a.grantOf('edge')?.state).toBe('waiting');
  });

  it('lets two safety claims both through', () => {
    const a = fresh();
    a.claim(c('one', { class: 'safety', kind: 'toast' }));
    a.claim(c('two', { class: 'safety', kind: 'glow' }));
    expect(a.grantOf('one')?.state).toBe('granted');
    expect(a.grantOf('two')?.state).toBe('granted');
  });
});

describe('one bold move per view', () => {
  it('grants one of glow, motion and toast and makes the rest wait in class order', () => {
    const a = fresh();
    a.claimMany([
      c('waiting-toast', { class: 'waiting', kind: 'toast' }),
      c('live-glow', { class: 'live', kind: 'glow' }),
      c('live-motion', { class: 'live', kind: 'motion' }),
    ]);
    expect(a.grantOf('waiting-toast')?.state).toBe('granted');
    expect(a.grantOf('live-glow')?.state).toBe('waiting');
    expect(a.grantOf('live-motion')?.state).toBe('waiting');
    expect(a.boldHolder(V)).toBe('waiting-toast');
  });

  it('breaks a tie inside a class by arrival', () => {
    const a = fresh();
    a.claim(c('first', { class: 'live', kind: 'glow' }));
    a.claim(c('second', { class: 'live', kind: 'motion' }));
    expect(a.boldHolder(V)).toBe('first');
    expect(a.grantOf('second')?.state).toBe('waiting');
  });

  it('hands the move on when the holder lets go', () => {
    const a = fresh();
    a.claim(c('first', { class: 'live', kind: 'glow' }));
    a.claim(c('second', { class: 'live', kind: 'motion' }));
    a.release('first');
    expect(a.grantOf('second')?.state).toBe('granted');
  });

  it('gives each view a move of its own', () => {
    const a = fresh();
    a.claim(c('here', { class: 'live', kind: 'glow', view: 'v1' }));
    a.claim(c('there', { class: 'live', kind: 'glow', view: 'v2' }));
    expect(a.grantOf('here')?.state).toBe('granted');
    expect(a.grantOf('there')?.state).toBe('granted');
  });

  it('never counts a badge or a motif as the bold move', () => {
    const a = fresh();
    a.claim(c('badge', { class: 'waiting', kind: 'badge' }));
    a.claim(c('motif', { class: 'other', kind: 'motif' }));
    a.claim(c('glow', { class: 'live', kind: 'glow' }));
    expect(a.grantOf('glow')?.state).toBe('granted');
    expect(a.grantOf('badge')?.state).toBe('granted');
  });

  it('lets a stack of toasts be one move, not a queue', () => {
    const a = fresh();
    a.claimMany([
      c('t1', { class: 'other', kind: 'toast' }),
      c('t2', { class: 'other', kind: 'toast' }),
      c('t3', { class: 'waiting', kind: 'toast' }),
    ]);
    for (const id of ['t1', 't2', 't3']) expect(a.grantOf(id)?.state).toBe('granted');
  });

  it('gathers an "other" bold claim that does not get the move, and holds a "waiting" one', () => {
    const a = fresh();
    a.claim(c('holder', { class: 'safety', kind: 'glow' }));
    a.claim(c('info', { class: 'other', kind: 'toast' }));
    a.claim(c('error', { class: 'waiting', kind: 'toast' }));
    expect(a.grantOf('info')?.state).toBe('gathered');
    expect(a.grantOf('error')?.state).toBe('waiting');
  });
});

describe('live work', () => {
  it('merges claims with the same mergeKey into one line in the bar', () => {
    const a = fresh();
    a.claimMany([
      c('mark', {
        class: 'live',
        kind: 'motion',
        mergeKey: 'agents',
        count: 2,
        text: 'agent working',
        plural: 'agents working',
      }),
      c('flow', {
        class: 'live',
        kind: 'motion',
        mergeKey: 'agents',
        count: 1,
        text: 'agent working',
        plural: 'agents working',
      }),
    ]);
    expect(a.grantOf('mark')?.state).toBe('merged');
    expect(a.bar().merged).toEqual([{ mergeKey: 'agents', count: 3, text: '3 agents working' }]);
  });

  it('says "1 agent working" for one, and takes no bold move', () => {
    const a = fresh();
    a.claim(
      c('mark', {
        class: 'live',
        kind: 'motion',
        mergeKey: 'agents',
        text: 'agent working',
        plural: 'agents working',
      }),
    );
    expect(a.bar().merged[0]?.text).toBe('1 agent working');
    a.claim(c('glow', { class: 'live', kind: 'glow' }));
    expect(a.grantOf('glow')?.state).toBe('granted');
  });

  it('keeps separate lines for separate keys, and drops a line when its claims go', () => {
    const a = fresh();
    a.claimMany([
      c('x', {
        class: 'live',
        kind: 'motion',
        mergeKey: 'agents',
        text: 'agent working',
        plural: 'agents working',
      }),
      c('y', {
        class: 'live',
        kind: 'motion',
        mergeKey: 'imports',
        text: 'import running',
        plural: 'imports running',
      }),
    ]);
    expect(
      a
        .bar()
        .merged.map((l) => l.mergeKey)
        .sort(),
    ).toEqual(['agents', 'imports']);
    a.release('x');
    expect(a.bar().merged.map((l) => l.mergeKey)).toEqual(['imports']);
  });
});

describe('value, pride and other', () => {
  it('moves value to the bar’s instrument', () => {
    const a = fresh();
    a.claim(c('limit', { class: 'value', kind: 'badge', text: 'Near today’s limit' }));
    expect(a.grantOf('limit')?.state).toBe('moved-to-bar');
    expect(a.bar().instruments).toEqual([{ id: 'limit', text: 'Near today’s limit' }]);
  });

  it('makes pride wait until nothing safety, waiting or live is in the view', () => {
    const a = fresh();
    a.claim(c('pride', { class: 'pride', kind: 'motion' }));
    expect(a.grantOf('pride')?.state).toBe('granted');
    a.claim(c('work', { class: 'live', kind: 'badge' }));
    expect(a.grantOf('pride')?.state).toBe('waiting');
    expect(a.grantOf('pride')?.what).toBe('Waits until the view is idle');
    expect(a.idle(V)).toBe(false);
    a.release('work');
    expect(a.idle(V)).toBe(true);
    expect(a.grantOf('pride')?.state).toBe('granted');
  });

  it('gathers "other" in the bar', () => {
    const a = fresh();
    a.claim(c('note', { class: 'other', kind: 'badge', text: 'Tide tables updated' }));
    expect(a.grantOf('note')?.state).toBe('gathered');
    expect(a.bar().gathered).toEqual([{ id: 'note', text: 'Tide tables updated' }]);
  });

  it('counts a motif at rest like any claim: one per view', () => {
    const a = fresh();
    a.claim(c('first', { class: 'other', kind: 'motif' }));
    a.claim(c('second', { class: 'other', kind: 'motif' }));
    expect(a.grantOf('first')).toMatchObject({ state: 'granted', what: 'Counted like any other claim' });
    expect(a.grantOf('second')?.state).toBe('waiting');
    expect(a.ledger().some((e) => e.id === 'first')).toBe(true);
  });
});

describe('extensions', () => {
  it('claim live work at most: a higher class is lowered, logged and kept in the ledger', () => {
    const log = vi.fn();
    const a = createArbiter({ log });
    a.claim(c('ext-gate', { class: 'safety', kind: 'glow', from: { extension: 'tide-tables' } }));
    const g = a.grantOf('ext-gate');
    expect(g?.class).toBe('live');
    expect(g?.layer).toBeUndefined();
    expect(log).toHaveBeenCalledOnce();
    expect(JSON.parse(log.mock.calls[0]?.[0] as string)).toMatchObject({
      msg: 'attention.claim_lowered',
      extension: 'tide-tables',
      asked: 'safety',
      granted_as: 'live',
    });
    expect(a.ledger().at(-1)).toMatchObject({ id: 'ext-gate', class: 'live', loweredFrom: 'safety' });
  });

  it('cannot take the move from a safety claim, and lowers waiting on you too', () => {
    const a = fresh();
    a.claim(c('gate', { class: 'safety', kind: 'glow' }));
    a.claim(c('ext', { class: 'waiting', kind: 'toast', from: { extension: 'x' } }));
    expect(a.grantOf('ext')?.class).toBe('live');
    expect(a.grantOf('ext')?.state).toBe('waiting');
  });

  it('leaves a claim at live work or below as asked', () => {
    const a = fresh();
    a.claim(c('low', { class: 'value', kind: 'badge', from: { extension: 'x' } }));
    expect(a.grantOf('low')?.class).toBe('value');
    expect(a.ledger().at(-1)?.loweredFrom).toBeUndefined();
  });
});

describe('Reduced motion and Performance', () => {
  it('grants a motion claim in its still form, and no other kind', () => {
    const a = fresh(true);
    a.claim(c('ink', { class: 'live', kind: 'motion' }));
    expect(a.grantOf('ink')).toMatchObject({ state: 'granted', still: true });
    expect(a.grantOf('ink')?.what).toContain('still form');
    const b = fresh(true);
    b.claim(c('edge', { class: 'live', kind: 'glow' }));
    expect(b.grantOf('edge')?.still).toBe(false);
  });

  it('switches when the setting changes, and tells whoever listens', () => {
    let still = false;
    const a = createArbiter({ still: () => still });
    const g = a.claim(c('ink', { class: 'live', kind: 'motion' }));
    const seen = vi.fn();
    g.subscribe(seen);
    expect(g.get()?.still).toBe(false);
    still = true;
    a.refresh();
    expect(g.get()?.still).toBe(true);
    expect(seen).toHaveBeenCalled();
  });
});

describe('the six-claim scenario', () => {
  it('produces exactly its ledger when six claims and the motif arrive at once', () => {
    const a = fresh();
    a.claimMany(P23B_CLAIMS);
    const ledger = a.ledger();
    expect(ledger.map((e) => e.id)).toEqual(P23B_CLAIMS.map((x) => x.id));
    for (const e of ledger) {
      const want = P23B_LEDGER[e.id];
      expect({ id: e.id, state: e.state, what: e.what }).toEqual({ id: e.id, ...want });
    }
    expect(ledger.map((e) => e.class)).toEqual([
      'safety',
      'waiting',
      'live',
      'value',
      'pride',
      'other',
      'other',
    ]);
    expect(a.bar().merged).toEqual([{ mergeKey: 'agents', count: 3, text: '3 agents working' }]);
    expect(a.boldHolder(P23B_VIEW)).toBe('approve-push');
  });

  it('gives each claim the same answer whatever order they arrive in', () => {
    const forward = fresh();
    forward.claimMany(P23B_CLAIMS);
    for (const order of [
      [...P23B_CLAIMS].reverse(),
      [...P23B_CLAIMS].sort((x, y) => x.id.localeCompare(y.id)),
    ]) {
      const a = fresh();
      for (const claim of order) a.claim(claim);
      for (const x of P23B_CLAIMS) expect(a.grantOf(x.id)?.state, x.id).toBe(forward.grantOf(x.id)?.state);
    }
  });

  it('lets pride through once the safety, waiting and live claims are answered', () => {
    const a = fresh();
    a.claimMany(P23B_CLAIMS);
    for (const id of ['approve-push', 'claude-code-needs-you', 'agents']) a.release(id);
    expect(a.grantOf('hundredth-run')?.state).toBe('granted');
  });
});

describe('the ledger', () => {
  it('keeps the last 200 entries', () => {
    const a = fresh();
    for (let i = 0; i < 260; i++) a.claim(c(`n${i}`, { class: 'value', kind: 'badge', view: `v${i}` }));
    expect(a.ledger()).toHaveLength(LEDGER_MAX);
    expect(a.ledger()[0]?.id).toBe('n60');
  });

  it('records a change of mind, a release and an expiry', () => {
    vi.useFakeTimers();
    try {
      const a = fresh();
      a.claim(c('holder', { class: 'live', kind: 'glow' }));
      a.claim(c('late', { class: 'waiting', kind: 'glow', ttl: 1000 }));
      expect(a.ledger().map((e) => `${e.id}:${e.state}`)).toEqual([
        'holder:granted',
        'late:granted',
        'holder:waiting',
      ]);
      vi.advanceTimersByTime(1000);
      expect(a.grantOf('late')).toBeUndefined();
      expect(a.grantOf('holder')?.state).toBe('granted');
      expect(a.ledger().some((e) => e.id === 'late' && e.state === 'expired')).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it('tells a live grant when its claim changes', () => {
    const a = fresh();
    const g = a.claim(c('edge', { class: 'live', kind: 'glow' }));
    const seen = vi.fn();
    const off = g.subscribe(seen);
    expect(g.state).toBe('granted');
    a.claim(c('gate', { class: 'safety', kind: 'glow' }));
    expect(g.state).toBe('waiting');
    expect(seen).toHaveBeenCalled();
    off();
    g.release();
    expect(g.get()).toBeUndefined();
  });
});

describe('the window arbiter', () => {
  beforeEach(() => undefined);
  afterEach(() => undefined);
  it('is a singleton the helpers share', async () => {
    const { arbiter, claim, release } = await import('../src/runtime/attention');
    claim({ id: 'solo', class: 'live', kind: 'glow', view: 'only' });
    expect(arbiter.grantOf('solo')?.state).toBe('granted');
    release('solo');
    expect(arbiter.grantOf('solo')).toBeUndefined();
  });
});
