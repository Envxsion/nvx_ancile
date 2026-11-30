/**
 * ------------------------------------------------------------------
 *  Title    |  Other windows
 *  Ref      |  ROADMAP W1
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Two windows (or tabs) on one thread both stay live.
 *           |  Each one learns that the other is there, so it can say
 *           |  "Also open in another window" and nothing more.
 *  How      |  A BroadcastChannel, the same one in a browser tab and in
 *           |  the desktop app's webviews (they share a profile). A
 *           |  window says which thread it shows when it opens one,
 *           |  answers when a new window asks and says goodbye when it
 *           |  closes. While it knows of another window it repeats
 *           |  itself every 10 s, and a window not heard from for 25 s
 *           |  is forgotten, so a crashed one does not leave the note
 *           |  behind. A window with no other has no timer at all.
 *  Note     |  Only a window id and a thread id travel on the channel:
 *           |  never a draft, a message or a title. Each composer keeps
 *           |  its own draft, and each window its own streams.
 * ------------------------------------------------------------------
 */

import { useEffect, useSyncExternalStore } from 'react';

export const CHANNEL_NAME = 'nvx.ancile.windows';
export const BEAT_MS = 10_000;
export const STALE_MS = 25_000;

type Msg =
  | { t: 'here'; w: string; thread: string | null }
  | { t: 'bye'; w: string }
  | { t: 'ping'; w: string };

/** The part of BroadcastChannel this needs, so a test can stand one in. */
export interface ChannelLike {
  postMessage(msg: unknown): void;
  close(): void;
  onmessage: ((e: { data: unknown }) => void) | null;
}

function isMsg(d: unknown): d is Msg {
  if (!d || typeof d !== 'object') return false;
  const m = d as Record<string, unknown>;
  if (typeof m.w !== 'string') return false;
  if (m.t === 'here') return m.thread === null || typeof m.thread === 'string';
  return m.t === 'bye' || m.t === 'ping';
}

const randomId = () =>
  typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : `w${Math.random().toString(36).slice(2)}`;

export class Presence {
  readonly id: string;
  private mine: string | null = null;
  private others = new Map<string, { thread: string | null; at: number }>();
  private listeners = new Set<() => void>();
  private chan: ChannelLike | null;
  private beat: ReturnType<typeof setInterval> | null = null;

  constructor(
    make: () => ChannelLike | null,
    private readonly now: () => number = Date.now,
    id: string = randomId(),
  ) {
    this.id = id;
    let chan: ChannelLike | null = null;
    try {
      chan = make();
    } catch {
      /* no channel here (a locked-down webview): this window simply never hears of another */
    }
    this.chan = chan;
    if (!chan) return;
    chan.onmessage = (e) => this.hear(e.data);
    // A window that has just opened asks who is already here.
    chan.postMessage({ t: 'ping', w: this.id } satisfies Msg);
  }

  /**
   * The 10 s beat runs only while another window is known: it is what keeps this one in their view and
   * lets this one notice theirs gone. Alone, there is nobody to tell and nobody to lose, so no timer.
   */
  private sync(): void {
    const needed = this.chan !== null && this.others.size > 0;
    if (needed && !this.beat) this.beat = setInterval(() => this.tick(), BEAT_MS);
    else if (!needed && this.beat) {
      clearInterval(this.beat);
      this.beat = null;
    }
  }

  /** This window now shows `thread` (null: none). Returns what undoes it. */
  show(thread: string | null): () => void {
    this.mine = thread;
    this.say();
    return () => {
      if (this.mine === thread) {
        this.mine = null;
        this.say();
      }
    };
  }

  /** Is another window showing this thread right now? */
  elsewhere(thread: string): boolean {
    for (const o of this.others.values()) if (o.thread === thread) return true;
    return false;
  }

  subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };

  /** This window is closing. */
  leave(): void {
    this.chan?.postMessage({ t: 'bye', w: this.id } satisfies Msg);
  }

  close(): void {
    this.leave();
    if (this.beat) clearInterval(this.beat);
    this.beat = null;
    this.chan?.close();
    this.chan = null;
  }

  private say(): void {
    this.chan?.postMessage({ t: 'here', w: this.id, thread: this.mine } satisfies Msg);
  }

  private hear(data: unknown): void {
    if (!isMsg(data) || data.w === this.id) return;
    if (data.t === 'ping') {
      this.say();
      return;
    }
    if (data.t === 'bye') {
      if (this.others.delete(data.w)) this.changed();
      this.sync();
      return;
    }
    const before = this.others.get(data.w)?.thread;
    this.others.set(data.w, { thread: data.thread, at: this.now() });
    this.sync();
    if (before !== data.thread) this.changed();
  }

  private tick(): void {
    this.say();
    let gone = false;
    for (const [w, o] of this.others)
      if (this.now() - o.at > STALE_MS) {
        this.others.delete(w);
        gone = true;
      }
    this.sync();
    if (gone) this.changed();
  }

  private changed(): void {
    for (const l of this.listeners) l();
  }
}

let shared: Presence | null = null;

/** This window's one Presence, made on first use. */
export function presence(): Presence {
  if (!shared) {
    shared = new Presence(() =>
      typeof BroadcastChannel === 'undefined' ? null : (new BroadcastChannel(CHANNEL_NAME) as ChannelLike),
    );
    if (typeof window !== 'undefined') {
      const p = shared;
      window.addEventListener('pagehide', () => p.leave());
    }
  }
  return shared;
}

/** Replace the shared Presence (tests). */
export function setPresence(p: Presence | null): void {
  shared?.close();
  shared = p;
}

/**
 * True while another window shows this thread. Also tells the others that this one does, for as long as
 * the caller is mounted.
 */
export function useOpenElsewhere(threadId: string): boolean {
  const p = presence();
  // biome-ignore lint/correctness/useExhaustiveDependencies: `p` is the one shared Presence
  useEffect(() => p.show(threadId), [threadId]);
  return useSyncExternalStore(
    p.subscribe,
    () => p.elsewhere(threadId),
    () => false,
  );
}
