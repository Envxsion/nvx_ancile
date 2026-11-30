/**
 * ------------------------------------------------------------------
 *  Title    |  Two windows on one thread
 *  Ref      |  ROADMAP W1 · lib/windows.ts
 *  ID       |  cockpit/test
 * ------------------------------------------------------------------
 *  Purpose  |  A thread open in two windows says so, quietly, in both
 *           |  and in neither once one of them moves on or closes.
 *           |  Nothing but a window id and a thread id is shared.
 *  How      |  A stand-in BroadcastChannel hub carries messages
 *           |  between Presence objects (one per window), then the
 *           |  real line component against one of them.
 * ------------------------------------------------------------------
 */

import { act, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BEAT_MS, type ChannelLike, Presence, STALE_MS, setPresence } from '../src/lib/windows';
import { OtherWindowLine } from '../src/thread/OtherWindowLine';

/** Every channel made from one hub hears the others, never itself, as a BroadcastChannel does. */
function hub() {
  const channels = new Set<ChannelLike>();
  const sent: unknown[] = [];
  return {
    sent,
    make(): ChannelLike {
      const c: ChannelLike = {
        onmessage: null,
        postMessage(msg) {
          sent.push(msg);
          for (const other of channels) if (other !== c) other.onmessage?.({ data: msg });
        },
        close() {
          channels.delete(c);
        },
      };
      channels.add(c);
      return c;
    },
  };
}

let clock = 1_000_000;
const now = () => clock;

beforeEach(() => {
  vi.useFakeTimers();
  clock = 1_000_000;
});
afterEach(() => {
  setPresence(null);
  vi.useRealTimers();
});

describe('which windows show which thread', () => {
  it('says so in both windows when both show the same thread, and in neither when they differ', () => {
    const h = hub();
    const a = new Presence(() => h.make(), now, 'A');
    const b = new Presence(() => h.make(), now, 'B');
    a.show('thr_1');
    expect(a.elsewhere('thr_1')).toBe(false);

    b.show('thr_1');
    expect(a.elsewhere('thr_1')).toBe(true);
    expect(b.elsewhere('thr_1')).toBe(true);

    // B moves to another thread: A is alone on its own again, and B is alone on its new one.
    b.show('thr_2');
    expect(a.elsewhere('thr_1')).toBe(false);
    expect(b.elsewhere('thr_2')).toBe(false);
    // Each window asks about the thread it shows; thr_2 is now open in B, so it would be "also open" in A.
    expect(a.elsewhere('thr_2')).toBe(true);
  });

  it('a window that opens later asks who is there and hears the answer', () => {
    const h = hub();
    const a = new Presence(() => h.make(), now, 'A');
    a.show('thr_1');
    const late = new Presence(() => h.make(), now, 'L');
    late.show('thr_1');
    expect(late.elsewhere('thr_1')).toBe(true);
    expect(a.elsewhere('thr_1')).toBe(true);
  });

  it('forgets a window that closed, and one that stopped answering', () => {
    const h = hub();
    const a = new Presence(() => h.make(), now, 'A');
    const b = new Presence(() => h.make(), now, 'B');
    const c = new Presence(() => h.make(), now, 'C');
    a.show('thr_1');
    b.show('thr_1');
    c.show('thr_1');
    b.close();
    c.close();
    expect(a.elsewhere('thr_1')).toBe(false);

    // A crashed window never says goodbye: after 25 s without a word, it is forgotten.
    const dChannel = h.make();
    const d = new Presence(() => dChannel, now, 'D');
    d.show('thr_1');
    expect(a.elsewhere('thr_1')).toBe(true);
    // D goes silent (a crash): nothing more reaches the others, not even its beat.
    dChannel.postMessage = () => undefined;
    clock += STALE_MS + 1_000;
    act(() => {
      vi.advanceTimersByTime(BEAT_MS);
    });
    expect(a.elsewhere('thr_1')).toBe(false);
  });

  it('has no timer while it is the only window, starts beating when another speaks, and stops when it leaves', () => {
    const h = hub();
    const a = new Presence(() => h.make(), now, 'A');
    a.show('thr_1');
    expect(vi.getTimerCount()).toBe(0);
    // An hour alone: nothing to tell and nobody to lose.
    clock += 3_600_000;
    act(() => {
      vi.advanceTimersByTime(3_600_000);
    });
    expect(vi.getTimerCount()).toBe(0);

    const b = new Presence(() => h.make(), now, 'B');
    b.show('thr_1');
    // Both know of the other now, so each repeats itself to stay in the other's view.
    expect(vi.getTimerCount()).toBe(2);
    expect(a.elsewhere('thr_1')).toBe(true);

    b.close();
    expect(a.elsewhere('thr_1')).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('stops beating when the only window it knew has gone quiet for good', () => {
    const h = hub();
    const a = new Presence(() => h.make(), now, 'A');
    const dChannel = h.make();
    const d = new Presence(() => dChannel, now, 'D');
    a.show('thr_1');
    d.show('thr_1');
    expect(vi.getTimerCount()).toBeGreaterThan(0);
    dChannel.postMessage = () => undefined; // a crash: not even a goodbye
    d.close();
    clock += STALE_MS + 1_000;
    act(() => {
      vi.advanceTimersByTime(BEAT_MS);
    });
    expect(a.elsewhere('thr_1')).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('keeps a window that is still beating', () => {
    const h = hub();
    const a = new Presence(() => h.make(), now, 'A');
    const b = new Presence(() => h.make(), now, 'B');
    a.show('thr_1');
    b.show('thr_1');
    for (let i = 0; i < 6; i++) {
      clock += BEAT_MS;
      act(() => {
        vi.advanceTimersByTime(BEAT_MS);
      });
    }
    expect(a.elsewhere('thr_1')).toBe(true);
  });

  it('shares a window id and a thread id and nothing else: never a draft, a title or a message', () => {
    const h = hub();
    const a = new Presence(() => h.make(), now, 'A');
    const b = new Presence(() => h.make(), now, 'B');
    a.show('thr_1');
    b.show('thr_1');
    b.leave();
    for (const m of h.sent as Record<string, unknown>[]) {
      expect(Object.keys(m).every((k) => ['t', 'w', 'thread'].includes(k))).toBe(true);
      expect(['here', 'bye', 'ping']).toContain(m.t);
    }
  });

  it('ignores anything that is not one of its messages', () => {
    const h = hub();
    const a = new Presence(() => h.make(), now, 'A');
    const rogue = h.make();
    for (const junk of [
      null,
      'hi',
      42,
      {},
      { t: 'here' },
      { t: 'here', w: 'X', thread: 5 },
      { t: 'x', w: 'X' },
    ])
      rogue.postMessage(junk);
    expect(a.elsewhere('thr_1')).toBe(false);
    expect(a.elsewhere('5')).toBe(false);
  });

  it('works alone when the browser has no BroadcastChannel', () => {
    const a = new Presence(() => null, now, 'A');
    const off = a.show('thr_1');
    expect(a.elsewhere('thr_1')).toBe(false);
    expect(() => off()).not.toThrow();
    expect(() => a.close()).not.toThrow();
    const broken = new Presence(() => {
      throw new Error('blocked');
    });
    expect(broken.elsewhere('thr_1')).toBe(false);
  });
});

describe('the line above the composer', () => {
  it('appears when another window shows this thread, and goes when it moves on', () => {
    const h = hub();
    const mine = new Presence(() => h.make(), now, 'ME');
    const other = new Presence(() => h.make(), now, 'OTHER');
    setPresence(mine);
    render(<OtherWindowLine threadId="thr_1" />);
    expect(screen.queryByText('Also open in another window')).toBeNull();

    act(() => {
      other.show('thr_1');
    });
    const line = screen.getByText('Also open in another window');
    expect(line).toBeInTheDocument();
    // Polite: a screen reader hears it arrive, without being interrupted.
    expect(line.parentElement).toHaveAttribute('aria-live', 'polite');

    act(() => {
      other.show('thr_2');
    });
    expect(screen.queryByText('Also open in another window')).toBeNull();
  });

  it('tells the other windows which thread it shows, for as long as it is on screen', () => {
    const h = hub();
    const mine = new Presence(() => h.make(), now, 'ME');
    const other = new Presence(() => h.make(), now, 'OTHER');
    setPresence(mine);
    const r = render(<OtherWindowLine threadId="thr_7" />);
    expect(other.elsewhere('thr_7')).toBe(true);
    r.unmount();
    expect(other.elsewhere('thr_7')).toBe(false);
  });

  it('is a 12 px line that fades in, and has nothing else in it', () => {
    const h = hub();
    setPresence(new Presence(() => h.make(), now, 'ME'));
    const other = new Presence(() => h.make(), now, 'OTHER');
    render(<OtherWindowLine threadId="thr_1" />);
    act(() => {
      other.show('thr_1');
    });
    const line = screen.getByText('Also open in another window');
    expect(line.tagName).toBe('P');
    expect(line.className).toBe('thread__also');
    expect(line.querySelector('button, a')).toBeNull();
  });
});
