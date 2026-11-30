/**
 * ------------------------------------------------------------------
 *  Title    |  What one key typed into Ctrl K costs, in counts
 *  Ref      |  UI glitch pass (25 Nov) · test/bench/keystroke-counts.json
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Hold the bar to budgets that are counts, not seconds,
 *           |  so they mean the same on any machine: for each key of a
 *           |  query typed into the real Palette, how many times a row
 *           |  that did not change was drawn again, how many rows
 *           |  were drawn for a row that did, how many rows were
 *           |  mounted, how often the browser was asked for a layout
 *           |  measure, and how many commits it took to settle.
 *  How      |  The Palette is drawn in jsdom over 10, 500 and 2,000
 *           |  threads, and the same budgets hold for all three: what
 *           |  a key costs does not grow with how much there is. Rows
 *           |  are counted by wrapping cmdk's Command.Item, layout
 *           |  reads by wrapping the properties and methods that make
 *           |  a browser lay the page out, commits with a Profiler.
 *           |  Each budget and its one-line reason is in
 *           |  keystroke-counts.json beside budgets.json; a budget
 *           |  that is no longer needed is lowered there.
 *  Note     |  The matcher's own time is held by pnpm perf:keystone.
 * ------------------------------------------------------------------
 */
import * as Tooltip from '@radix-ui/react-tooltip';
import { QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render } from '@testing-library/react';
import { type ComponentType, Profiler, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import budgets from './keystroke-counts.json';

const nav = vi.hoisted(() => ({ navigate: vi.fn() }));
const rows = vi.hoisted(() => ({ renders: new Map<string, number>() }));
vi.mock('@tanstack/react-router', () => ({
  useNavigate: () => nav.navigate,
  useRouterState: ({ select }: { select: (s: unknown) => unknown }) =>
    select({ location: { pathname: '/' } }),
  Link: ({ children }: { children: ReactNode }) => <a href="#x">{children}</a>,
}));
vi.mock('../../src/lib/api', async (importOriginal) => {
  const real = await importOriginal<typeof import('../../src/lib/api')>();
  return {
    ...real,
    api: {
      get: vi.fn().mockRejectedValue(new Error('offline')),
      post: vi.fn().mockResolvedValue({}),
      put: vi.fn().mockResolvedValue({}),
      patch: vi.fn().mockResolvedValue({}),
      del: vi.fn().mockResolvedValue({}),
    },
  };
});
vi.mock('../../src/lib/prefetch', async (importOriginal) => {
  const real = await importOriginal<typeof import('../../src/lib/prefetch')>();
  return { ...real, prefetchTarget: vi.fn() };
});
// Every row of the bar is a cmdk item: count how often each is drawn, by its value.
vi.mock('cmdk', async (importOriginal) => {
  const real = await importOriginal<typeof import('cmdk')>();
  const Item = real.Command.Item as ComponentType<{ value?: string }>;
  const Counted = (props: { value?: string }) => {
    const key = props.value ?? '';
    rows.renders.set(key, (rows.renders.get(key) ?? 0) + 1);
    return <Item {...props} />;
  };
  return { ...real, Command: Object.assign(real.Command, { Item: Counted }) };
});

import { DEFAULT_PREFERENCES } from '@nvx/contracts';
import { keys } from '../../src/lib/data';
import { queryClient } from '../../src/lib/query';
import { Palette } from '../../src/palette/Palette';
import { usePrefs } from '../../src/state/prefs';
import { useUi } from '../../src/state/ui';

/** Reads that make a browser lay the page out: counted where jsdom lets them be wrapped. */
const reads = { n: 0 };
const undo: (() => void)[] = [];
function countReads() {
  const getter = (proto: object, name: string) => {
    const d = Object.getOwnPropertyDescriptor(proto, name);
    if (!d?.get) return;
    Object.defineProperty(proto, name, {
      configurable: true,
      get(this: unknown) {
        reads.n++;
        return (d.get as () => unknown).call(this);
      },
    });
    undo.push(() => Object.defineProperty(proto, name, d));
  };
  for (const n of ['offsetWidth', 'offsetHeight', 'offsetTop', 'offsetLeft'])
    getter(HTMLElement.prototype, n);
  for (const n of ['clientWidth', 'clientHeight', 'scrollHeight', 'scrollWidth', 'scrollTop'])
    getter(Element.prototype, n);
  const method = (owner: object, name: string) => {
    const real = (owner as Record<string, (...a: unknown[]) => unknown>)[name] as (
      ...a: unknown[]
    ) => unknown;
    (owner as Record<string, unknown>)[name] = function (this: unknown, ...args: unknown[]) {
      reads.n++;
      return real.apply(this, args);
    };
    undo.push(() => {
      (owner as Record<string, unknown>)[name] = real;
    });
  };
  method(Element.prototype, 'getBoundingClientRect');
  method(Element.prototype, 'getClientRects');
  method(window, 'getComputedStyle');
}

beforeEach(() => {
  Element.prototype.scrollIntoView = vi.fn();
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as never;
  queryClient.clear();
  usePrefs.setState({ prefs: DEFAULT_PREFERENCES });
  useUi.setState({ demo: true, paletteOpen: true, paletteScope: 'all', paletteQuery: '' });
  countReads();
});
afterEach(() => {
  for (const f of undo.splice(0)) f();
  useUi.setState({ paletteOpen: false });
});

function seed(count: number) {
  const items = Array.from({ length: count }, (_, i) => ({
    id: `t${i}`,
    title: i % 4 === 0 ? `Kite plans ${i}` : `Drift study ${i} on the importer`,
    notebookId: null,
    updatedAt: '2026-10-19',
    branches: 1,
  }));
  queryClient.setQueryData(keys.threads, { pages: [{ items, next: null }], pageParams: [null] });
}

interface Snap {
  /** value -> [group heading, text] for every row drawn. */
  at: Map<string, [string, string]>;
}
const snap = (): Snap => {
  const at = new Map<string, [string, string]>();
  for (const el of document.querySelectorAll<HTMLElement>('[cmdk-item]'))
    at.set(el.dataset.value ?? '', [
      el.closest('[cmdk-group]')?.querySelector('[cmdk-group-heading]')?.textContent ?? '',
      el.textContent ?? '',
    ]);
  return { at };
};

interface Key {
  typed: string;
  /** Rows that looked the same in the same group before and after, and how often each was drawn. */
  unchangedRenders: number;
  /** The most any one row was drawn for this key. */
  mostPerRow: number;
  mounted: number;
  reads: number;
  commits: number;
}

async function typeInto(count: number): Promise<Key[]> {
  seed(count);
  let commits = 0;
  render(
    <QueryClientProvider client={queryClient}>
      <Tooltip.Provider>
        <Profiler id="bar" onRender={() => commits++}>
          <Palette />
        </Profiler>
      </Tooltip.Provider>
    </QueryClientProvider>,
  );
  const input = document.querySelector('input[cmdk-input]') as HTMLInputElement;
  await act(() => new Promise((r) => setTimeout(r, 30)));
  const out: Key[] = [];
  for (const [i] of [...budgets.typed].entries()) {
    const typed = budgets.typed.slice(0, i + 1);
    const before = snap();
    rows.renders.clear();
    reads.n = 0;
    commits = 0;
    fireEvent.change(input, { target: { value: typed } });
    // Whatever follows the key (the deferred results, the highlight, a timer) is part of settling.
    await act(() => new Promise((r) => setTimeout(r, 30)));
    const after = snap();
    let unchangedRenders = 0;
    let mounted = 0;
    for (const [value, [group, text]] of after.at) {
      const was = before.at.get(value);
      if (!was) mounted++;
      else if (was[0] === group && was[1] === text) unchangedRenders += rows.renders.get(value) ?? 0;
    }
    out.push({
      typed,
      unchangedRenders,
      mostPerRow: Math.max(0, ...rows.renders.values()),
      mounted,
      reads: reads.n,
      commits,
    });
  }
  return out;
}

describe('the counters count', () => {
  it('see a layout read of each kind, so a count of 0 means nothing was read', () => {
    reads.n = 0;
    void document.body.offsetWidth;
    void document.body.clientHeight;
    document.body.getBoundingClientRect();
    getComputedStyle(document.body);
    expect(reads.n).toBe(4);
  });
});

describe('every budget says why', () => {
  it.each(Object.entries(budgets.budgets))('%s has a number and one line of reason', (_name, b) => {
    expect(Number.isInteger(b.max)).toBe(true);
    expect(b.why.length).toBeGreaterThan(20);
    expect(b.why).not.toContain('\n');
  });
});

describe('a key typed into the bar costs the same however much there is', () => {
  const worst: Record<string, Record<string, number>> = {};

  it.each(budgets.items)(
    'over %i threads',
    async (count) => {
      const keysTyped = await typeInto(count);
      const most = (f: (k: Key) => number) => Math.max(...keysTyped.map(f));
      worst[String(count)] = {
        unchangedRowRenders: most((k) => k.unchangedRenders),
        rendersPerRow: most((k) => k.mostPerRow),
        rowsMounted: most((k) => k.mounted),
        layoutReads: most((k) => k.reads),
        commitsToSettle: most((k) => k.commits),
      };
      for (const [name, got] of Object.entries(worst[String(count)] ?? {})) {
        const budget = (budgets.budgets as Record<string, { max: number }>)[name];
        expect(got, `${name} at ${count} threads (${budget?.max} allowed)`).toBeLessThanOrEqual(
          budget?.max ?? -1,
        );
      }
      if (process.env.COUNTS_SHOW) console.log(count, JSON.stringify(worst[String(count)]));
    },
    60_000,
  );
});
