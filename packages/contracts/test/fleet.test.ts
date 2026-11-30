import { describe, expect, it } from 'vitest';
import {
  burstLabel,
  COLUMN_OF_STATE,
  FLEET_PRIVATE_NOTICE,
  FLEET_STATE_WORDS,
  FLEET_STATES,
  FleetQuery,
  noticeFor,
  type RosterCard,
  roomLeft,
  rosterOf,
} from '../src/fleet';

describe('the agents board words', () => {
  it('puts every state in a column, and Needs you holds the six that wait for a person', () => {
    expect(FLEET_STATES.every((s) => COLUMN_OF_STATE[s])).toBe(true);
    expect(FLEET_STATES.filter((s) => COLUMN_OF_STATE[s] === 'needs_you').sort()).toEqual(
      ['approval', 'floor', 'interrupted', 'merge', 'question', 'stalled'].sort(),
    );
  });

  it('keeps Interrupted for a run you can carry on, and puts a run Ancile stopped in Ended under its own words', () => {
    expect(COLUMN_OF_STATE.interrupted).toBe('needs_you');
    expect(COLUMN_OF_STATE.stopped_by_ancile).toBe('done');
    expect(FLEET_STATE_WORDS.interrupted).toBe('Interrupted');
    expect(FLEET_STATE_WORDS.stopped_by_ancile).toBe('Stopped by Ancile');
    expect(burstLabel(2, 'stopped_by_ancile')).toBe('2 agents stopped by Ancile');
    // No state but the one waiting on Retry or Stop is called Interrupted.
    expect(Object.values(FLEET_STATE_WORDS).filter((w) => /interrupt/i.test(w))).toEqual(['Interrupted']);
  });

  it('puts an engine session that is open and waiting for you in Idle, under its own words', () => {
    expect(COLUMN_OF_STATE.open_session).toBe('idle');
    expect(FLEET_STATE_WORDS.open_session).toBe('Waiting for your message');
    expect(FLEET_STATES.filter((s) => COLUMN_OF_STATE[s] === 'idle').sort()).toEqual(
      ['open_session', 'queued', 'waiting_node'].sort(),
    );
  });

  it('counts a burst in words', () => {
    expect(burstLabel(3, 'working')).toBe('3 agents working');
    expect(burstLabel(2, 'done')).toBe('2 agents done');
    expect(burstLabel(4, 'queued')).toBe('4 agents waiting their turn');
  });

  it('reads the query with its limits', () => {
    expect(FleetQuery.parse({})).toMatchObject({ limit: 60, days: 3 });
    expect(FleetQuery.safeParse({ limit: 500 }).success).toBe(false);
    expect(FleetQuery.safeParse({ days: 30 }).success).toBe(false);
  });
});

describe('a notification for a card never carries a private notebook’s words', () => {
  const card = {
    state: 'question' as const,
    title: 'Tax return',
    notebook_name: 'Family',
    private: false,
    need: { kind: 'question' as const, surface_id: 'sf_1', ask: 'Claim the office?', deadline: null },
  };
  it('names the question for an ordinary notebook', () => {
    expect(noticeFor(card)).toEqual({ title: 'An agent has a question for you', body: 'Claim the office?' });
  });
  it('says only that a run needs you for a private one, whatever the state', () => {
    for (const state of ['question', 'merge', 'interrupted', 'stalled', 'approval', 'floor'] as const) {
      const n = noticeFor({ ...card, state, private: true });
      expect(n).toEqual({ title: FLEET_PRIVATE_NOTICE, body: null });
    }
    expect(FLEET_PRIVATE_NOTICE).toBe('A run in a private notebook needs you');
  });
  it('clips a long body', () => {
    const n = noticeFor({ ...card, need: { ...card.need, ask: 'x'.repeat(300) } });
    expect(n.body?.length).toBeLessThanOrEqual(140);
  });
});

const quota = (used: number | null, over: Partial<RosterCard['quotas'][number]> = {}) => ({
  window: 'session',
  used,
  resets_at: '2026-11-23T08:00:00.000Z',
  stale: false,
  may_be_lower: false,
  ...over,
});
const plan = (id: string, state: string, quotas: RosterCard['quotas']): RosterCard => ({
  plan: { id, short: id[0]?.toUpperCase() + id.slice(1) },
  state,
  quotas,
});

describe('the usage roster', () => {
  it('lists the plans you use, tightest first, with the window and what is left', () => {
    const r = rosterOf([
      plan('claude', 'connected', [quota(0.3), quota(0.62, { window: 'week' })]),
      plan('codex', 'approaching', [quota(0.9, { may_be_lower: true })]),
      plan('kimi', 'connected', [quota(0.1, { window: 'day' })]),
    ]);
    expect(r.map((p) => p.id)).toEqual(['codex', 'claude', 'kimi']);
    expect(r[0]).toMatchObject({ state: 'approaching', window: 'session', may_be_lower: true });
    expect(r[1]).toMatchObject({ used: 0.62, window: 'week', state: 'ok' });
    expect(roomLeft(r[1]?.used ?? null)).toBe(38);
    expect(r[2]).toMatchObject({ window: 'day' });
  });

  it('leaves out a plan that is not in use now: signed out, not allowed, needing its tool, still connecting', () => {
    const r = rosterOf(
      ['signed_out', 'not_allowed', 'needs_tool', 'connecting', 'unclear'].map((s) =>
        plan(s, s, [quota(0.2)]),
      ),
    );
    expect(r).toEqual([]);
  });

  it('calls an exhausted plan exhausted, and a plan with only an old reading waiting, never a made-up figure', () => {
    const r = rosterOf([
      plan('claude', 'exhausted', [quota(1)]),
      plan('codex', 'waiting', [quota(0.5, { stale: true })]),
      plan('kimi', 'connected', []),
    ]);
    expect(r.find((p) => p.id === 'claude')).toMatchObject({ state: 'exhausted', used: 1 });
    expect(r.find((p) => p.id === 'codex')).toMatchObject({ state: 'waiting', used: null });
    expect(r.find((p) => p.id === 'kimi')).toMatchObject({ state: 'ok', used: null, window: null });
    expect(roomLeft(null)).toBeNull();
    expect(roomLeft(1.4)).toBe(0);
  });
});
