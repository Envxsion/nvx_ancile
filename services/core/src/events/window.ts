/**
 * ------------------------------------------------------------------
 *  Title    |  The window stream
 *  Ref      |  DESIGN.md §4.1 · docs/events.md · IB1 (part a, 6.3)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  One server-sent stream per Cockpit window carries every
 *           |  live thing the window shows. It carries only the topics
 *           |  the window asked for, merges bursts so a screen redraws
 *           |  once a frame instead of once a message, and sleeps while
 *           |  the window is hidden.
 *  How      |  GET /api/v1/events?topics=a,b.*&after=N&boot=ID opens a
 *           |  stream and answers with a hello frame (the stream id,
 *           |  this process's boot id and the cursor it continues
 *           |  from), then bus messages. Each stream is a bus
 *           |  subscriber with a 16 ms window: an arrival starts one
 *           |  timer, everything that arrives before it fires is
 *           |  merged by the topic's rule, and the timer ends. POST
 *           |  /events/topics changes the topics in flight and POST
 *           |  /events/visibility hides or shows the window.
 *  Note     |  A stream belongs to the session that opened it (person
 *           |  and how they proved it): another session's topics or
 *           |  visibility call gets the 404 a gone stream gets.
 *           |  A stream that reconnects names the boot id it knew: a
 *           |  different one means Core restarted, and Core says so
 *           |  (restart), so the window re-runs what it shows instead of
 *           |  guessing from a lower seq. If the ring no longer holds
 *           |  the cursor it says gap. The heartbeat is 60 s when the
 *           |  window is on this computer and nothing sits between (it
 *           |  exists for proxies) and 15 s otherwise.
 * ------------------------------------------------------------------
 */

import {
  AncileError,
  expandTopics,
  SetWindowTopics,
  SetWindowVisibility,
  type WindowHello,
} from '@nvx/contracts';
import { type Context, Hono } from 'hono';
import { streamSSE } from 'hono/streaming';
import { monotonicFactory } from 'ulid';
import type { AppEnv } from '../app';
import { body } from '../http/body';
import { logFor } from '../obs/logger';
import type { Listener, MessageBus } from './bus';

const log = logFor('events');

/** About one animation frame: bursts inside it reach the window as one message. */
export const FRAME_MS = 16;
/** A hidden window gets the latest per key about once a second. */
export const HIDDEN_FRAME_MS = 1_000;
export const LOOPBACK_HEARTBEAT_MS = 60_000;
export const REMOTE_HEARTBEAT_MS = 15_000;

export interface WindowStreamOptions {
  frameMs?: number;
  hiddenFrameMs?: number;
  /** Messages a window's queue holds (after merging) before the oldest are dropped and counted. */
  maxQueue?: number;
}

/** What Core holds for each open window stream. */
interface OpenWindow {
  id: string;
  /** Who opened it (sessionOf). Only they may change its topics or hide it. */
  session: string;
  listener: Listener;
}

/**
 * Who is asking: the person, and how they proved it (the paired browser's cookie, or the install key). A
 * stream belongs to the session that opened it, so a script with the key, or another person on a team's Core,
 * cannot hide a window or change what it hears by guessing or reading its stream id.
 */
export function sessionOf(c: Context<AppEnv>): string {
  const presented = c.get('presented');
  const how = presented?.cookie ? 'browser' : presented?.bearer ? 'key' : 'none';
  return `${c.get('principal')?.userId ?? 'nobody'}|${how}`;
}

export class WindowStreams {
  private readonly open = new Map<string, OpenWindow>();
  private readonly mint = monotonicFactory();

  constructor(
    readonly bus: MessageBus,
    readonly opts: WindowStreamOptions = {},
  ) {}

  /** How many windows are connected. */
  count(): number {
    return this.open.size;
  }

  add(session: string, listener: (id: string) => Listener): OpenWindow {
    const id = this.mint();
    const w: OpenWindow = { id, session, listener: listener(id) };
    this.open.set(id, w);
    return w;
  }

  remove(id: string): void {
    this.open.get(id)?.listener.unsubscribe();
    this.open.delete(id);
  }

  /**
   * The stream `id`, for the session that opened it. Another session's stream answers exactly as one that is
   * gone does, so nothing says that the id was ever real.
   */
  get(id: string, session: string): OpenWindow {
    const w = this.open.get(id);
    if (!w || w.session !== session)
      throw new AncileError({
        code: 'bus.stream_gone',
        title: 'That window is not connected',
        hint: 'The Cockpit connects again by itself and sends its topics with the new connection.',
        status: 404,
        errorClass: 'transient',
        context: { stream_id: id },
      });
    return w;
  }
}

/** Is the other end of this request on this computer, with nothing in between? */
export function onLoopback(c: { env: unknown; req: { header(name: string): string | undefined } }): boolean {
  const addr = (c.env as { incoming?: { socket?: { remoteAddress?: string } } } | undefined)?.incoming?.socket
    ?.remoteAddress;
  if (!addr) return false;
  // A proxy on this computer still means a remote window behind it.
  if (c.req.header('x-forwarded-for') || c.req.header('forwarded') || c.req.header('x-real-ip')) return false;
  return addr === '127.0.0.1' || addr === '::1' || addr.startsWith('::ffff:127.');
}

const number = (raw: string | undefined): number | undefined => {
  if (raw === undefined || raw === '') return undefined;
  const n = Number.parseInt(raw, 10);
  return Number.isFinite(n) && n >= 0 ? n : undefined;
};

export function windowRoutes(streams: WindowStreams) {
  const { bus } = streams;
  const frame = streams.opts.frameMs ?? FRAME_MS;
  const hiddenFrame = streams.opts.hiddenFrameMs ?? HIDDEN_FRAME_MS;
  const r = new Hono<AppEnv>();

  r.get('/events', (c) => {
    const q = c.req.query();
    // No topics named: everything the window may read (how every window worked before topics).
    const patterns = q.topics ? q.topics.split(',').filter(Boolean) : ['*'];
    // Refuse an undeclared topic here, with the AncileError, before the stream opens.
    expandTopics(patterns);

    // Where this stream continues from. A first connection starts from now (replaying the ring would
    // toast yesterday's notifications on every page load); a reconnect gets what it missed.
    const after = number(c.req.header('last-event-id') ?? q.after);
    const known = q.boot;
    const head = bus.head();
    const sameBoot = known === undefined || known === bus.bootId;
    const resuming =
      after !== undefined && (known !== undefined || c.req.header('last-event-id') !== undefined);
    const restart = resuming && (!sameBoot || (after as number) > head);
    const gap = resuming && !restart && (after as number) < bus.floor();
    const cursor = resuming && !restart ? (after as number) : head;
    const hidden = q.hidden === '1';
    const heartbeat = onLoopback(c) ? LOOPBACK_HEARTBEAT_MS : REMOTE_HEARTBEAT_MS;
    const session = sessionOf(c);

    return streamSSE(c, async (stream) => {
      let opened!: () => void;
      const ready = new Promise<void>((resolve) => {
        opened = resolve;
      });
      const window = streams.add(session, (id) =>
        bus.listen(
          {
            name: `window ${id.slice(-6)}`,
            access: 'session',
            reach: 'this_machine',
            topics: patterns,
            afterSeq: cursor,
            windowMs: frame,
            ...(streams.opts.maxQueue !== undefined && { maxQueue: streams.opts.maxQueue }),
            hiddenWindowMs: hiddenFrame,
            hidden,
            onLagged: async (dropped) => {
              await ready;
              await stream.writeSSE({
                id: String(bus.head()),
                data: JSON.stringify({ control: 'lagged', seq: bus.head(), dropped }),
              });
            },
          },
          async (message) => {
            // The hello frame goes first; a slow socket makes this queue merge, not the bus wait.
            await ready;
            await stream.writeSSE({ id: String(message.seq), data: JSON.stringify(message) });
          },
        ),
      );

      const hello: WindowHello = {
        control: 'hello',
        seq: cursor,
        boot: bus.bootId,
        stream_id: window.id,
        topics: window.listener.topics(),
        restart,
        gap,
        hidden,
        heartbeat_ms: heartbeat,
      };
      const closed = new Promise<void>((resolve) => {
        stream.onAbort(() => {
          streams.remove(window.id);
          resolve();
        });
        // Already gone before we could listen.
        if (stream.aborted) resolve();
      });
      const beat = setInterval(() => void stream.write(': keep-alive\n\n').catch(() => undefined), heartbeat);
      beat.unref?.();
      try {
        await stream.writeSSE({ id: String(cursor), data: JSON.stringify(hello) });
        opened();
        await closed;
      } catch (err) {
        log.debug({ err: (err as Error).message }, 'a window stream ended');
      } finally {
        clearInterval(beat);
        streams.remove(window.id);
      }
    });
  });

  r.post('/events/topics', async (c) => {
    const req = await body(c, SetWindowTopics);
    const window = streams.get(req.stream_id, sessionOf(c));
    window.listener.setTopics(req.topics);
    return c.json({ topics: window.listener.topics() });
  });

  r.post('/events/visibility', async (c) => {
    const req = await body(c, SetWindowVisibility);
    streams.get(req.stream_id, sessionOf(c)).listener.setHidden(req.hidden);
    return c.body(null, 204);
  });

  return r;
}
