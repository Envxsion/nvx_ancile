/**
 * ------------------------------------------------------------------
 *  Title    |  The view in the address: validation and round trips
 *  Ref      |  ROADMAP W1 · lib/viewState.ts
 *  ID       |  cockpit/test
 * ------------------------------------------------------------------
 *  Purpose  |  An address is typed by hand, pasted from a mail and
 *           |  kept for months. Whatever it holds, a screen gets a
 *           |  value it understands or nothing, and a value that goes
 *           |  into the address comes back out the same.
 *  How      |  The pure functions, then the real router (memory
 *           |  history) with the app's route tree and codec.
 * ------------------------------------------------------------------
 */

import { createMemoryHistory } from '@tanstack/react-router';
import { describe, expect, it, vi } from 'vitest';

vi.mock('../src/lib/api', async (importOriginal) => {
  const real = await importOriginal<typeof import('../src/lib/api')>();
  return { ...real, api: { get: vi.fn(), post: vi.fn(), put: vi.fn(), patch: vi.fn(), del: vi.fn() } };
});

import { applyPatch } from '../src/lib/useFilters';
import {
  FILTER_KEYS,
  MAX_FILTER,
  oneOf,
  PANELS,
  parseSearch,
  stringifySearch,
  validateFilters,
  validateThreadSearch,
} from '../src/lib/viewState';
import { createAppRouter } from '../src/router';

describe('a thread address', () => {
  it('keeps a known panel tab and a plain message id', () => {
    for (const panel of PANELS)
      expect(validateThreadSearch({ panel, m: 'msg_01HZX3K9' })).toEqual({ panel, m: 'msg_01HZX3K9' });
    expect(validateThreadSearch({})).toEqual({});
  });

  it('drops a tab it does not know and an id that is not an identifier', () => {
    expect(validateThreadSearch({ panel: 'banana' })).toEqual({});
    expect(validateThreadSearch({ panel: 'SOURCES' })).toEqual({});
    expect(validateThreadSearch({ m: '../../etc' })).toEqual({});
    expect(validateThreadSearch({ m: 'a b' })).toEqual({});
    expect(validateThreadSearch({ m: '<script>' })).toEqual({});
    expect(validateThreadSearch({ m: 'x'.repeat(65) })).toEqual({});
    expect(validateThreadSearch({ m: 'x'.repeat(64) })).toEqual({ m: 'x'.repeat(64) });
    // One bad half does not take the good half with it.
    expect(validateThreadSearch({ panel: 'notes', m: '!' })).toEqual({ panel: 'notes' });
  });

  it('ignores keys it has not been told about', () => {
    expect(validateThreadSearch({ panel: 'tree', send: '1', run: 'now' })).toEqual({ panel: 'tree' });
  });
});

describe('filters', () => {
  it('keeps the generic keys as text, whatever the router made of them', () => {
    // A hand-made address can hold numbers and booleans once a JSON codec has had a go.
    expect(validateFilters({ level: 'error', follow: 1, q: 2026, kind: true })).toEqual({
      level: 'error',
      follow: '1',
      q: '2026',
      kind: 'true',
    });
  });

  it('drops empty values, other keys, objects and arrays; trims; and caps the length', () => {
    expect(validateFilters({ q: '   ', level: '', nope: 'x', since: { a: 1 }, kind: ['a'] })).toEqual({});
    expect(validateFilters({ q: '  key  ' })).toEqual({ q: 'key' });
    expect(validateFilters({ q: 'x'.repeat(MAX_FILTER + 50) }).q).toHaveLength(MAX_FILTER);
  });

  it('has one key set for every screen, so a moved screen keeps its links', () => {
    expect([...FILTER_KEYS].sort()).toEqual(
      [
        'component',
        'file',
        'find',
        'follow',
        'key',
        'kind',
        'level',
        'q',
        'scope',
        'service',
        'since',
        'status',
        'tab',
        'trace',
      ].sort(),
    );
  });

  it('picks a choice from a list or falls back, so a hand-edited address never breaks a screen', () => {
    const levels = ['debug', 'info', 'warn', 'error'] as const;
    expect(oneOf('error', levels, 'info')).toBe('error');
    expect(oneOf('loud', levels, 'info')).toBe('info');
    expect(oneOf(undefined, levels, 'info')).toBe('info');
    expect(oneOf('__proto__', levels, 'info')).toBe('info');
  });
});

describe('the codec', () => {
  it('reads values as text: 1 stays "1", 2026 stays "2026", true stays "true"', () => {
    expect(parseSearch('?follow=1&q=2026&on=true')).toEqual({ follow: '1', q: '2026', on: 'true' });
    expect(parseSearch('level=error')).toEqual({ level: 'error' });
    expect(parseSearch('')).toEqual({});
  });

  it('writes the short, readable query, and leaves empty values out', () => {
    expect(stringifySearch({ level: 'error', follow: '1' })).toBe('?level=error&follow=1');
    expect(stringifySearch({ q: '', level: undefined, since: null })).toBe('');
    expect(stringifySearch({})).toBe('');
    // Not JSON: no quotes around a number-like text.
    expect(stringifySearch({ follow: '1' })).not.toContain('%22');
  });

  it('round trips whatever a person can type', () => {
    for (const q of [
      'key',
      'two words',
      'a&b=c',
      'ünïcödé',
      '100%',
      'a+b',
      '#hash',
      '"quoted"',
      '1',
      'true',
    ]) {
      const back = parseSearch(stringifySearch({ q }));
      expect(back).toEqual({ q });
    }
  });
});

describe('patching the address', () => {
  it('sets a value, removes an empty one, and keeps what it was not asked about', () => {
    const prev = { trace: 'abc', level: 'error', q: 'old' };
    expect(applyPatch(prev, { q: 'new' })).toEqual({ trace: 'abc', level: 'error', q: 'new' });
    expect(applyPatch(prev, { level: undefined })).toEqual({ trace: 'abc', q: 'old' });
    expect(applyPatch(prev, { q: '' })).toEqual({ trace: 'abc', level: 'error' });
    // The old object is left alone.
    expect(prev).toEqual({ trace: 'abc', level: 'error', q: 'old' });
  });
});

describe('the real router', () => {
  /**
   * What the leaf route validated. (The router also hands a page every other key it was given, which
   * is why the screens read the address through the same validators again; see useFilters.)
   */
  const seen = (router: ReturnType<typeof createAppRouter>) =>
    (router.state.matches.at(-1) as unknown as { _strictSearch?: unknown } | undefined)?._strictSearch;

  async function at(path: string) {
    const history = createMemoryHistory({ initialEntries: [path] });
    const router = createAppRouter(history);
    await router.load();
    return { router, history };
  }

  it('reload keeps the panel, the message and the filters: the address is read back as it was written', async () => {
    const t = await at('/t/thr_1?panel=sources&m=msg_9');
    expect(seen(t.router)).toEqual({ panel: 'sources', m: 'msg_9' });
    const l = await at('/settings/health?tab=logs&level=error&follow=1&find=timeout');
    expect(seen(l.router)).toEqual({ tab: 'logs', level: 'error', follow: '1', find: 'timeout' });
    expect(l.router.state.location.pathname).toBe('/settings/health');
    const s = await at('/settings/models?q=key');
    expect(seen(s.router)).toEqual({ q: 'key' });
  });

  it('an old Admin address lands on its new home with its filters, the text one renamed', async () => {
    const l = await at('/admin/logs?level=error&follow=1&q=timeout');
    expect(l.router.state.location.pathname).toBe('/settings/health');
    expect(l.router.state.location.hash).toMatch(/logs$/);
    expect(seen(l.router)).toEqual({ level: 'error', follow: '1', find: 'timeout', tab: 'logs' });
    const m = await at('/admin/memory?file=USER.md');
    expect(m.router.state.location.pathname).toBe('/settings/knowledge');
    expect(seen(m.router)).toEqual({ file: 'USER.md' });
  });

  it('drops what is not valid when the address is read', async () => {
    const t = await at('/t/thr_1?panel=banana&m=..%2F..&extra=1');
    expect(seen(t.router)).toEqual({});
    const a = await at('/settings/health?tab=logs&level=error&bogus=1&find=');
    expect(seen(a.router)).toEqual({ tab: 'logs', level: 'error' });
  });

  it('writes the address back the way it was typed', async () => {
    const { router } = await at('/t/thr_1');
    await router.navigate({
      to: '/t/$threadId',
      params: { threadId: 'thr_1' },
      search: { panel: 'evidence' },
    });
    expect(router.history.location.href).toBe('/t/thr_1?panel=evidence');
    await router.navigate({
      to: '/settings/$group',
      params: { group: 'health' },
      search: { tab: 'logs', follow: '1' },
    });
    expect(router.history.location.href).toBe('/settings/health?tab=logs&follow=1');
  });

  it('changing a filter replaces the entry: Back goes to where you were, Forward comes back with the filter', async () => {
    const { router, history } = await at('/');
    await router.navigate({ to: '/settings/$group', params: { group: 'health' }, search: { tab: 'logs' } });
    const length = history.length;
    // A filter set three times, as typing and clicking would.
    for (const q of ['t', 'ti', 'tim'])
      await router.navigate({
        to: '.',
        search: ((prev: Record<string, unknown>) => applyPatch(prev, { find: q })) as never,
        replace: true,
      });
    await router.navigate({
      to: '.',
      search: ((prev: Record<string, unknown>) => applyPatch(prev, { level: 'error' })) as never,
      replace: true,
    });
    expect(history.length).toBe(length);
    expect(router.history.location.href).toBe('/settings/health?tab=logs&find=tim&level=error');
    history.back();
    await router.load();
    expect(router.state.location.pathname).toBe('/');
    history.forward();
    await router.load();
    expect(router.state.location.pathname).toBe('/settings/health');
    expect(seen(router)).toEqual({ tab: 'logs', find: 'tim', level: 'error' });
  });

  it('clearing a filter takes it out of the address', async () => {
    const { router } = await at('/settings/health?tab=logs&level=error&follow=0');
    await router.navigate({
      to: '.',
      search: ((prev: Record<string, unknown>) => applyPatch(prev, { follow: undefined })) as never,
      replace: true,
    });
    expect(router.history.location.href).toBe('/settings/health?tab=logs&level=error');
  });
});
