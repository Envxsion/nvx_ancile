/**
 * ------------------------------------------------------------------
 *  Title    |  The ambient clock
 *  Ref      |  EF1 §1 (Rest: ambient motion updates once a minute, and
 *           |  stops when the window is hidden or unfocused for 30 s)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Light that moves slowly (a breathing glow, the sun on
 *           |  a surface) must not be drawn every frame at rest. It
 *           |  asks this clock for the time instead: once a minute
 *           |  while the window is in use, never while it is hidden,
 *           |  and not once it has been out of focus for 30 seconds.
 *  How      |  A fake page (visible, focused) and fake timers, so the
 *           |  minutes pass in an instant.
 * ------------------------------------------------------------------
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AMBIENT_EVERY_MS, AMBIENT_UNFOCUSED_MS, createAmbientClock } from '../src/state/ambient';

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-10-26T12:00:00Z'));
});
/** Every listener a test adds is removed after it: a clock left listening hears the next test's events. */
const offs: (() => void)[] = [];
afterEach(() => {
  for (const off of offs.splice(0)) off();
  vi.useRealTimers();
});

function page() {
  const state = { visible: true, focused: true };
  const clock = createAmbientClock({
    visible: () => state.visible,
    focused: () => state.focused,
  });
  const ticks: number[] = [];
  const listen = () => {
    const off = clock.subscribe((at) => ticks.push(at));
    offs.push(off);
    return off;
  };
  const tell = (type: string, target: EventTarget = document) => target.dispatchEvent(new Event(type));
  return { state, clock, ticks, listen, tell };
}

describe('the ambient clock', () => {
  it('has no timer at all until something listens, and none again when the last one stops', () => {
    const p = page();
    expect(vi.getTimerCount()).toBe(0);
    const off = p.listen();
    expect(vi.getTimerCount()).toBeGreaterThan(0);
    off();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('tells a new listener the time at once, then once a minute, never more often', () => {
    const p = page();
    p.listen();
    expect(p.ticks).toHaveLength(1);
    vi.advanceTimersByTime(AMBIENT_EVERY_MS - 1);
    expect(p.ticks).toHaveLength(1);
    vi.advanceTimersByTime(1);
    expect(p.ticks).toHaveLength(2);
    vi.advanceTimersByTime(10 * AMBIENT_EVERY_MS);
    expect(p.ticks).toHaveLength(12);
    // One timer, not one per listener.
    p.listen();
    expect(vi.getTimerCount()).toBe(1);
  });

  it('gives every listener the same time', () => {
    const p = page();
    const a: number[] = [];
    const b: number[] = [];
    offs.push(p.clock.subscribe((t) => a.push(t)));
    offs.push(p.clock.subscribe((t) => b.push(t)));
    vi.advanceTimersByTime(AMBIENT_EVERY_MS);
    expect(a).toEqual(b);
    expect(a).toHaveLength(2);
  });

  it('stops at once when the window is hidden, and tells the time again when it is shown', () => {
    const p = page();
    p.listen();
    p.state.visible = false;
    p.tell('visibilitychange');
    expect(vi.getTimerCount()).toBe(0);
    vi.advanceTimersByTime(10 * AMBIENT_EVERY_MS);
    expect(p.ticks).toHaveLength(1);
    // Shown again an hour later: the light is right straight away, not a minute on.
    p.state.visible = true;
    p.tell('visibilitychange');
    expect(p.ticks).toHaveLength(2);
    expect(vi.getTimerCount()).toBeGreaterThan(0);
  });

  it('keeps going for 30 seconds after the window loses focus, then stops', () => {
    const p = page();
    p.listen();
    vi.advanceTimersByTime(20_000);
    p.state.focused = false;
    p.tell('blur', window);
    // Still in use for 30 s: the minute tick falls inside it.
    vi.advanceTimersByTime(AMBIENT_UNFOCUSED_MS - 1);
    vi.advanceTimersByTime(1);
    const stoppedAt = p.ticks.length;
    expect(vi.getTimerCount()).toBe(0);
    vi.advanceTimersByTime(10 * AMBIENT_EVERY_MS);
    expect(p.ticks).toHaveLength(stoppedAt);
  });

  it('does not stop when focus comes back inside the 30 seconds', () => {
    const p = page();
    p.listen();
    p.state.focused = false;
    p.tell('blur', window);
    vi.advanceTimersByTime(AMBIENT_UNFOCUSED_MS - 5_000);
    p.state.focused = true;
    p.tell('focus', window);
    vi.advanceTimersByTime(3 * AMBIENT_EVERY_MS);
    expect(p.ticks.length).toBeGreaterThanOrEqual(4);
    expect(vi.getTimerCount()).toBeGreaterThan(0);
  });

  it('starts again, with the time, when focus returns after it stopped', () => {
    const p = page();
    p.listen();
    p.state.focused = false;
    p.tell('blur', window);
    vi.advanceTimersByTime(AMBIENT_UNFOCUSED_MS + 5);
    const before = p.ticks.length;
    p.state.focused = true;
    p.tell('focus', window);
    expect(p.ticks.length).toBe(before + 1);
    vi.advanceTimersByTime(AMBIENT_EVERY_MS);
    expect(p.ticks.length).toBe(before + 2);
  });

  it('a listener that throws does not stop the others', () => {
    const p = page();
    const good: number[] = [];
    offs.push(
      p.clock.subscribe(() => {
        throw new Error('boom');
      }),
    );
    offs.push(p.clock.subscribe((t) => good.push(t)));
    vi.advanceTimersByTime(AMBIENT_EVERY_MS);
    expect(good).toHaveLength(2);
  });
});
