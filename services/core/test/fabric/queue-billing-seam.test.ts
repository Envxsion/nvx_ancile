/**
 * FB1 + PS1: the one-at-a-time queue, billing attributed to the right source on the call ledger, and a
 * source failing mid-turn leaving a seam in words, never silently. Offline only.
 */
import { CircuitBreaker, ClassifiedError, instantClock } from '@nvx/resilience';
import { describe, expect, it } from 'vitest';
import { QueuedClient, SourceQueue } from '../../src/fabric/queue';
import { answeredBySeam, continuedSeam } from '../../src/fabric/seams';
import { FakeProvider, fakeModel } from '../../src/gateway/fake';
import { Gateway } from '../../src/gateway/gateway';
import type { GatewayEvent, StreamChunk } from '../../src/gateway/types';
import { MemoryCallLedger } from '../../src/usage/ledger';

const LONG = 'The quick brown fox jumps over the lazy dog and keeps running across the field. '.repeat(4);

describe('the queue for one-at-a-time plans', () => {
  it('runs one at a time, in arrival order, instead of failing', async () => {
    const q = new SourceQueue();
    const signal = new AbortController().signal;
    const order: string[] = [];
    const first = await q.acquire('engine.kimi', 1, signal);
    const noted = (name: string) => (release: () => void) => {
      order.push(name);
      return release;
    };
    const second = q.acquire('engine.kimi', 1, signal).then(noted('b'));
    const third = q.acquire('engine.kimi', 1, signal).then(noted('c'));
    expect(q.states()).toEqual([{ source: 'engine.kimi', limit: 1, running: 1, waiting: 2 }]);
    expect(q.ahead('engine.kimi', 1)).toBe(3);
    first();
    (await second)();
    (await third)();
    expect(order).toEqual(['b', 'c']);
    expect(q.states()[0]).toMatchObject({ running: 0, waiting: 0 });
  });

  it('lets a stopped call leave the line at once', async () => {
    const q = new SourceQueue();
    const hold = await q.acquire('s', 1, new AbortController().signal);
    const stop = new AbortController();
    const waiting = q.acquire('s', 1, stop.signal);
    stop.abort(new Error('stopped'));
    await expect(waiting).rejects.toThrow('stopped');
    expect(q.states()[0]).toMatchObject({ waiting: 0, running: 1 });
    hold();
  });

  it('tells the thread it is queued, then answers', async () => {
    const q = new SourceQueue();
    const m = fakeModel('k', 'say:done');
    const client = new QueuedClient(new FakeProvider(), q, {
      slotFor: () => ({ source: 'engine.kimi', name: 'Kimi Code', limit: 1 }),
    });
    const hold = await q.acquire('engine.kimi', 1, new AbortController().signal);
    const chunks: StreamChunk[] = [];
    const run = (async () => {
      for await (const c of client.stream(
        m,
        { messages: [{ role: 'user', content: 'hi' }] },
        new AbortController().signal,
      ))
        chunks.push(c);
    })();
    await new Promise((r) => setTimeout(r, 5));
    expect(chunks[0]).toEqual({
      type: 'warning',
      code: 'fabric.queued',
      message: 'Queued for Kimi Code, 1 ahead. It allows one request at a time.',
    });
    hold();
    await run;
    expect(chunks.some((c) => c.type === 'text')).toBe(true);
  });

  it('passes straight through for a source with no limit', async () => {
    const client = new QueuedClient(new FakeProvider(), new SourceQueue(), { slotFor: () => null });
    const out: StreamChunk[] = [];
    for await (const c of client.stream(
      fakeModel('a', 'say:ok'),
      { messages: [{ role: 'user', content: 'x' }] },
      new AbortController().signal,
    ))
      out.push(c);
    expect(out.some((c) => c.type === 'warning')).toBe(false);
  });
});

describe('billing is attributed to the right source', () => {
  it('records the source with every call in the ledger', async () => {
    const ledger = new MemoryCallLedger();
    const gw = new Gateway({
      client: new FakeProvider(),
      breaker: new CircuitBreaker({ clock: instantClock() }),
      ledger,
      sourceOf: (m) => (m.id === 'fake/a' ? 'claude.credit' : 'key.openai'),
    });
    for await (const _ of gw.stream(
      [fakeModel('a', 'say:A title')],
      { messages: [{ role: 'user', content: 'x' }] },
      new AbortController().signal,
      { purpose: 'title' },
    )) {
      /* drain */
    }
    await new Promise((r) => setTimeout(r, 0));
    expect(ledger.calls).toEqual([
      expect.objectContaining({ purpose: 'title', modelId: 'fake/a', sourceId: 'claude.credit' }),
    ]);
  });

  it('never fails a call when the source cannot be told', async () => {
    const ledger = new MemoryCallLedger();
    const gw = new Gateway({
      client: new FakeProvider(),
      breaker: new CircuitBreaker({ clock: instantClock() }),
      ledger,
      sourceOf: () => {
        throw new Error('no fabric');
      },
    });
    for await (const _ of gw.stream(
      [fakeModel('a', 'say:ok')],
      { messages: [{ role: 'user', content: 'x' }] },
      new AbortController().signal,
      { purpose: 'memory' },
    )) {
      /* drain */
    }
    await new Promise((r) => setTimeout(r, 0));
    expect(ledger.calls[0]?.sourceId).toBeNull();
  });

  it('tells the fabric when a provider says a source has no credit, and falls back', async () => {
    const out: string[] = [];
    const noCredit = fakeModel('a', 'x');
    const inner = new FakeProvider();
    const gw = new Gateway({
      client: {
        stream: (m, req, signal) =>
          m.id === noCredit.id
            ? {
                [Symbol.asyncIterator]: () => ({
                  next: () =>
                    Promise.reject(
                      new ClassifiedError('permanent', 'No credit left', {
                        status: 402,
                        code: 'provider.no_credit',
                      }),
                    ),
                }),
              }
            : inner.stream(m, req, signal),
      },
      breaker: new CircuitBreaker({ clock: instantClock() }),
      onSourceOut: (m) => out.push(m.id),
    });
    const kinds: string[] = [];
    for await (const e of gw.stream(
      [noCredit, fakeModel('b', 'say:ok')],
      { messages: [{ role: 'user', content: 'x' }] },
      new AbortController().signal,
    ))
      kinds.push(e.type);
    expect(out).toEqual(['fake/a']);
    expect(kinds).toContain('fallback');
  });
});

describe('a source failing mid-turn', () => {
  const names = {
    sourceOf: (id: string) => (id === 'fake/a' ? 'claude.plan' : id === 'fake/b' ? 'key.openai' : null),
    nameOf: (id: string) =>
      id === 'claude.plan' ? 'Claude Max plan' : id === 'key.openai' ? 'OpenAI key' : id,
  };

  it('falls back with a seam that names both sources, never silently', async () => {
    const gw = new Gateway({
      client: new FakeProvider(),
      breaker: new CircuitBreaker({ clock: instantClock() }),
    });
    const events: GatewayEvent[] = [];
    for await (const e of gw.stream(
      [fakeModel('a', `break:40:${LONG}`), fakeModel('b', 'say:and the rest.')],
      { messages: [{ role: 'user', content: 'hello there' }] },
      new AbortController().signal,
    ))
      events.push(e);
    const seam = events.find((e) => e.type === 'seam');
    expect(seam).toBeDefined();
    const part = continuedSeam(seam as Extract<GatewayEvent, { type: 'seam' }>, names);
    expect(part).toMatchObject({
      type: 'seam',
      from_model: 'fake/a',
      to_model: 'fake/b',
      from_source: 'claude.plan',
      to_source: 'key.openai',
      cause: 'failure',
      detail: 'Claude Max plan stopped answering, so OpenAI key carried on from here.',
    });
  });

  it('keeps the plain seam when the source did not change', () => {
    const same = { sourceOf: () => 'key.openai', nameOf: (id: string) => id };
    const part = continuedSeam({ from: 'fake/a', to: 'fake/b', reason: 'stream interrupted' }, same);
    expect(part).toEqual({
      type: 'seam',
      from_model: 'fake/a',
      to_model: 'fake/b',
      reason: 'stream interrupted',
    });
  });

  it('names both sources when another model answered the whole turn', () => {
    const part = answeredBySeam(
      { from: 'fake/a', to: 'fake/b', reason: 'transient', detail: 'It did not answer.' },
      names,
    );
    expect(part).toMatchObject({
      kind: 'answered_by',
      from_source: 'claude.plan',
      to_source: 'key.openai',
      cause: 'failure',
      detail: 'It did not answer.',
    });
  });
});
