/**
 * Keystone's rows are not drawn again when nothing about them changed (25 Nov: every key redrew every row).
 * The bar builds each result again on each render, so a row is the same row when what it draws is the same,
 * whatever functions it carries.
 */
import { render } from '@testing-library/react';
import { Command } from 'cmdk';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Row, sameItem } from '../src/keystone/Rows';
import type { KItem } from '../src/keystone/types';

const keysFor = vi.hoisted(() => vi.fn((_binding?: string) => 'N'));
vi.mock('../src/keys/registry', async (orig) => ({
  ...(await orig<typeof import('../src/keys/registry')>()),
  keysFor,
}));

const item = (extra: Partial<KItem> = {}): KItem => ({
  key: 'thread thr_1',
  section: 'threads',
  title: 'Drift study',
  icon: 'thread',
  meta: 'Research',
  go: { to: '/t/$threadId', params: { threadId: 'thr_1' } },
  run: () => undefined,
  ...extra,
});

describe('sameItem', () => {
  it('ignores the handlers a result carries', () => {
    expect(sameItem(item(), item({ run: () => 1, go: { to: '/' } }))).toBe(true);
  });

  it('sees every word or mark the row draws', () => {
    const a = item();
    for (const change of [
      { title: 'Drift notes' },
      { meta: 'Archive' },
      { snippet: 'a «drift» in context' },
      { state: 'On' },
      { current: true },
      { disabled: 'needs a key' },
      { unavailable: true },
      { destructive: true },
      { binding: 'thread.new' },
      { icon: 'pin' as const },
      { hue: 'saffron' },
    ] satisfies Partial<KItem>[])
      expect(sameItem(a, item(change)), JSON.stringify(change)).toBe(false);
  });
});

describe('Row', () => {
  // cmdk measures with these; jsdom has neither.
  beforeEach(() => {
    Element.prototype.scrollIntoView = vi.fn();
    globalThis.ResizeObserver ??= class {
      observe() {}
      unobserve() {}
      disconnect() {}
    } as never;
    keysFor.mockClear();
  });

  /** A row that has a key binding reads its keys each time it is drawn: that is how a draw is counted. */
  function draw(first: KItem, onChoose: (i: KItem) => void) {
    const ui = (it: KItem, choose: (i: KItem) => void, extra: { confirming?: boolean } = {}) => (
      <Command shouldFilter={false}>
        <Command.List>
          <Row item={it} onChoose={choose} {...extra} />
        </Command.List>
      </Command>
    );
    const view = render(ui(first, onChoose));
    keysFor.mockClear();
    return {
      again: (it: KItem, choose = onChoose, extra = {}) => view.rerender(ui(it, choose, extra)),
    };
  }
  const bound = (extra: Partial<KItem> = {}) => item({ binding: 'thread.new', ...extra });

  it('is not drawn again for a result that looks the same, and is when it looks different', () => {
    const choose = vi.fn();
    const { again } = draw(bound(), choose);
    again(bound({ run: () => 2 }));
    again(bound({ run: () => 3 }));
    expect(keysFor).not.toHaveBeenCalled();
    again(bound({ meta: 'Archive' }));
    expect(keysFor).toHaveBeenCalledTimes(1);
    again(bound({ meta: 'Archive' }), choose, { confirming: true });
    expect(keysFor).toHaveBeenCalledTimes(2);
  });

  it('is drawn again when the function that chooses it is a new one, as before', () => {
    const { again } = draw(bound(), vi.fn());
    again(bound(), vi.fn());
    expect(keysFor).toHaveBeenCalledTimes(1);
  });
});
