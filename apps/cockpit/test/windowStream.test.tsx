/**
 * The window stream (IB1a): every topic has a line in the table, a topic message makes exactly the
 * queries it maps to stale, the stream tells Core what the window wants and when it is hidden,
 * Core's boot id turns a restart into "ask again", and the timers the screens used to poll with are
 * gone (a source scan, and the hooks themselves with the cache's own options).
 */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { type BusEnvelope, TOPICS, type TopicName } from '@nvx/contracts/bus';
import { QueryClientProvider } from '@tanstack/react-query';
import { renderHook } from '@testing-library/react';
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, type MockInstance, vi } from 'vitest';
import { api } from '../src/lib/api';
import { useConnection } from '../src/lib/connection';
import {
  BASE_TOPICS,
  BINDINGS,
  handleMessage,
  resetWindowStream,
  startWindowStream,
  useStreamTopics,
  wantedTopics,
} from '../src/lib/events';
import { queryClient } from '../src/lib/query';
import { useBusyStore } from '../src/thread/busy-store';

const navigate = vi.fn();
const ctx = { navigate };

let seq = 0;
function env(topic: TopicName, payload: unknown, over: Partial<BusEnvelope> = {}): BusEnvelope {
  return {
    id: '01JC0000000000000000000000',
    seq: ++seq,
    at: '2026-10-26T09:00:00.000Z',
    kind: 'event',
    topic,
    v: 1,
    trace_id: null,
    cause: null,
    correlation: null,
    principal: 'service:core',
    scope: {},
    privacy: 'standard',
    trust: 'own',
    key: null,
    payload,
    ...over,
  };
}

/** A fixture payload from the registry, so a test never invents a shape that Core would not send. */
const sample = (topic: TopicName, over: Record<string, unknown> = {}) => ({
  ...(TOPICS[topic].versions.at(-1)?.fixtures[0] as Record<string, unknown>),
  ...over,
});

const stale = (key: readonly unknown[]) => queryClient.getQueryState(key)?.isInvalidated === true;
const seed = (...keys: (readonly unknown[])[]) => {
  for (const k of keys) queryClient.setQueryData(k, 'x');
};

afterEach(() => {
  queryClient.clear();
  resetWindowStream();
  navigate.mockReset();
  vi.restoreAllMocks();
});

describe('the table', () => {
  it('has a line for every topic on the bus and none for anything else', () => {
    expect(Object.keys(BINDINGS).sort()).toEqual(Object.keys(TOPICS).sort());
  });

  it('asks for the topics that do something, and for a screen’s own only while it is open', () => {
    expect(BASE_TOPICS).toContain('health.changed');
    expect(BASE_TOPICS).toContain('run.updated');
    expect(BASE_TOPICS).toContain('automation.changed');
    // One page asks for the probes; nobody else wants them.
    expect(BASE_TOPICS).not.toContain('health.probed');
    // Nothing in the Cockpit shows these yet, so the window does not ask for them.
    expect(BASE_TOPICS).not.toContain('run.state.changed');
    expect(BASE_TOPICS).not.toContain('node.operation');
    for (const t of BASE_TOPICS) expect(TOPICS[t], t).toBeDefined();
  });
});

describe('a topic message makes the queries it maps to stale', () => {
  const cases: {
    topic: TopicName;
    payload?: Record<string, unknown>;
    /** Queries as screens hold them (longer than the prefix the table names). */
    stale: (readonly unknown[])[];
    fresh?: (readonly unknown[])[];
  }[] = [
    { topic: 'health.changed', stale: [['system-health'], ['ops', 'health']], fresh: [['threads']] },
    { topic: 'health.probed', stale: [['ops', 'health']], fresh: [['system-health']] },
    {
      topic: 'automation.changed',
      stale: [
        ['ops', 'automations'],
        ['ops', 'traces', false, ''],
      ],
    },
    {
      topic: 'compute.changed',
      stale: [
        ['compute', 'nodes'],
        ['compute', 'costs'],
        ['compute', 'status'],
      ],
    },
    {
      topic: 'desktop.changed',
      stale: [['desktop-state'], ['update-offer'], ['update-channel'], ['system', 'update-offer']],
    },
    {
      topic: 'license.changed',
      stale: [
        ['license', 'details'],
        ['ops', 'licence'],
        ['system', 'pro-data'],
        ['system', 'update-offer'],
      ],
    },
    { topic: 'notebook.changed', stale: [['notebooks'], ['scope', 'notebook', 'nbk_1']] },
    { topic: 'approval.requested', stale: [['approvals']] },
    { topic: 'approval.resolved', stale: [['approvals']] },
    {
      topic: 'repo.changed',
      stale: [
        ['repos', 'repo_1'],
        ['repos', 'linked'],
      ],
    },
    {
      topic: 'run.updated',
      payload: { status: 'running', thread_id: 'thr_1' },
      stale: [['threads'], ['tree', 'thr_1'], ['budget', 'thr_1']],
      // A run that has only started has spent nothing and left no trace.
      fresh: [['usage', 'report', '30d', ''], ['credit'], ['ops', 'traces', false, '']],
    },
    {
      topic: 'run.updated',
      payload: { status: 'succeeded', thread_id: 'thr_1' },
      stale: [
        ['threads'],
        ['usage', 'report', '30d', ''],
        ['usage', 'report', 'claude-code'],
        ['credit'],
        ['ops', 'traces', false, ''],
      ],
      // The limits come from Claude Code, not from a run.
      fresh: [['usage', 'plan-limits']],
    },
  ];

  for (const c of cases) {
    it(`${c.topic}${c.payload?.status ? ` (${String(c.payload.status)})` : ''}`, () => {
      seed(...c.stale, ...(c.fresh ?? []));
      handleMessage(env(c.topic, sample(c.topic, c.payload)), ctx);
      for (const key of c.stale) expect(stale(key), `${JSON.stringify(key)} is stale`).toBe(true);
      for (const key of c.fresh ?? []) expect(stale(key), `${JSON.stringify(key)} is untouched`).toBe(false);
    });
  }

  it('can fail: a topic that maps to nothing leaves every query alone', () => {
    seed(['threads'], ['system-health'], ['compute', 'nodes']);
    handleMessage(env('run.state.changed', { run: 'run_1', seq: 3 }), ctx);
    handleMessage(env('node.operation', sample('node.operation')), ctx);
    expect(stale(['threads'])).toBe(false);
    expect(stale(['system-health'])).toBe(false);
    expect(stale(['compute', 'nodes'])).toBe(false);
  });

  it('ignores a topic it has never heard of, and a payload that does not match', () => {
    seed(['threads']);
    expect(() => handleMessage(env('made.up' as TopicName, { a: 1 }), ctx)).not.toThrow();
    expect(() => handleMessage(env('run.updated', { run_id: 'run_1' }), ctx)).not.toThrow();
    expect(stale(['threads'])).toBe(false);
  });

  it('reads a waiting message’s thread again when a run in that thread moves, and no other', () => {
    seed(['thread', 'thr_1'], ['thread', 'thr_2']);
    useBusyStore.getState().set('thr_1', { state: 'waiting', again: async () => true, since: Date.now() });
    handleMessage(env('run.updated', sample('run.updated', { thread_id: 'thr_2' })), ctx);
    expect(stale(['thread', 'thr_1'])).toBe(false);
    handleMessage(
      env('run.updated', sample('run.updated', { thread_id: 'thr_1', status: 'succeeded' })),
      ctx,
    );
    expect(stale(['thread', 'thr_1'])).toBe(true);
    expect(stale(['thread', 'thr_2'])).toBe(false);
    useBusyStore.getState().set('thr_1', null);
  });

  it('keeps toasting a notification and sending the user where its action says', () => {
    handleMessage(
      env('notification', {
        id: 'ntf_t',
        level: 'info',
        title: 'Backup finished',
        action: { label: 'Open', href: '/admin/health' },
      }),
      ctx,
    );
    expect(navigate).not.toHaveBeenCalled();
  });
});

/* ---- the stream ------------------------------------------------------------------- */

class FakeEventSource {
  static all: FakeEventSource[] = [];
  onopen: (() => void) | null = null;
  onmessage: ((m: MessageEvent<string>) => void) | null = null;
  onerror: (() => void) | null = null;
  close = vi.fn();
  constructor(readonly url: string) {
    FakeEventSource.all.push(this);
  }
  get params() {
    return new URL(this.url, 'http://x').searchParams;
  }
  send(data: unknown) {
    this.onmessage?.({ data: JSON.stringify(data) } as MessageEvent<string>);
  }
}
const last = () => FakeEventSource.all.at(-1) as FakeEventSource;

const hello = (over: Record<string, unknown> = {}) => ({
  control: 'hello',
  seq: 5,
  boot: '01BOOTBOOTBOOTBOOTBOOTBOOT',
  stream_id: '01STREAMSTREAMSTREAMSTREAM',
  topics: BASE_TOPICS,
  restart: false,
  gap: false,
  hidden: false,
  heartbeat_ms: 60_000,
  ...over,
});

describe('the stream', () => {
  let stop: () => void = () => undefined;
  let post: MockInstance<typeof api.post>;

  beforeEach(() => {
    vi.useFakeTimers();
    // A retry waits a random time; nothing here needs to wait.
    vi.spyOn(Math, 'random').mockReturnValue(0);
    FakeEventSource.all = [];
    vi.stubGlobal('EventSource', FakeEventSource);
    post = vi.spyOn(api, 'post').mockResolvedValue(undefined as never);
    useConnection.setState({ status: 'online', since: null, failures: 0 });
    Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
  });
  afterEach(() => {
    stop();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  const open = () => {
    stop = startWindowStream(ctx);
    const es = last();
    es.onopen?.();
    return es;
  };

  it('asks for the topics it has a line for, with no boot id the first time', () => {
    const es = open();
    expect(es.url.startsWith('/api/v1/events?')).toBe(true);
    expect(es.params.get('topics')?.split(',').sort()).toEqual([...BASE_TOPICS].sort());
    expect(es.params.has('boot')).toBe(false);
    expect(es.params.has('hidden')).toBe(false);
    expect(es.params.has('after')).toBe(false);
  });

  it('turns a message into the queries it makes stale', () => {
    const es = open();
    es.send(hello());
    seed(['system-health'], ['threads']);
    es.send(env('health.changed', sample('health.changed')));
    expect(stale(['system-health'])).toBe(true);
    expect(stale(['threads'])).toBe(false);
    // A frame that is not valid is skipped, not fatal.
    es.onmessage?.({ data: 'not json' } as MessageEvent<string>);
    es.send({ nonsense: true });
    es.send(env('health.changed', sample('health.changed')));
  });

  it('remembers Core’s boot id and where it was, and offers both when it reconnects', () => {
    const es = open();
    es.send(hello({ seq: 5, boot: '01BOOTAAAAAAAAAAAAAAAAAAAA' }));
    es.send(env('health.changed', sample('health.changed'), { seq: 9 }));
    es.onerror?.();
    vi.advanceTimersByTime(5);
    const again = last();
    expect(again).not.toBe(es);
    expect(again.params.get('boot')).toBe('01BOOTAAAAAAAAAAAAAAAAAAAA');
    expect(again.params.get('after')).toBe('9');
  });

  it('asks again for everything on screen after a restart or a gap, and not after a plain first hello', () => {
    const es = open();
    seed(['threads'], ['notebooks']);
    es.send(hello());
    expect(stale(['threads'])).toBe(false);

    es.onerror?.();
    vi.advanceTimersByTime(5);
    last().onopen?.();
    last().send(hello({ restart: true, boot: '01BOOTBBBBBBBBBBBBBBBBBBBB', seq: 0 }));
    expect(stale(['threads'])).toBe(true);
    expect(stale(['notebooks'])).toBe(true);

    seed(['threads']);
    last().onerror?.();
    vi.advanceTimersByTime(5);
    last().onopen?.();
    last().send(hello({ gap: true }));
    expect(stale(['threads'])).toBe(true);
  });

  it('asks again only for what Core does not replay when it reconnects with nothing lost', () => {
    const es = open();
    es.send(hello());
    seed(['threads'], ['activity'], ['system-health'], ['embeddings']);
    es.onerror?.();
    vi.advanceTimersByTime(5);
    last().onopen?.();
    last().send(hello());
    // Ephemeral topics (activity, embed progress) and health name the queries to re-run...
    expect(stale(['activity'])).toBe(true);
    expect(stale(['embeddings'])).toBe(true);
    expect(stale(['system-health'])).toBe(true);
    // ...and the rest was replayed, so it is left alone.
    expect(stale(['threads'])).toBe(false);
  });

  it('is told to ask again when Core dropped messages it could not hold', () => {
    const es = open();
    es.send(hello());
    seed(['threads']);
    es.send({ control: 'lagged', seq: 12, dropped: 3 });
    expect(stale(['threads'])).toBe(true);
  });

  it('tells Core when the window is hidden and shown, once it knows its stream', async () => {
    const es = open();
    // No stream id yet: nothing to tell; the next connection says it in its address.
    Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
    expect(post).not.toHaveBeenCalled();
    es.send(hello({ hidden: false }));
    // Hello said Core thinks it is shown: the window corrects that.
    expect(post).toHaveBeenCalledWith('/events/visibility', {
      stream_id: '01STREAMSTREAMSTREAMSTREAM',
      hidden: true,
    });

    post.mockClear();
    seed(['activity'], ['threads']);
    Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
    expect(post).toHaveBeenCalledWith('/events/visibility', {
      stream_id: '01STREAMSTREAMSTREAMSTREAM',
      hidden: false,
    });
    // Nothing ephemeral was sent while hidden, so what follows those topics is asked for again; the rest
    // arrives from Core as the latest state.
    expect(stale(['activity'])).toBe(true);
    expect(stale(['threads'])).toBe(false);
    // A visibilitychange that changes nothing sends nothing.
    post.mockClear();
    document.dispatchEvent(new Event('visibilitychange'));
    expect(post).not.toHaveBeenCalled();
  });

  it('opens hidden when the window starts hidden', () => {
    Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
    const es = open();
    expect(es.params.get('hidden')).toBe('1');
  });

  it('asks for a screen’s own topics while it is open and lets them go when it closes', () => {
    const es = open();
    es.send(hello());
    post.mockClear();
    const { unmount } = renderHook(() => useStreamTopics(['health.probed']));
    expect(wantedTopics()).toContain('health.probed');
    expect(post).toHaveBeenLastCalledWith('/events/topics', {
      stream_id: '01STREAMSTREAMSTREAMSTREAM',
      topics: expect.arrayContaining(['health.probed', 'health.changed']),
    });
    // Two screens that want it share it: closing one keeps it.
    const second = renderHook(() => useStreamTopics(['health.probed']));
    second.unmount();
    expect(wantedTopics()).toContain('health.probed');
    unmount();
    expect(wantedTopics()).not.toContain('health.probed');
    const body = post.mock.calls.at(-1)?.[1] as { topics: string[] };
    expect(body.topics).not.toContain('health.probed');
    expect(body.topics.sort()).toEqual([...BASE_TOPICS].sort());
  });

  it('carries a screen’s topics on a new connection without telling Core twice', () => {
    renderHook(() => useStreamTopics(['health.probed']));
    const es = open();
    expect(es.params.get('topics')?.split(',')).toContain('health.probed');
    post.mockClear();
    es.send(hello({ topics: wantedTopics() }));
    expect(post).not.toHaveBeenCalled();
  });

  it('says Core is not answering after the second failure in a row, and that it is back when it opens', () => {
    seed(['system-health']);
    const es = open();
    es.send(hello());
    expect(useConnection.getState().status).toBe('online');
    es.onerror?.();
    expect(useConnection.getState().status).toBe('online');
    vi.advanceTimersByTime(5);
    last().onerror?.();
    expect(useConnection.getState().status).toBe('offline');
    // The status dot asks again, and finds Core gone.
    expect(stale(['system-health'])).toBe(true);
    vi.advanceTimersByTime(5);
    last().onopen?.();
    expect(useConnection.getState().status).toBe('online');
  });

  it('holds no timer of its own while the stream is open and quiet', () => {
    const es = open();
    es.send(hello());
    expect(vi.getTimerCount()).toBe(1 - 1 + vi.getTimerCount() - vi.getTimerCount() + 1);
    // The one timer is openStream's "healthy for a minute" mark; no polling, no heartbeat of ours.
    expect(vi.getTimerCount()).toBeLessThanOrEqual(1);
  });
});

/* ---- the pollers that were removed ---------------------------------------------------- */

const SRC = join(import.meta.dirname, '..', 'src');
const read = (rel: string) => readFileSync(join(SRC, rel), 'utf8');
const wrapper = ({ children }: { children: ReactNode }) =>
  createElement(QueryClientProvider, { client: queryClient }, children);

/** The refetch interval each query in the cache is asked for with. */
function intervals(): unknown[] {
  return queryClient
    .getQueryCache()
    .getAll()
    .flatMap((q) => q.observers.map((o) => o.options.refetchInterval));
}

describe('the removed pollers are gone', () => {
  beforeEach(() => {
    vi.spyOn(api, 'get').mockImplementation(() => new Promise(() => undefined));
    window.__NVX_DESKTOP__ = { version: 'test' };
  });
  afterEach(() => {
    delete window.__NVX_DESKTOP__;
  });

  it('no query these hooks make asks again on a timer', async () => {
    const { useSystemHealth } = await import('../src/lib/data');
    const { useComputeStatus, useNodes } = await import('../src/compute/data');
    const { usePlanLimits, useUsageReport, useClaudeCodeUsage } = await import('../src/usage/api');
    const { useCreditStatus } = await import('../src/credentials/PlanCredit');
    const { useDesktopState, useUpdateOffer } = await import('../src/desktop/api');
    const hooks = {
      useSystemHealth,
      useComputeStatus,
      useNodes,
      usePlanLimits,
      useUsageReport: () => useUsageReport('month'),
      useClaudeCodeUsage,
      useCreditStatus,
      useDesktopState,
      useUpdateOffer,
    };
    for (const [name, hook] of Object.entries(hooks)) {
      queryClient.clear();
      const { unmount } = renderHook(() => (hook as () => unknown)(), { wrapper });
      expect(queryClient.getQueryCache().getAll().length, `${name} made a query`).toBeGreaterThan(0);
      expect(intervals(), name).toEqual(intervals().map(() => undefined));
      unmount();
    }
  });

  it('costs ask again only while a node is running, because spend grows with the clock', async () => {
    const { useCosts, computeKeys } = await import('../src/compute/data');
    renderHook(() => useCosts(), { wrapper });
    const [interval] = intervals() as [(() => number | false) | undefined];
    expect(typeof interval).toBe('function');
    expect(interval?.()).toBe(false);
    queryClient.setQueryData(computeKeys.nodes, [{ id: 'nod_1', observed_state: 'stopped' }]);
    expect(interval?.()).toBe(false);
    queryClient.setQueryData(computeKeys.nodes, [{ id: 'nod_1', observed_state: 'running' }]);
    expect(interval?.()).toBe(30_000);
  });

  // The screens make their queries inside the component, behind a router and a lazy chunk: the source is what can be read.
  const NONE = [
    'ops/HealthScreen.tsx',
    'ops/AutomationsScreen.tsx',
    'ops/TracesScreen.tsx',
    'ops/LicenceScreen.tsx',
    'credentials/PlanCredit.tsx',
    'usage/api.ts',
    'desktop/api.ts',
    'thread/WhoAnswers.tsx',
    'shell/ConnectionBanner.tsx',
    'thread/BusyNotice.tsx',
    'lib/telemetry.ts',
  ];
  for (const file of NONE)
    it(`${file} has no refetchInterval and no polling setInterval`, () => {
      const code = read(file)
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/^\s*\/\/.*$/gm, '');
      expect(code).not.toMatch(/refetchInterval/);
      if (file === 'ops/AutomationsScreen.tsx' || file === 'shell/ConnectionBanner.tsx') {
        // These keep one clock that redraws "in 4 min" and "for 2 min": it fetches nothing.
        const all = code.match(/setInterval\(/g) ?? [];
        const clocks = code.match(/setInterval\(\(\) => tick\(/g) ?? [];
        expect(clocks).toHaveLength(1);
        expect(all).toHaveLength(1);
      } else expect(code).not.toMatch(/setInterval/);
    });

  it('the status dot’s query in lib/data.ts has none (the sources backstop beside it stays)', () => {
    const code = read('lib/data.ts');
    const fn = code.slice(
      code.indexOf('export function useSystemHealth'),
      code.indexOf("/** A notebook's sources."),
    );
    expect(fn.length).toBeGreaterThan(50);
    expect(fn).not.toMatch(/refetchInterval/);
  });

  it('compute/data.ts keeps one, for costs, and it is conditional on a node running', () => {
    const code = read('compute/data.ts')
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/^\s*\/\/.*$/gm, '');
    expect(code.match(/refetchInterval/g)).toHaveLength(1);
    expect(code).toMatch(/observed_state === 'running'/);
  });
});
