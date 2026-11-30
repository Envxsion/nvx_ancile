/**
 * K2a: Now, Keystone with nothing typed. Each item (approvals waiting, agents
 * working, a failed terminal command, today's spend against its limits, the last
 * three threads) and the claims it makes: always badges, so Now never takes the
 * view's one bold move. Also the pieces Now and the bar stand on: the terminal's
 * command history, the prefixes, the one verb list and trigger words.
 */

import type { Action } from '@nvx/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { type NowInputs, nowRows } from '../src/keystone/now';
import { chipOf, parsePrefix, scopeIncludes, scopeOfChar, visiblePrefixes } from '../src/keystone/prefixes';
import { triggerFor, triggerProblem, withoutTrigger, withTrigger, wordsFor } from '../src/keystone/triggers';
import { mergeVerbs, type PaletteVerb, registerVerb, registryVerbs } from '../src/keystone/verbs';
import { createArbiter, isBold } from '../src/runtime/attention';
import { lastSignal, resetSignals } from '../src/runtime/signals';
import { commandHistory, lastFailure, noteMark, resetCommandHistory } from '../src/terminal/history';

const base: NowInputs = { approvals: 0, agents: 0, todayUsd: null, threads: [], failure: null };
const threads = [
  { id: 'thr_a', title: 'Oldest', updatedAt: '2026-11-01T00:00:00Z' },
  { id: 'thr_b', title: 'Newest', updatedAt: '2026-11-07T00:00:00Z' },
  { id: 'thr_c', title: 'Middle', updatedAt: '2026-11-04T00:00:00Z' },
  { id: 'thr_d', title: 'Second', updatedAt: '2026-11-06T00:00:00Z' },
];

describe('Now', () => {
  it('is empty when nothing is happening and nothing has been opened', () => {
    expect(nowRows(base)).toEqual([]);
  });

  it('lists approvals waiting first, then agents working', () => {
    const rows = nowRows({ ...base, approvals: 2, agents: 1 });
    expect(rows.map((r) => r.title)).toEqual(['2 approvals waiting', '1 agent working']);
    expect(rows[0]?.claim).toMatchObject({ class: 'waiting', kind: 'badge' });
    expect(rows[1]?.claim).toMatchObject({ class: 'live', kind: 'badge' });
  });

  it('names a failed terminal command, never its output', () => {
    const failure = {
      id: 'cmd_1',
      tab: 't',
      command: 'uv run pytest',
      code: 1,
      ms: 800,
      startedAt: 0,
      endedAt: 1,
      agent: false,
    };
    const [row] = nowRows({ ...base, failure });
    expect(row).toMatchObject({ title: 'uv run pytest failed', meta: 'Exit 1 · in the terminal' });
    expect(row?.claim).toMatchObject({ class: 'other', kind: 'badge' });
  });

  it('says today’s spend against its limit, and a plan as a share, never as dollars it is not', () => {
    expect(nowRows({ ...base, todayUsd: 1.234 })[0]?.title).toBe('$1.23 today');
    expect(nowRows({ ...base, todayUsd: 1.2, limitUsd: 5 })[0]).toMatchObject({
      title: '$1.20 of $5.00 today',
      meta: 'Spend against your limit',
    });
    expect(nowRows({ ...base, todayUsd: 0, plan: { label: 'Claude plan', percent: 42.4 } })[0]?.title).toBe(
      '$0.00 today · Claude plan 42% used',
    );
    expect(nowRows({ ...base, todayUsd: 0.004 })[0]?.title).toBe('under $0.01 today');
  });

  it('shows the last three threads, newest first, as places to go', () => {
    const rows = nowRows({ ...base, threads });
    expect(rows.map((r) => r.title)).toEqual(['Newest', 'Second', 'Middle']);
    expect(rows[0]).toMatchObject({
      key: 'thread thr_b now',
      go: { to: '/t/$threadId', params: { threadId: 'thr_b' } },
    });
    expect(rows[0]?.claim).toBeUndefined();
  });

  it('never claims a bold move, so another feature’s bold move is still granted', () => {
    const arb = createArbiter({ now: () => 0, log: () => undefined });
    const failure = {
      id: 'cmd_1',
      tab: 't',
      command: 'x',
      code: 2,
      ms: 1,
      startedAt: 0,
      endedAt: 1,
      agent: false,
    };
    const rows = nowRows({ ...base, approvals: 1, agents: 3, todayUsd: 2, failure, threads });
    const claims = rows.flatMap((r) => (r.claim ? [r.claim] : []));
    expect(claims).toHaveLength(4);
    for (const c of claims) {
      expect(isBold(c.kind)).toBe(false);
      arb.claim({ ...c, view: 'thread' });
    }
    const bold = arb.claim({ id: 'composer.edge', class: 'live', kind: 'glow', view: 'thread' });
    expect(bold.state).toBe('granted');
    // The marks Now draws: waiting and live are granted as badges, value goes to the bar, other is gathered.
    expect(arb.grantOf('keystone.now.approvals')?.state).toBe('granted');
    expect(arb.grantOf('keystone.now.agents')?.state).toBe('granted');
    expect(arb.grantOf('keystone.now.spend')?.state).toBe('moved-to-bar');
    expect(arb.grantOf('keystone.now.terminal')?.state).toBe('gathered');
  });
});

describe('the terminal’s command history', () => {
  beforeEach(() => {
    resetCommandHistory();
    resetSignals();
  });
  afterEach(() => resetCommandHistory());

  it('keeps each command with its exit code and time, never its output', () => {
    noteMark('tab_1', { kind: 'start', command: 'pnpm test' }, { now: 1000 });
    noteMark('tab_1', { kind: 'end', code: 1, ms: 800 }, { now: 1800 });
    noteMark('tab_2', { kind: 'start', command: 'ls' }, { now: 2000 });
    const [running, failed] = commandHistory();
    expect(running).toMatchObject({ command: 'ls', code: null, endedAt: null });
    expect(failed).toMatchObject({ command: 'pnpm test', code: 1, ms: 800, endedAt: 1800 });
    expect(Object.keys(failed ?? {})).not.toContain('output');
  });

  it('sends no signals itself: they come once, from Core’s terminal list (EH1b)', () => {
    noteMark('tab_1', { kind: 'start', command: 'secret-tool --token abc' }, { now: 1 });
    noteMark('tab_1', { kind: 'end', code: 0, ms: 12 }, { now: 13 });
    expect(lastSignal('terminal.command.started')).toBeUndefined();
    expect(lastSignal('terminal.command.ended')).toBeUndefined();
  });

  it('points Now at a failure only while it is the latest and recent', () => {
    noteMark('t', { kind: 'start', command: 'a' }, { now: 0 });
    noteMark('t', { kind: 'end', code: 2, ms: 5 }, { now: 5 });
    expect(lastFailure(60_000, 10)?.command).toBe('a');
    expect(lastFailure(60_000, 120_000)).toBeNull();
    noteMark('t', { kind: 'start', command: 'b' }, { now: 20 });
    noteMark('t', { kind: 'end', code: 0, ms: 5 }, { now: 25 });
    expect(lastFailure(60_000, 30)).toBeNull();
  });
});

describe('prefixes', () => {
  it.each([
    ['>new', 'commands', 'new'],
    ['@research', 'agents', 'research'],
    ['#drift', 'tags', 'drift'],
    ['/grain', 'settings', 'grain'],
    [',grain', 'settings', 'grain'],
    ['?why', 'ask', 'why'],
    ['$ today', 'cost', 'today'],
    ['~ paper', 'files', 'paper'],
    ['plain', 'all', 'plain'],
  ])('%s', (text, scope, query) => {
    expect(parsePrefix(text, { web: false })).toEqual({ scope, query });
  });

  it('keeps ! as text until the search layer answers, then makes it a chip', () => {
    expect(parsePrefix('!weather', { web: false })).toEqual({ scope: 'all', query: '!weather' });
    expect(parsePrefix('!weather', { web: true })).toEqual({ scope: 'web', query: 'weather' });
    expect(visiblePrefixes({ web: false }).map((p) => p.char)).toEqual(['>', '@', '#', '/', '?', '$', '~']);
    expect(visiblePrefixes({ web: true }).map((p) => p.char)).toContain('!');
    expect(scopeOfChar(',', { web: false })).toBe('settings');
  });

  it('names each chip and what each scope shows', () => {
    expect(chipOf('agents')?.label).toBe('Notebooks and agents');
    expect(chipOf('models')?.label).toBe('Models');
    expect(chipOf('all')).toBeNull();
    expect(scopeIncludes('agents', 'engines')).toBe(true);
    expect(scopeIncludes('files', 'notes')).toBe(true);
    expect(scopeIncludes('ask', 'threads')).toBe(false);
  });
});

describe('the one verb list', () => {
  const run = () => undefined;
  const palette: PaletteVerb[] = [
    { id: 'terminal-open', label: 'Open terminal', icon: 'terminal', binding: 'terminal.open', run },
    { id: 'settings', label: 'Open settings', icon: 'settings', binding: 'settings.open', run },
  ];
  const action = (o: Partial<Action> & Pick<Action, 'id' | 'label'>): Action => ({
    icon: 'eye',
    kinds: ['space'],
    group: 'act',
    risk: 'read',
    undo: 'none',
    tier: 'free',
    ...o,
  });

  it('joins the palette’s commands and the registry’s, one row per thing', () => {
    const verbs = mergeVerbs(palette, [
      action({ id: 'open-terminal', label: 'Show or hide the terminal', binding: 'terminal.open' }),
      action({ id: 'split-right', label: 'Split right', binding: 'tile.splitRight' }),
      action({ id: 'open-settings-too', label: 'Open the settings' }),
      action({ id: 'thread-only', label: 'Rename', kinds: ['thread'] }),
      action({ id: 'planned-one', label: 'Later', planned: true }),
    ]);
    expect(verbs.map((v) => v.id)).toEqual(['terminal-open', 'settings', 'split-right']);
    expect(verbs[0]?.ids).toEqual(['terminal-open', 'open-terminal']);
    expect(verbs[0]?.words).toContain('show or hide the terminal');
    expect(verbs[1]?.ids).toContain('open-settings-too');
    // Nothing on screen runs the tiler's binding yet: listed, not offered.
    expect(verbs[2]).toMatchObject({ from: 'registry', disabled: 'Not available here' });
  });

  it('a feature can run its own registry action', () => {
    const ran = vi.fn();
    const off = registerVerb('split-right', ran);
    const [, , split] = mergeVerbs(palette, [action({ id: 'split-right', label: 'Split right' })]);
    expect(split?.disabled).toBeUndefined();
    split?.run();
    expect(ran).toHaveBeenCalled();
    off();
  });

  it('never offers an approval’s safety action or an object’s action as a verb', () => {
    expect(
      registryVerbs([
        action({ id: 'approve-once', label: 'Approve once', kinds: ['approval'], safety: true }),
        action({ id: 'pin', label: 'Pin', kinds: ['thread'] }),
        action({ id: 'focus-next-region', label: 'Move to the next part of the window' }),
      ]).map((a) => a.id),
    ).toEqual(['focus-next-region']);
  });
});

describe('trigger words', () => {
  it('opens its result when typed, folded', () => {
    const t = withTrigger({}, 'TT', 'thread:thr_1');
    expect(t).toEqual({ tt: 'thread:thr_1' });
    expect(triggerFor(t, ' tt ')).toBe('thread:thr_1');
    expect(triggerFor(t, 'tide')).toBeNull();
    expect(wordsFor(t, 'thread:thr_1')).toEqual(['tt']);
    expect(withoutTrigger(t, 'tt')).toEqual({});
  });

  it('says why a word cannot be used', () => {
    const t = { tt: 'thread:thr_1' };
    expect(triggerProblem('', t, 'x')).toBe('Type a word first.');
    expect(triggerProblem('>go', t, 'x')).toMatch(/cannot start with >/);
    expect(triggerProblem('tt', t, 'notebook:nb_1')).toMatch(/already opens something else/);
    expect(triggerProblem('tt', t, 'thread:thr_1')).toBeNull();
    expect(triggerProblem('one two three', t, 'x')).toBe('Use one or two words.');
    expect(triggerProblem('x'.repeat(30), t, 'x')).toMatch(/24 characters/);
  });
});
