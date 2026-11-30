/**
 * The bus's invariants from IB1 §11 that part a owns. Each one is written to be able to fail:
 * 1 declared only, 2 valid only, 5 no privacy widening, 7 the sender never waits, 8 bounded,
 * 9 quiet at rest, 10 per-key order.
 */
import type { BusEnvelope, BusScope, Reach, Topic, TopicMap, TopicName } from '@nvx/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { MemoryEventBus, PgEventBus, type PrivacyResolver, type PublishOptions } from '../../src/events/bus';

/** A topic for the tests that need a merge rule the real topics do not use. */
const Payload = z.object({ k: z.string().optional(), n: z.number() });
type P = z.infer<typeof Payload>;
function topic(name: string, over: Partial<Topic<P>> = {}): Topic<P> {
  return {
    name,
    kind: 'event',
    v: 1,
    schema: Payload,
    versions: [{ v: 1, schema: Payload, fixtures: [{ n: 1 }] }],
    durability: 'durable',
    merge: 'none',
    content: [],
    publishers: ['core'],
    subscribers: 'open',
    retention_days: 1,
    trust: 'own',
    key: (p) => p.k,
    ...over,
  };
}
const registry = (): TopicMap => ({
  'test.none': topic('test.none'),
  'test.latest': topic('test.latest', { merge: 'latest' }),
  'test.count': topic('test.count', { merge: 'count' }),
  'test.ephemeral': topic('test.ephemeral', { merge: 'latest', durability: 'ephemeral' }),
});
const send = (bus: MemoryEventBus, name: string, payload: P, opts?: PublishOptions) =>
  bus.publishMessage(name as TopicName, payload as never, opts);

afterEach(() => {
  vi.useRealTimers();
});

describe('1 declared only', () => {
  it('refuses to publish, subscribe to or listen on a topic that is not declared', async () => {
    const bus = new MemoryEventBus();
    await expect(bus.publishMessage('made.up' as TopicName, {} as never)).rejects.toMatchObject({
      code: 'bus.topic_undeclared',
    });
    await expect(bus.publish({ type: 'made.up' } as never)).rejects.toMatchObject({
      code: 'bus.topic_undeclared',
    });
    expect(() => bus.listen({ name: 't', topics: ['made.up'] }, () => undefined)).toThrow(/no bus topic/);
    expect(() => bus.listen({ name: 't', topics: ['made.*'] }, () => undefined)).toThrow(/no bus topic/);
    // Nothing was numbered or kept.
    expect(bus.head()).toBe(0);
    expect(bus.floor()).toBe(0);
  });

  it('refuses a topic the subscriber may not read when it asks for it by name', () => {
    const bus = new MemoryEventBus();
    // notification is for the person's own window: an extension may not name it...
    expect(() =>
      bus.listen({ name: 'ext', access: 'extension', topics: ['notification'] }, () => undefined),
    ).toThrow(/may not read notification/);
    // ...and a pattern just leaves it out.
    const l = bus.listen({ name: 'ext', access: 'extension', topics: ['*'] }, () => undefined);
    expect(l.topics()).toContain('run.updated');
    expect(l.topics()).not.toContain('notification');
    expect(l.topics()).not.toContain('approval.requested');
  });
});

describe('2 valid only', () => {
  it('delivers nothing for a payload that does not match its schema', async () => {
    const bus = new MemoryEventBus();
    const seen: BusEnvelope[] = [];
    bus.listen({ name: 'all' }, (m) => void seen.push(m));
    await expect(
      bus.publish({ type: 'run.updated', run_id: 'run_1', status: 'sleeping' } as never),
    ).rejects.toMatchObject({ code: 'bus.payload_invalid' });
    await expect(bus.publishMessage('run.state.changed', { run: 'run_1' } as never)).rejects.toMatchObject({
      code: 'bus.payload_invalid',
    });
    await bus.idle();
    expect(seen).toEqual([]);
    expect(bus.head()).toBe(0);
  });

  it('wraps a good payload in a full envelope', async () => {
    const bus = new MemoryEventBus();
    const seen: BusEnvelope[] = [];
    bus.listen({ name: 'all' }, (m) => void seen.push(m));
    await bus.publishMessage(
      'run.state.changed',
      { run: 'run_9', seq: 4 },
      { correlation: 'run_9', cause: undefined },
    );
    await bus.idle();
    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatchObject({
      kind: 'event',
      topic: 'run.state.changed',
      v: 1,
      seq: 1,
      key: 'run_9',
      correlation: 'run_9',
      principal: 'service:core',
      privacy: 'standard',
      trust: 'own',
      payload: { run: 'run_9', seq: 4 },
    });
    expect(seen[0]?.id).toMatch(/^[0-9A-HJKMNP-TV-Z]{26}$/);
    expect(Date.parse(seen[0]?.at ?? '')).not.toBeNaN();
  });

  it('refuses a payload over 8 KB and says so in the log', async () => {
    const bus = new MemoryEventBus();
    const seen: BusEnvelope[] = [];
    bus.listen({ name: 'all' }, (m) => void seen.push(m));
    await expect(
      bus.publish({ type: 'notification', id: 'ntf_1', level: 'info', title: 'x'.repeat(9_000) }),
    ).rejects.toMatchObject({ code: 'bus.too_large', errorClass: 'bug' });
    await bus.publish({ type: 'notification', id: 'ntf_2', level: 'info', title: 'x'.repeat(8_000) });
    await bus.idle();
    expect(seen.map((m) => (m.payload as { id: string }).id)).toEqual(['ntf_2']);
  });

  it('reads today’s flat shape from another process through the upcaster, and numbers it here', async () => {
    const listeners: ((raw: string) => void)[] = [];
    const sql = {
      listen: async (_channel: string, fn: (raw: string) => void) => void listeners.push(fn),
      notify: async (_channel: string, raw: string) => {
        for (const fn of listeners) fn(raw);
      },
    };
    const bus = await PgEventBus.start(sql as never);
    const seen: BusEnvelope[] = [];
    bus.listen({ name: 'all' }, (m) => void seen.push(m));

    // What Knowledge publishes today: no seq, no at.
    listeners[0]?.(
      JSON.stringify({
        type: 'source.progress',
        source_id: 'src_1',
        status: 'ready',
        stage: 'done',
        message: 'Ready',
      }),
    );
    // Something that is not a declared kind, and something that is not JSON, are dropped with a warning.
    listeners[0]?.(JSON.stringify({ type: 'made.up' }));
    listeners[0]?.('not json');
    await bus.idle();

    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatchObject({
      topic: 'source.progress',
      v: 1,
      seq: 1,
      principal: 'service:knowledge',
      key: 'src_1',
      payload: { source_id: 'src_1', status: 'ready', stage: 'done', message: 'Ready' },
    });
  });
});

describe('5 no privacy widening', () => {
  /** Notebooks by name: private ones begin with "priv". */
  const resolver = (asked: string[] = []): PrivacyResolver => ({
    notebookOf: (scope) => scope.notebook ?? (scope.thread === 'thr_in_private' ? 'priv_1' : 'open_1'),
    isPrivate: (id) => {
      asked.push(id);
      return id.startsWith('priv');
    },
  });
  const folder = (notebook: string) =>
    ({
      type: 'project_folder.changed',
      notebook_id: notebook,
      state: 'ready',
      path: '/home/me/secret',
    }) as const;

  it('never gives a private notebook’s message to a may-leave subscriber, and strips words from the rest, unless granted', async () => {
    const outcomes: string[] = [];
    for (const privateNotebook of [true, false])
      for (const reach of ['this_machine', 'may_leave'] as Reach[])
        for (const granted of [true, false]) {
          const bus = new MemoryEventBus({ privacy: resolver() });
          const seen: BusEnvelope[] = [];
          bus.listen({ name: 's', reach, contentGrant: () => granted }, (m) => void seen.push(m));
          await bus.publish(folder(privateNotebook ? 'priv_1' : 'open_1'));
          await bus.idle();

          const label = `private=${privateNotebook} reach=${reach} granted=${granted}`;
          if (reach === 'may_leave' && privateNotebook) {
            // Whatever the grant says, a private scope never reaches something that can send it away.
            expect(seen, label).toHaveLength(0);
            expect(bus.stats()[0]?.withheld, label).toBe(1);
          } else {
            expect(seen, label).toHaveLength(1);
            expect(seen[0]?.privacy, label).toBe(privateNotebook ? 'private' : 'standard');
            const hasWords = 'path' in ((seen[0]?.payload ?? {}) as object);
            // Words reach a may-leave subscriber only with a grant; this machine keeps them.
            expect(hasWords, label).toBe(reach === 'this_machine' || granted);
            if (reach === 'may_leave' && !granted) expect(bus.stats()[0]?.stripped, label).toBe(1);
          }
          outcomes.push(label);
        }
    expect(outcomes).toHaveLength(8);
  });

  it('works out a thread’s privacy from its notebook, and fails closed when it cannot', async () => {
    const bus = new MemoryEventBus({ privacy: resolver() });
    const away: BusEnvelope[] = [];
    bus.listen({ name: 'away', reach: 'may_leave' }, (m) => void away.push(m));
    await bus.publish({
      type: 'run.updated',
      run_id: 'run_1',
      status: 'running',
      thread_id: 'thr_in_private',
    });
    await bus.publish({
      type: 'run.updated',
      run_id: 'run_2',
      status: 'running',
      thread_id: 'thr_elsewhere',
    });
    await bus.idle();
    expect(away.map((m) => m.key)).toEqual(['run_2']);

    // A resolver that cannot answer: the message is private, so it does not leave.
    const broken = new MemoryEventBus({
      privacy: {
        notebookOf: () => 'nbk_1',
        isPrivate: () => {
          throw new Error('database is down');
        },
      },
    });
    const out: BusEnvelope[] = [];
    const here: BusEnvelope[] = [];
    broken.listen({ name: 'away', reach: 'may_leave' }, (m) => void out.push(m));
    broken.listen({ name: 'here' }, (m) => void here.push(m));
    await broken.publish({ type: 'notebook.deleted', notebook_id: 'nbk_1' });
    await broken.idle();
    expect(out).toEqual([]);
    expect(here[0]?.privacy).toBe('private');
  });

  it('cannot be lowered by the publisher, in-process or from another process', async () => {
    const bus = new MemoryEventBus({ privacy: resolver() });
    const away: BusEnvelope[] = [];
    bus.listen({ name: 'away', reach: 'may_leave' }, (m) => void away.push(m));
    // A publisher that claims standard (the option does not exist; a cast tries it anyway).
    await bus.publish(folder('priv_1'), { privacy: 'standard' } as never);
    // The topic's own scope also beats a scope the publisher adds to dodge it.
    await bus.publish(folder('priv_1'), { scope: { notebook: 'open_1' } });
    await bus.idle();
    expect(away).toEqual([]);

    // Over NOTIFY a sender writes whatever it likes; the receiver stamps it again.
    const listeners: ((raw: string) => void)[] = [];
    const sql = {
      listen: async (_c: string, fn: (raw: string) => void) => void listeners.push(fn),
      notify: async () => undefined,
    };
    const pg = await PgEventBus.start(sql as never, { privacy: resolver() });
    const got: BusEnvelope[] = [];
    pg.listen({ name: 'away', reach: 'may_leave' }, (m) => void got.push(m));
    const hereToo: BusEnvelope[] = [];
    pg.listen({ name: 'here' }, (m) => void hereToo.push(m));
    listeners[0]?.(
      JSON.stringify({
        id: '01JC0000000000000000000000',
        kind: 'event',
        topic: 'project_folder.changed',
        v: 1,
        trace_id: null,
        cause: null,
        correlation: null,
        principal: 'service:knowledge',
        scope: {},
        privacy: 'standard',
        trust: 'own',
        key: 'priv_1',
        payload: { notebook_id: 'priv_1', state: 'ready', path: '/x' },
      }),
    );
    await pg.idle();
    expect(got).toEqual([]);
    expect(hereToo[0]?.privacy).toBe('private');
  });

  it('asks about a notebook once, and again after notebook.changed or notebook.deleted', async () => {
    const asked: string[] = [];
    const flags = new Map([['nbk_a', false]]);
    const bus = new MemoryEventBus({
      privacy: {
        isPrivate: (id) => {
          asked.push(id);
          return flags.get(id) ?? false;
        },
      },
    });
    const away: BusEnvelope[] = [];
    bus.listen({ name: 'away', reach: 'may_leave' }, (m) => void away.push(m));
    const note = (n: number) => bus.publish({ ...folder('nbk_a'), path: `/p${n}` });

    await note(1);
    await note(2);
    expect(asked).toEqual(['nbk_a']);

    // The notebook became private: the change event goes by and the next message is stamped again.
    flags.set('nbk_a', true);
    await bus.publish({ type: 'notebook.changed', notebook_id: 'nbk_a', what: 'privacy' });
    await note(3);
    await bus.idle();
    expect(asked).toEqual(['nbk_a', 'nbk_a']);
    expect(away.filter((m) => m.topic === 'project_folder.changed')).toHaveLength(2);
    // notebook.changed itself is about the notebook, so it is private too and was withheld.
    expect(away.some((m) => m.topic === 'notebook.changed')).toBe(false);

    flags.set('nbk_a', false);
    await bus.publish({ type: 'notebook.deleted', notebook_id: 'nbk_a' });
    await note(4);
    await bus.idle();
    expect(asked).toHaveLength(3);
  });

  it('keeps messages in order while one waits for a privacy answer', async () => {
    let release: () => void = () => undefined;
    const answer = new Promise<boolean>((resolve) => {
      release = () => resolve(false);
    });
    const bus = new MemoryEventBus({ privacy: { isPrivate: () => answer } });
    const seen: number[] = [];
    bus.listen({ name: 's' }, (m) => void seen.push(m.seq));
    const slowOne = bus.publish(folder('nbk_x'));
    // No scope, so it could go at once; it does not overtake the one before it.
    const quickOne = bus.publish({ type: 'activity.changed', running: 1 });
    for (let i = 0; i < 5; i++) await Promise.resolve();
    expect(seen).toEqual([]);
    release();
    await Promise.all([slowOne, quickOne]);
    await bus.idle();
    expect(seen).toEqual([1, 2]);
  });
});

describe('7 the sender never waits', () => {
  it('publishes at the same speed with a subscriber that never answers', async () => {
    const run = async (withSleeper: boolean) => {
      const bus = new MemoryEventBus();
      const quick: number[] = [];
      bus.listen({ name: 'quick' }, (m) => void quick.push((m.payload as { running: number }).running));
      if (withSleeper) bus.listen({ name: 'sleeper' }, () => new Promise<void>(() => undefined));
      const took: number[] = [];
      for (let i = 0; i < 5_000; i++) {
        const t = performance.now();
        await bus.publish({ type: 'trash.purged', kind: 'note', count: i + 1 });
        took.push(performance.now() - t);
      }
      await bus.idle({ except: ['sleeper'] });
      return { took: took.sort((a, b) => a - b), bus, quick };
    };
    const base = await run(false);
    const slow = await run(true);

    // Every message still reached the quick subscriber, which is not held up by the sleeper.
    expect(slow.bus.stats().find((s) => s.name === 'quick')?.delivered).toBe(5_000);
    // The sleeper holds its own queue, bounded, and counts what it let go of.
    const sleeper = slow.bus.stats().find((s) => s.name === 'sleeper');
    expect(sleeper?.queued).toBeLessThanOrEqual(1_000);
    expect(sleeper?.dropped).toBeGreaterThan(3_000);

    const p99 = (xs: number[]) => xs[Math.floor(xs.length * 0.99)] ?? 0;
    // Under a millisecond in the design; allow a loaded machine, and compare with having no sleeper at all.
    expect(p99(slow.took)).toBeLessThan(5);
    expect(p99(slow.took)).toBeLessThan(p99(base.took) * 5 + 1);
  });

  it('still returns when a subscriber throws', async () => {
    const bus = new MemoryEventBus();
    const after: number[] = [];
    bus.listen({ name: 'broken' }, () => {
      throw new Error('nope');
    });
    bus.listen({ name: 'fine' }, (m) => void after.push(m.seq));
    await bus.publish({ type: 'activity.changed', running: 1 });
    await bus.publish({ type: 'activity.changed', running: 2 });
    await bus.idle();
    expect(after).toEqual([1, 2]);
    expect(bus.stats().find((s) => s.name === 'broken')?.failed).toBe(2);
  });
});

describe('8 bounded', () => {
  it('holds a 10,000-message burst in the room each subscriber declared and counts the rest', async () => {
    const bus = new MemoryEventBus({ registry: registry(), ringSize: 100 });
    const gate: { open: () => void } = { open: () => undefined };
    const waiting = new Promise<void>((resolve) => {
      gate.open = resolve;
    });
    const lagged: number[] = [];
    // Three subscribers that are all busy until the burst is over.
    const handler = async () => waiting;
    const topics = ['test.latest', 'test.count', 'test.none'];
    bus.listen({ name: 'latest', topics: ['test.latest'], maxQueue: 50 }, handler);
    bus.listen({ name: 'count', topics: ['test.count'], maxQueue: 50 }, handler);
    bus.listen(
      { name: 'none', topics: ['test.none'], maxQueue: 500, onLagged: (n) => void lagged.push(n) },
      handler,
    );
    // One message each to start the handlers waiting, so everything after has to queue.
    for (const t of topics) await send(bus, t, { k: 'start', n: 0 });
    await Promise.resolve();

    const started = performance.now();
    for (let i = 1; i <= 10_000; i++) {
      // 40 keys on the merging topics; every message on the one that does not merge.
      const k = `key${i % 40}`;
      await send(bus, 'test.latest', { k, n: i });
      await send(bus, 'test.count', { k, n: i });
      await send(bus, 'test.none', { k, n: i });
    }
    expect(performance.now() - started).toBeLessThan(10_000);

    const by = (name: string) => bus.stats().find((s) => s.name === name);
    // Merging keeps one message per key: 40, plus the held first.
    expect(by('latest')?.queued).toBe(40);
    expect(by('latest')?.merged).toBe(10_000 - 40);
    expect(by('latest')?.dropped).toBe(0);
    expect(by('count')?.queued).toBe(40);
    expect(by('count')?.merged).toBe(10_000 - 40);
    // Without a merge rule the queue is full at its cap, and every loss is counted: nothing vanishes.
    expect(by('none')?.queued).toBe(500);
    expect(by('none')?.dropped).toBe(10_000 - 500);
    expect((by('none')?.queued ?? 0) + (by('none')?.dropped ?? 0)).toBe(10_000);
    // The ring held 100, not 30,000.
    expect(bus.head()).toBe(30_003);
    expect(bus.floor()).toBe(30_003 - 100);

    gate.open();
    await bus.idle();
    // Told once, with the total, before the next delivery.
    expect(lagged).toEqual([10_000 - 500]);
  });

  it('keeps the latest of a burst and the count of how many became one', async () => {
    const bus = new MemoryEventBus({ registry: registry() });
    const seen: BusEnvelope[] = [];
    let unblock: () => void = () => undefined;
    const first = new Promise<void>((resolve) => {
      unblock = resolve;
    });
    let held = false;
    bus.listen({ name: 's', topics: ['test.count', 'test.latest'] }, async (m) => {
      seen.push(m);
      if (!held) {
        held = true;
        await first;
      }
    });
    await send(bus, 'test.count', { k: 'a', n: 0 });
    await Promise.resolve();
    for (let n = 1; n <= 5; n++) await send(bus, 'test.count', { k: 'a', n });
    for (let n = 1; n <= 5; n++) await send(bus, 'test.latest', { k: 'a', n });
    unblock();
    await bus.idle();
    const counted = seen.filter((m) => m.topic === 'test.count').map((m) => [(m.payload as P).n, m.merged]);
    const latest = seen.filter((m) => m.topic === 'test.latest').map((m) => [(m.payload as P).n, m.merged]);
    // 'count' says how many became this one; 'latest' just keeps the last.
    expect(counted).toEqual([
      [0, undefined],
      [5, 5],
    ]);
    expect(latest).toEqual([[5, undefined]]);
  });

  it('resumes from the ring, says what it let go of, and never keeps what is ephemeral', async () => {
    const bus = new MemoryEventBus({ ringSize: 3 });
    for (let i = 1; i <= 5; i++) {
      await bus.publish({ type: 'health.changed', service: `s${i}`, status: 'ok' });
      // A progress tick between each: numbered, delivered live, never kept for a window that was away.
      await bus.publish({ type: 'activity.changed', running: i });
    }
    expect(bus.head()).toBe(10);
    // Durable seqs 1, 3, 5, 7, 9; the ring holds the last three, so 1 and 3 are gone.
    expect(bus.floor()).toBe(3);
    const seen: number[] = [];
    bus.listen({ name: 's', afterSeq: 3, merge: 'off' }, (m) => void seen.push(m.seq));
    await bus.idle();
    expect(seen).toEqual([5, 7, 9]);
  });
});

describe('9 quiet at rest', () => {
  it('holds no timers before, during or after a publish with fake timers', async () => {
    vi.useFakeTimers();
    const bus = new MemoryEventBus();
    const seen: number[] = [];
    bus.listen({ name: 's' }, (m) => void seen.push(m.seq));
    expect(vi.getTimerCount()).toBe(0);
    await bus.publish({ type: 'activity.changed', running: 1 });
    await bus.publish({ type: 'activity.changed', running: 2 });
    // Delivery is a microtask, not a timer.
    expect(vi.getTimerCount()).toBe(0);
    await Promise.resolve();
    expect(seen).toEqual([1, 2]);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('starts one timer for a window on an arrival and none once it has fired', async () => {
    vi.useFakeTimers();
    const bus = new MemoryEventBus();
    const seen: number[] = [];
    bus.listen({ name: 'window', windowMs: 16 }, (m) => void seen.push(m.seq));
    expect(vi.getTimerCount()).toBe(0);
    await bus.publish({ type: 'activity.changed', running: 1 });
    await bus.publish({ type: 'activity.changed', running: 2 });
    await bus.publish({ type: 'activity.changed', running: 3 });
    expect(vi.getTimerCount()).toBe(1);
    expect(seen).toEqual([]);
    await vi.advanceTimersByTimeAsync(16);
    // Merged into one message by the topic's rule (latest by key), and the timer is gone.
    expect(seen).toEqual([3]);
    expect(vi.getTimerCount()).toBe(0);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('holds no timers when a subscriber is removed with messages waiting', async () => {
    vi.useFakeTimers();
    const bus = new MemoryEventBus();
    const l = bus.listen({ name: 'window', windowMs: 16 }, () => undefined);
    await bus.publish({ type: 'activity.changed', running: 1 });
    expect(vi.getTimerCount()).toBe(1);
    l.unsubscribe();
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe('10 per-key order', () => {
  it('reaches every subscriber in seq order for the same key, whatever its queue is doing', async () => {
    const bus = new MemoryEventBus({ registry: registry() });
    const jitter = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
    const got: Record<string, BusEnvelope[]> = { quick: [], slow: [], window: [], hidden: [] };
    bus.listen({ name: 'quick', topics: ['test.none'], merge: 'off' }, (m) => void got.quick?.push(m));
    bus.listen({ name: 'slow', topics: ['test.none'], merge: 'off' }, async (m) => {
      got.slow?.push(m);
      if (m.seq % 7 === 0) await jitter(1);
    });
    bus.listen({ name: 'window', topics: ['test.none'], windowMs: 4 }, (m) => void got.window?.push(m));
    bus.listen(
      { name: 'hidden', topics: ['test.none'], hidden: true, hiddenWindowMs: 6 },
      (m) => void got.hidden?.push(m),
    );

    for (let n = 1; n <= 300; n++) {
      await send(bus, 'test.none', { k: `k${n % 5}`, n });
      if (n % 50 === 0) await jitter(8);
    }
    await bus.idle();

    for (const [name, list] of Object.entries(got)) {
      const lastByKey = new Map<string, number>();
      for (const m of list) {
        const k = m.key as string;
        expect(m.seq, `${name} ${k}`).toBeGreaterThan(lastByKey.get(k) ?? 0);
        lastByKey.set(k, m.seq);
      }
      // Delivery is in seq order overall too (a merged message moves to the end of its queue).
      const seqs = list.map((m) => m.seq);
      expect(seqs, name).toEqual([...seqs].sort((a, b) => a - b));
    }
    // Nothing is lost by the ones that do not merge; the merging ones kept the last of each key.
    expect(got.quick).toHaveLength(300);
    expect(got.slow).toHaveLength(300);
    expect(new Set(got.window?.map((m) => m.key)).size).toBe(5);
    const lastN = (list: BusEnvelope[] | undefined, key: string) =>
      list?.filter((m) => m.key === key).at(-1)?.payload as P | undefined;
    for (const key of ['k0', 'k1', 'k2', 'k3', 'k4']) {
      expect(lastN(got.window, key)?.n).toBe(lastN(got.quick, key)?.n);
      expect(lastN(got.hidden, key)?.n).toBe(lastN(got.quick, key)?.n);
    }
  });
});

describe('hidden subscribers', () => {
  it('get nothing ephemeral, and the latest per key of the rest, until they are shown', async () => {
    const bus = new MemoryEventBus({ registry: registry() });
    const seen: BusEnvelope[] = [];
    const l = bus.listen(
      { name: 'w', windowMs: 2, hidden: true, hiddenWindowMs: 20 },
      (m) => void seen.push(m),
    );
    expect(l.stats().hidden).toBe(true);
    for (let n = 1; n <= 5; n++) {
      await send(bus, 'test.ephemeral', { k: 'tick', n });
      // 'none' topics keep every message when shown; hidden, a key keeps only its latest.
      await send(bus, 'test.none', { k: 'job', n });
    }
    await bus.idle();
    expect(seen.map((m) => [m.topic, (m.payload as P).n])).toEqual([['test.none', 5]]);
    expect(l.stats().skipped).toBe(5);

    // Shown again: the latest state at once, not a backlog.
    seen.length = 0;
    l.setHidden(true);
    await send(bus, 'test.none', { k: 'job', n: 6 });
    await send(bus, 'test.none', { k: 'job', n: 7 });
    l.setHidden(false);
    await bus.idle();
    expect(seen.map((m) => (m.payload as P).n)).toEqual([7]);
    await send(bus, 'test.ephemeral', { k: 'tick', n: 8 });
    await bus.idle();
    expect(seen.map((m) => (m.payload as P).n)).toEqual([7, 8]);
  });

  it('drops queued ephemeral messages when it goes hidden', async () => {
    const bus = new MemoryEventBus({ registry: registry() });
    const seen: BusEnvelope[] = [];
    const l = bus.listen({ name: 'w', windowMs: 30 }, (m) => void seen.push(m));
    await send(bus, 'test.ephemeral', { k: 'tick', n: 1 });
    await send(bus, 'test.latest', { k: 'job', n: 1 });
    l.setHidden(true);
    await bus.idle();
    expect(seen.map((m) => m.topic)).toEqual(['test.latest']);
  });
});

describe('what a listener reads', () => {
  it('changes in flight and drops what it no longer reads', async () => {
    const bus = new MemoryEventBus();
    const seen: string[] = [];
    const l = bus.listen(
      { name: 'w', topics: ['health.changed'], windowMs: 10 },
      (m) => void seen.push(m.topic),
    );
    await bus.publish({ type: 'health.changed', service: 'core', status: 'ok' });
    await bus.publish({ type: 'activity.changed', running: 1 });
    l.setTopics(['activity.changed']);
    await bus.idle();
    // The queued health message was for a topic it dropped; the activity one was not queued when it was not read.
    expect(seen).toEqual([]);
    await bus.publish({ type: 'activity.changed', running: 2 });
    await bus.idle();
    expect(seen).toEqual(['activity.changed']);
    expect(() => l.setTopics(['nope.nope'])).toThrow(/no bus topic/);
    expect(l.topics()).toEqual(['activity.changed']);
  });

  it('gives each bus its own boot id and numbers from 1', async () => {
    const a = new MemoryEventBus();
    const b = new MemoryEventBus();
    expect(a.bootId).not.toBe(b.bootId);
    expect(a.bootId).toMatch(/^[0-9A-HJKMNP-TV-Z]{26}$/);
    await a.publish({ type: 'activity.changed', running: 1 });
    expect(a.head()).toBe(1);
    expect(b.head()).toBe(0);
  });

  it('hands today’s subscribe the flat shape with seq and at, every event and in order', async () => {
    const bus = new MemoryEventBus();
    const seen: { type: string; seq: number; at: string }[] = [];
    bus.subscribe(Number.MAX_SAFE_INTEGER, (e) => void seen.push(e));
    // A burst for one key: merging would lose some, an internal subscriber must not.
    for (let i = 0; i < 20; i++) await bus.publish({ type: 'activity.changed', running: i });
    await bus.publishMessage('run.state.changed', { run: 'run_1', seq: 1 });
    await bus.idle();
    expect(seen).toHaveLength(20);
    expect(seen.map((e) => e.seq)).toEqual(Array.from({ length: 20 }, (_, i) => i + 1));
    expect(seen[0]).toMatchObject({ type: 'activity.changed', running: 0 });
    expect(Date.parse(seen[0]?.at ?? '')).not.toBeNaN();
  });
});

describe('across processes', () => {
  it('delivers a topic only Core publishes in-process, and sends the ones Knowledge shares through NOTIFY', async () => {
    const notified: string[] = [];
    const sql = {
      listen: async () => undefined,
      notify: async (_c: string, raw: string) => void notified.push(raw),
    };
    const bus = await PgEventBus.start(sql as never);
    const seen: string[] = [];
    bus.listen({ name: 's' }, (m) => void seen.push(m.topic));
    await bus.publish({ type: 'activity.changed', running: 1 });
    await bus.idle();
    expect(notified).toEqual([]);
    expect(seen).toEqual(['activity.changed']);

    await bus.publish({
      type: 'source.progress',
      source_id: 'src_1',
      status: 'embedding',
      stage: 'embed',
      message: 'Embedding',
    });
    expect(notified).toHaveLength(1);
    // Not delivered here until the NOTIFY comes back to this process's own LISTEN.
    expect(seen).toEqual(['activity.changed']);
    const wire = JSON.parse(notified[0] ?? '{}') as Record<string, unknown>;
    expect(wire).toMatchObject({ topic: 'source.progress', v: 1, key: 'src_1' });
    expect(wire).not.toHaveProperty('privacy');
    expect(wire).not.toHaveProperty('seq');
  });

  it('refuses to NOTIFY a payload that is too large for it', async () => {
    const sql = { listen: async () => undefined, notify: async () => undefined };
    const bus = await PgEventBus.start(sql as never);
    await expect(
      bus.publish({
        type: 'source.progress',
        source_id: 'src_1',
        status: 'x',
        stage: 'y',
        message: 'm'.repeat(7_950),
      }),
    ).rejects.toMatchObject({ code: 'bus.too_large' });
  });
});

describe('scope helpers', () => {
  it('lets a publisher add scope but not change what the topic says', async () => {
    const bus = new MemoryEventBus();
    const seen: BusScope[] = [];
    bus.listen({ name: 's' }, (m) => void seen.push(m.scope));
    await bus.publish(
      { type: 'run.updated', run_id: 'run_1', status: 'running', thread_id: 'thr_1' },
      { scope: { notebook: 'nbk_1', thread: 'thr_other' } },
    );
    await bus.idle();
    expect(seen[0]).toEqual({ notebook: 'nbk_1', thread: 'thr_1' });
  });
});

// Type-level: the typed publish refuses a payload that does not belong to its topic.
describe('typed publish', () => {
  it('knows each topic’s payload', async () => {
    const bus = new MemoryEventBus();
    // @ts-expect-error run.state.changed needs a seq
    await bus.publishMessage('run.state.changed', { run: 'run_1' }).catch(() => undefined);
    // @ts-expect-error a topic that is not in the registry
    await bus.publishMessage('not.a.topic', {}).catch(() => undefined);
    await bus.publishMessage('run.state.changed', { run: 'run_1', seq: 2 });
    expect(bus.head()).toBe(1);
  });
});
