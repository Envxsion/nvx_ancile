/**
 * openStream's close is idempotent: a caller whose onState('closed') handler
 * closes again (the fact-check follower does) must not recurse forever.
 * Live QA found "Maximum call stack size exceeded" on every fact-check.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { openStream } from '../src/lib/sse';

class FakeEventSource {
  static all: FakeEventSource[] = [];
  onopen: (() => void) | null = null;
  onmessage: ((m: MessageEvent<string>) => void) | null = null;
  onerror: (() => void) | null = null;
  close = vi.fn();
  constructor(readonly url: string) {
    FakeEventSource.all.push(this);
  }
  send(data: unknown) {
    this.onmessage?.({ data: JSON.stringify(data) } as MessageEvent<string>);
  }
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('openStream', () => {
  it('closes once, even when its closed handler closes it again', () => {
    vi.stubGlobal('EventSource', FakeEventSource);
    const states: string[] = [];
    let close: () => void = () => undefined;
    close = openStream({
      url: '/api/v1/runs/run_1/stream',
      schema: z.object({ seq: z.number() }),
      onEvent: () => undefined,
      onState: (s) => {
        states.push(s);
        if (s === 'closed') close();
      },
    });
    expect(() => close()).not.toThrow();
    expect(states.filter((s) => s === 'closed')).toHaveLength(1);
  });
});

describe('openStream on the window stream', () => {
  const schema = z.object({ seq: z.number(), n: z.number() });

  function open(over: Partial<Parameters<typeof openStream<{ seq: number; n: number }>>[0]> = {}) {
    vi.useFakeTimers();
    vi.spyOn(Math, 'random').mockReturnValue(0);
    FakeEventSource.all = [];
    vi.stubGlobal('EventSource', FakeEventSource);
    const events: { seq: number; n: number }[] = [];
    const controls: unknown[] = [];
    const close = openStream({
      url: '/api/v1/events',
      schema,
      onEvent: (e) => void events.push(e),
      ...over,
      onControl: (c) => void controls.push(c),
    });
    return { events, controls, close, es: () => FakeEventSource.all.at(-1) as FakeEventSource };
  }
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('adds the parameters it is given, read again for every connection', () => {
    let topics = 'a';
    const s = open({ query: () => ({ topics, boot: undefined, hidden: '1' }) });
    expect(s.es().url).toBe('/api/v1/events?topics=a&hidden=1');
    s.es().onerror?.();
    topics = 'a,b';
    vi.advanceTimersByTime(5);
    // Commas are escaped; with no cursor yet there is no after.
    expect(s.es().url).toBe('/api/v1/events?topics=a%2Cb&hidden=1');
    s.close();
  });

  it('takes a control frame as the cursor and hands it on, without validating it as an event', () => {
    const control = (d: unknown) => typeof d === 'object' && d !== null && 'control' in d;
    const s = open({ control });
    s.es().onopen?.();
    s.es().send({ control: 'hello', seq: 40 });
    s.es().send({ seq: 41, n: 1 });
    s.es().send({ seq: 42, n: 2 });
    expect(s.events.map((e) => e.n)).toEqual([1, 2]);
    expect(s.controls).toEqual([{ control: 'hello', seq: 40 }]);

    // Core restarted: its hello says so and starts the cursor again; the old, higher number is not kept.
    s.es().onerror?.();
    vi.advanceTimersByTime(5);
    expect(s.es().url).toContain('after=42');
    s.es().onopen?.();
    s.es().send({ control: 'hello', seq: 0, restart: true });
    s.es().send({ seq: 1, n: 3 });
    expect(s.events.map((e) => e.n)).toEqual([1, 2, 3]);
    // And it does not take an old number for new: a repeat is dropped.
    s.es().send({ seq: 1, n: 4 });
    expect(s.events.map((e) => e.n)).toEqual([1, 2, 3]);
    s.close();
  });

  it('keeps the old rule on a stream with no control frames: the first event after a reconnect resets the cursor', () => {
    const s = open();
    s.es().onopen?.();
    s.es().send({ seq: 7, n: 1 });
    s.es().onerror?.();
    vi.advanceTimersByTime(5);
    s.es().onopen?.();
    s.es().send({ seq: 1, n: 2 });
    expect(s.events.map((e) => e.n)).toEqual([1, 2]);
    s.close();
  });
});
