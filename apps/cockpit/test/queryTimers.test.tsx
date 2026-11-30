/**
 * ------------------------------------------------------------------
 *  Title    |  No stale timer at rest
 *  Ref      |  EF1 §1 (Rest: no timer more often than once a minute)
 *           |  · IB1 part a · lib/query.ts · lib/busFed.ts
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  TanStack Query arms a timer for every mounted query to
 *           |  mark it stale when its staleTime runs out. The app has
 *           |  dozens mounted, so at rest dozens of timers fired, and
 *           |  every one re-rendered what listened. Nobody reads
 *           |  "stale" from the clock: a query is refetched when it
 *           |  is opened or the window regains focus, if it is old
 *           |  enough, and when a message from Core says so. So the
 *           |  age is now worked out at those moments, with the same
 *           |  numbers, and no timer runs. A query a bus topic keeps
 *           |  fresh is never old: it is stale only when a message
 *           |  says so.
 *  How      |  The real query client with fake timers and a fake
 *           |  clock; the table is checked against the bus table.
 * ------------------------------------------------------------------
 */
import { TOPICS, type TopicName } from '@nvx/contracts/bus';
import {
  focusManager,
  type QueryClient,
  QueryClientProvider,
  timeoutManager,
  useQuery,
} from '@tanstack/react-query';
import { act, renderHook } from '@testing-library/react';
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { isBusFed } from '../src/lib/busFed';
import { BINDINGS } from '../src/lib/events';
import { createQueryClient } from '../src/lib/query';

/** Every delay the query client asked for. */
let asked: number[] = [];
/** The query client keeps a week-long timer to forget a query nobody shows: not a wake-up at rest. */
const DAY = 24 * 60 * 60_000;
const awake = () => asked.filter((ms) => ms < DAY);

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] });
  vi.setSystemTime(new Date('2026-10-26T12:00:00Z'));
  asked = [];
  const real = timeoutManager.setTimeout.bind(timeoutManager);
  vi.spyOn(timeoutManager, 'setTimeout').mockImplementation(((cb: () => void, ms: number) => {
    asked.push(ms);
    return real(cb, ms);
  }) as never);
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

const wrapper = (client: QueryClient) => {
  const Wrapper = ({ children }: { children: ReactNode }) =>
    createElement(QueryClientProvider, { client }, children);
  return Wrapper;
};

/** Mount a query and let it load. `fetches` counts the times its function ran. */
async function mount(client: QueryClient, key: unknown[], extra: { staleTime?: number } = {}) {
  const fetches = { n: 0 };
  const view = renderHook(
    () =>
      useQuery({
        queryKey: key,
        queryFn: async () => {
          fetches.n++;
          return { n: fetches.n };
        },
        ...extra,
      }),
    { wrapper: wrapper(client) },
  );
  await act(async () => {
    await vi.advanceTimersByTimeAsync(0);
  });
  return { fetches, view };
}

const focus = async () => {
  await act(async () => {
    focusManager.setFocused(false);
    focusManager.setFocused(true);
    await vi.advanceTimersByTimeAsync(0);
  });
};

describe('a mounted query sets no timer', () => {
  it('with the default staleTime, or one of its own', async () => {
    const client = createQueryClient();
    await mount(client, ['plain']);
    await mount(client, ['own'], { staleTime: 5 * 60_000 });
    await mount(client, ['minute'], { staleTime: 60_000 });
    // Nothing is armed for any of them: no stale timer, however long the staleTime.
    expect(awake()).toEqual([]);
    await vi.advanceTimersByTimeAsync(60 * 60_000);
    expect(awake()).toEqual([]);
  });

  it('and none for a query a bus topic keeps fresh', async () => {
    const client = createQueryClient();
    await mount(client, ['system-health'], { staleTime: 10_000 });
    expect(awake()).toEqual([]);
  });
});

describe('but a query is still refetched when it is old enough, as before', () => {
  it('on regaining focus: not at 29 seconds, yes after 31 (the default 30)', async () => {
    const client = createQueryClient();
    const { fetches } = await mount(client, ['plain']);
    expect(fetches.n).toBe(1);
    vi.setSystemTime(Date.now() + 29_000);
    await focus();
    expect(fetches.n).toBe(1);
    vi.setSystemTime(Date.now() + 2_000);
    await focus();
    expect(fetches.n).toBe(2);
  });

  it('with its own staleTime', async () => {
    const client = createQueryClient();
    const { fetches } = await mount(client, ['own'], { staleTime: 5 * 60_000 });
    vi.setSystemTime(Date.now() + 4 * 60_000);
    await focus();
    expect(fetches.n).toBe(1);
    vi.setSystemTime(Date.now() + 61_000);
    await focus();
    expect(fetches.n).toBe(2);
  });

  it('when it is opened again: not within the staleTime, yes after it', async () => {
    const client = createQueryClient();
    const first = await mount(client, ['plain']);
    first.view.unmount();
    const loads = () => client.getQueryState(['plain'])?.dataUpdateCount;
    expect(loads()).toBe(1);
    vi.setSystemTime(Date.now() + 10_000);
    const again = await mount(client, ['plain']);
    expect(loads()).toBe(1); // the cache answered
    again.view.unmount();
    vi.setSystemTime(Date.now() + 60_000);
    await mount(client, ['plain']);
    expect(loads()).toBe(2); // old enough: asked again
  });

  it('when a message from Core says it changed, at any age', async () => {
    const client = createQueryClient();
    const { fetches } = await mount(client, ['plain']);
    await act(async () => {
      await client.invalidateQueries({ queryKey: ['plain'] });
    });
    expect(fetches.n).toBe(2);
  });

  it('when it was never loaded, or failed, as always', async () => {
    const client = createQueryClient();
    let ok = false;
    const view = renderHook(
      () =>
        useQuery({
          queryKey: ['flaky'],
          retry: false,
          queryFn: async () => {
            if (!ok) throw new Error('down');
            return 'fine';
          },
        }),
      { wrapper: wrapper(client) },
    );
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(view.result.current.isError).toBe(true);
    ok = true;
    await focus();
    expect(view.result.current.data).toBe('fine');
  });
});

describe('a query a topic keeps fresh is never old', () => {
  it('is not refetched on focus however long it has been, until a message says so', async () => {
    const client = createQueryClient();
    const { fetches } = await mount(client, ['system-health']);
    vi.setSystemTime(Date.now() + 6 * 60 * 60_000);
    await focus();
    expect(fetches.n).toBe(1);
    await act(async () => {
      await client.invalidateQueries({ queryKey: ['system-health'] });
    });
    expect(fetches.n).toBe(2);
  });
});

describe('prefetching keeps the staleTime it was asked with', () => {
  it('fetchQuery with a staleTime still refetches old data', async () => {
    const client = createQueryClient();
    let n = 0;
    const options = { queryKey: ['p'], queryFn: async () => ++n, staleTime: 60_000 };
    await client.fetchQuery(options);
    vi.setSystemTime(Date.now() + 30_000);
    await client.fetchQuery(options);
    expect(n).toBe(1);
    vi.setSystemTime(Date.now() + 40_000);
    await client.fetchQuery(options);
    expect(n).toBe(2);
  });
});

describe('the bus table and the list of fed queries agree', () => {
  /** Keys a topic's binding makes stale, from the registry's own sample payload. */
  const keysOf = (topic: TopicName): (readonly unknown[])[] => {
    const binding = BINDINGS[topic] as { stale?: (e: unknown) => (readonly unknown[])[] };
    if (!binding.stale) return [];
    const sample = {
      ...(TOPICS[topic].versions.at(-1)?.fixtures[0] as Record<string, unknown>),
      type: topic,
      seq: 1,
      at: '2026-10-26T09:00:00.000Z',
    };
    return binding.stale(sample);
  };

  it('every fed query is one that a bus topic refreshes', () => {
    const refreshed = (Object.keys(BINDINGS) as TopicName[]).flatMap(keysOf);
    const fed = [
      ['system-health'],
      ['ops', 'health'],
      ['ops', 'licence'],
      ['license'],
      ['system', 'pro-data'],
      ['system', 'update-offer'],
      ['update-offer'],
      ['desktop-state'],
      ['compute'],
      ['ops', 'automations'],
      ['approvals'],
    ];
    for (const key of fed) {
      expect(isBusFed(key), `${key.join('/')} is listed as fed`).toBe(true);
      expect(
        refreshed.some((k) => key.every((part, i) => k[i] === part)),
        `a topic refreshes ${key.join('/')}`,
      ).toBe(true);
    }
  });

  it('and a query nobody refreshes by topic is not treated as fed', () => {
    for (const key of [['models'], ['sources', 'nbk_1'], ['usage'], ['thread', 't1'], ['ops', 'logs']])
      expect(isBusFed(key), key.join('/')).toBe(false);
    // Longer keys under a fed one are fed too (one compute.changed makes everything under compute stale).
    expect(isBusFed(['compute', 'nodes'])).toBe(true);
    expect(isBusFed(['ops', 'health', 'probe'])).toBe(true);
  });
});
