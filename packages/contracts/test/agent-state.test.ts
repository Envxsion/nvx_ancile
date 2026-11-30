/**
 * The task-state contract: every version's fixture still reads, a newer version is refused rather than
 * guessed at, paths and lines are bounded so the record cannot hold a copy of the work, and a reader never
 * receives state from a more private scope (checked over every pair).
 */
import { describe, expect, it } from 'vitest';
import {
  canReadState,
  DEFAULT_TRUST,
  EXTENSION_KIND,
  RelPath,
  STATE_EVENT_FIXTURES,
  STATE_EVENT_KINDS,
  STATE_EVENT_VERSION,
  STATE_SCOPES,
  StateEventBody,
  type StateScopeRef,
  upcastStateEvent,
} from '../src/agent-state';

describe('schema-fixtures-per-version', () => {
  it('has a fixture for every version up to the current one', () => {
    const have = STATE_EVENT_FIXTURES.map((f) => f.v).sort();
    expect(have).toEqual(Array.from({ length: STATE_EVENT_VERSION }, (_, i) => i + 1));
  });

  it('reads every fixture event through its upcaster and the current schema', () => {
    for (const f of STATE_EVENT_FIXTURES) {
      for (const e of f.events) {
        const up = upcastStateEvent({ v: f.v, body: { kind: e.kind, payload: e.payload } });
        expect(up, `${e.kind} at v${f.v}`).not.toBeNull();
        expect(up?.v).toBe(STATE_EVENT_VERSION);
        expect(StateEventBody.safeParse(up?.body).success, `${e.kind} at v${f.v}`).toBe(true);
      }
    }
  });

  it('refuses a version newer than this build and one that is not a version', () => {
    expect(upcastStateEvent({ v: STATE_EVENT_VERSION + 1, body: {} })).toBeNull();
    expect(upcastStateEvent({ v: 0, body: {} })).toBeNull();
    expect(upcastStateEvent({ v: 1.5, body: {} })).toBeNull();
  });

  it('gives every kind a default trust, and the closed list has no extension kinds', () => {
    for (const k of STATE_EVENT_KINDS) expect(DEFAULT_TRUST[k]).toBeDefined();
    expect(STATE_EVENT_KINDS.some((k) => EXTENSION_KIND.test(k) || k.startsWith('ext:'))).toBe(false);
  });
});

describe('no content copies: what the record can hold', () => {
  it.each([
    '/etc/passwd',
    'C:/Users/me/x.ts',
    'C:\\x.ts',
    '../outside.ts',
    'a/../b.ts',
    'a\\b.ts',
    'a//b.ts',
    '',
  ])('refuses the path %j', (p) => {
    expect(RelPath.safeParse(p).success).toBe(false);
  });
  it('takes a path relative to the project folder', () => {
    expect(RelPath.safeParse('src/app/main.ts').success).toBe(true);
  });
  it('refuses a free line that is long or has a line break (a copy of the thread would not fit)', () => {
    const body = (text: string) => ({ kind: 'decision.made', payload: { what: text, why: 'because' } });
    expect(StateEventBody.safeParse(body('x'.repeat(301))).success).toBe(false);
    expect(StateEventBody.safeParse(body('one\ntwo')).success).toBe(false);
    expect(StateEventBody.safeParse(body('x'.repeat(300))).success).toBe(true);
  });
  it('refuses a kind that is not in the list', () => {
    expect(StateEventBody.safeParse({ kind: 'thread.copied', payload: {} }).success).toBe(false);
  });
});

describe('no-privacy-widening', () => {
  const notebooks = ['nb_a', 'nb_b'];
  const refs: StateScopeRef[] = [];
  for (const level of STATE_SCOPES)
    for (const notebook_id of level === 'workspace' ? [null] : notebooks) refs.push({ level, notebook_id });

  it('over every pair of scopes: a reader never receives a more private scope, or another notebook', () => {
    const rank = { workspace: 0, notebook: 1, private: 2 } as const;
    for (const reader of refs) {
      for (const state of refs) {
        const allowed = canReadState(reader, state);
        if (rank[reader.level] < rank[state.level])
          expect(allowed, JSON.stringify({ reader, state })).toBe(false);
        if (state.level !== 'workspace' && reader.notebook_id !== state.notebook_id)
          expect(allowed, JSON.stringify({ reader, state })).toBe(false);
        // Reading your own scope, or a less private one in your own notebook, is allowed.
        if (reader.level === state.level && reader.notebook_id === state.notebook_id)
          expect(allowed, JSON.stringify({ reader, state })).toBe(true);
      }
    }
  });
  it('lets open state be read from anywhere, and a private notebook read open state', () => {
    expect(
      canReadState({ level: 'workspace', notebook_id: null }, { level: 'workspace', notebook_id: null }),
    ).toBe(true);
    expect(
      canReadState({ level: 'private', notebook_id: 'nb_a' }, { level: 'workspace', notebook_id: null }),
    ).toBe(true);
  });
  it('does not let a reader with no notebook read notebook state', () => {
    expect(
      canReadState({ level: 'notebook', notebook_id: null }, { level: 'notebook', notebook_id: null }),
    ).toBe(false);
  });
});
