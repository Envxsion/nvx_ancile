/**
 * The window stream (IB1a, 6.3): topics, topics changed in flight, merging inside one frame, hidden
 * mode, the boot id, the cursor, and the heartbeat. Streams are read the way the Cockpit reads them:
 * a body of `data:` frames.
 */
import { type BusEnvelope, WindowHello } from '@nvx/contracts';
import { Hono } from 'hono';
import { afterEach, describe, expect, it } from 'vitest';
import type { AppEnv } from '../../src/app';
import { MemoryEventBus } from '../../src/events/bus';
import {
  LOOPBACK_HEARTBEAT_MS,
  onLoopback,
  REMOTE_HEARTBEAT_MS,
  type WindowStreamOptions,
  WindowStreams,
  windowRoutes,
} from '../../src/events/window';
import { errorHandler } from '../../src/obs/errors';

type Frame = Record<string, unknown>;

interface Open {
  frames: Frame[];
  hello: WindowHello;
  /** Wait until `n` bus messages (not control frames) have arrived. */
  messages(n: number, ms?: number): Promise<BusEnvelope[]>;
  close(): Promise<void>;
}

const open: Open[] = [];
afterEach(async () => {
  for (const o of open.splice(0)) await o.close();
});

function rig(opts: WindowStreamOptions = {}, busOpts: ConstructorParameters<typeof MemoryEventBus>[0] = {}) {
  const bus = new MemoryEventBus(busOpts);
  const streams = new WindowStreams(bus, { frameMs: 8, hiddenFrameMs: 60, ...opts });
  const app = new Hono<AppEnv>();
  app.onError(errorHandler);
  // Who is calling, as the guard and the identity middleware would say: a person, and how they proved it.
  app.use('*', async (c, next) => {
    const user = c.req.header('x-test-user');
    if (user) c.set('principal', { userId: user } as NonNullable<AppEnv['Variables']['principal']>);
    const how = c.req.header('x-test-credential');
    if (how)
      c.set('presented', {
        bearer: how === 'key',
        cookie: how === 'browser',
        sessionId: null,
        legacy: false,
      });
    await next();
  });
  app.route('/api/v1', windowRoutes(streams));

  const wait = async (ok: () => boolean, ms: number, what: string) => {
    const end = Date.now() + ms;
    while (!ok()) {
      if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
      await new Promise((r) => setTimeout(r, 2));
    }
  };

  async function connect(query = '', env: unknown = {}, as: Record<string, string> = {}): Promise<Open> {
    const res = await app.request(`/api/v1/events${query}`, { headers: as }, env);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('text/event-stream');
    const reader = (res.body as ReadableStream<Uint8Array>).getReader();
    const decoder = new TextDecoder();
    const frames: Frame[] = [];
    let buffer = '';
    void (async () => {
      for (;;) {
        const { value, done } = await reader.read().catch(() => ({ value: undefined, done: true }));
        if (done) return;
        buffer += decoder.decode(value, { stream: true });
        for (let i = buffer.indexOf('\n\n'); i >= 0; i = buffer.indexOf('\n\n')) {
          const block = buffer.slice(0, i);
          buffer = buffer.slice(i + 2);
          const data = block
            .split('\n')
            .filter((l) => l.startsWith('data:'))
            .map((l) => l.slice(5).trim())
            .join('');
          if (data) frames.push(JSON.parse(data) as Frame);
        }
      }
    })();
    await wait(() => frames.length > 0, 2_000, 'the hello frame');
    const o: Open = {
      frames,
      hello: WindowHello.parse(frames[0]),
      messages: async (n, ms = 2_000) => {
        const got = () => frames.filter((f) => !('control' in f)) as unknown as BusEnvelope[];
        await wait(() => got().length >= n, ms, `${n} messages`);
        return got();
      },
      close: async () => {
        await reader.cancel().catch(() => undefined);
      },
    };
    open.push(o);
    return o;
  }

  const post = (path: string, payload: unknown, as: Record<string, string> = {}) =>
    app.request(`/api/v1${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...as },
      body: JSON.stringify(payload),
    });
  /** Time for a window's frame to pass with nothing more arriving. */
  const quiet = (ms = 40) => new Promise((r) => setTimeout(r, ms));

  return { bus, streams, app, connect, post, quiet };
}

const health = (status: 'ok' | 'down', service = 'core') =>
  ({ type: 'health.changed', service, status }) as const;

describe('opening a stream', () => {
  it('says hello first: the stream id, this Core’s boot id, the cursor and the topics', async () => {
    const r = rig();
    await r.bus.publish(health('ok'));
    const w = await r.connect('?topics=health.changed,run.updated');
    expect(w.hello).toMatchObject({
      control: 'hello',
      boot: r.bus.bootId,
      // A first connection starts from now.
      seq: 1,
      restart: false,
      gap: false,
      hidden: false,
      topics: ['health.changed', 'run.updated'],
    });
    expect(w.hello.stream_id).toMatch(/^[0-9A-HJKMNP-TV-Z]{26}$/);
    expect(r.streams.count()).toBe(1);
    // Yesterday’s message is not replayed to a window that has just opened.
    await r.quiet();
    expect(w.frames).toHaveLength(1);
  });

  it('carries every topic the window may read when it names none', async () => {
    const r = rig();
    const w = await r.connect();
    expect(w.hello.topics).toContain('run.updated');
    expect(w.hello.topics).toContain('notification');
    expect(w.hello.topics.length).toBeGreaterThan(30);
  });

  it('forgets a stream when the window goes', async () => {
    const r = rig();
    const w = await r.connect();
    expect(r.streams.count()).toBe(1);
    await w.close();
    await r.quiet(20);
    expect(r.streams.count()).toBe(0);
    expect(r.bus.stats()).toEqual([]);
    const gone = await r.post('/events/topics', { stream_id: w.hello.stream_id, topics: ['run.updated'] });
    expect(gone.status).toBe(404);
    expect(((await gone.json()) as { error: { code: string } }).error.code).toBe('bus.stream_gone');
  });

  it('refuses a topic that is not declared, with the code, before any stream opens', async () => {
    const r = rig();
    const res = await r.app.request('/api/v1/events?topics=run.updated,made.up');
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: { code: string; hint: string } }).error).toMatchObject({
      code: 'bus.topic_undeclared',
    });
    expect(r.streams.count()).toBe(0);
  });
});

describe('a stream belongs to the session that opened it (IB1a review)', () => {
  const browser = { 'x-test-user': 'usr_owner', 'x-test-credential': 'browser' };
  const script = { 'x-test-user': 'usr_owner', 'x-test-credential': 'key' };
  const colleague = { 'x-test-user': 'usr_other', 'x-test-credential': 'browser' };

  it('lets the session that opened it change its topics and hide it', async () => {
    const r = rig();
    const w = await r.connect('?topics=run.updated', {}, browser);
    const id = w.hello.stream_id;
    expect(
      (await r.post('/events/topics', { stream_id: id, topics: ['health.changed'] }, browser)).status,
    ).toBe(200);
    expect((await r.post('/events/visibility', { stream_id: id, hidden: true }, browser)).status).toBe(204);
  });

  it('answers 404, as for a stream that is gone, to another person asking to change its topics', async () => {
    const r = rig();
    const w = await r.connect('?topics=run.updated', {}, browser);
    const res = await r.post(
      '/events/topics',
      { stream_id: w.hello.stream_id, topics: ['health.changed'] },
      colleague,
    );
    expect(res.status).toBe(404);
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe('bus.stream_gone');
    // The person's window still has the topics it asked for: a health message does not reach it.
    await r.bus.publish({ type: 'health.changed', service: 'core', status: 'ok' });
    await r.quiet();
    expect(w.frames.filter((f) => !('control' in f))).toHaveLength(0);
  });

  it('answers 404 to another person asking to hide it, and to a script holding the key', async () => {
    const r = rig();
    const w = await r.connect('', {}, browser);
    const id = w.hello.stream_id;
    expect((await r.post('/events/visibility', { stream_id: id, hidden: true }, colleague)).status).toBe(404);
    expect((await r.post('/events/visibility', { stream_id: id, hidden: true }, script)).status).toBe(404);
    expect((await r.post('/events/topics', { stream_id: id, topics: ['run.updated'] }, script)).status).toBe(
      404,
    );
    // Still showing, with every topic: a hidden window would hold the message back.
    await r.bus.publish({ type: 'health.changed', service: 'core', status: 'ok' });
    await w.messages(1, 500);
  });

  it('gives the same answer for someone else’s stream as for one that never was', async () => {
    const r = rig();
    const w = await r.connect('', {}, browser);
    const theirs = await r.post(
      '/events/topics',
      { stream_id: w.hello.stream_id, topics: ['run.updated'] },
      colleague,
    );
    const never = await r.post('/events/topics', { stream_id: 'nope', topics: ['run.updated'] }, colleague);
    expect(theirs.status).toBe(never.status);
    const a = ((await theirs.json()) as { error: Record<string, unknown> }).error;
    const b = ((await never.json()) as { error: Record<string, unknown> }).error;
    // The stream id is the only thing that differs in what Core says.
    expect({ code: a.code, title: a.title, hint: a.hint }).toEqual({
      code: b.code,
      title: b.title,
      hint: b.hint,
    });
  });
});

describe('topics', () => {
  it('carry only what was asked for', async () => {
    const r = rig();
    const w = await r.connect('?topics=health.changed');
    await r.bus.publish({ type: 'activity.changed', running: 3 });
    await r.bus.publish(health('down'));
    await r.bus.publish({ type: 'trash.purged', kind: 'note', count: 1 });
    const got = await w.messages(1);
    await r.quiet();
    expect(w.frames.filter((f) => !('control' in f))).toHaveLength(1);
    expect(got[0]).toMatchObject({
      topic: 'health.changed',
      kind: 'event',
      v: 1,
      payload: { status: 'down' },
    });
  });

  it('change in flight, and a change takes effect for the next message', async () => {
    const r = rig();
    const w = await r.connect('?topics=health.changed');
    const set = await r.post('/events/topics', {
      stream_id: w.hello.stream_id,
      topics: ['activity.changed'],
    });
    expect(set.status).toBe(200);
    expect(await set.json()).toEqual({ topics: ['activity.changed'] });
    await r.bus.publish(health('down'));
    await r.bus.publish({ type: 'activity.changed', running: 2 });
    const got = await w.messages(1);
    await r.quiet();
    expect(got.map((m) => m.topic)).toEqual(['activity.changed']);
    expect(w.frames.filter((f) => !('control' in f))).toHaveLength(1);
  });

  it('are checked when changed: an undeclared one is refused and the old ones stay', async () => {
    const r = rig();
    const w = await r.connect('?topics=health.changed');
    const bad = await r.post('/events/topics', { stream_id: w.hello.stream_id, topics: ['made.up'] });
    expect(bad.status).toBe(400);
    expect(((await bad.json()) as { error: { code: string } }).error.code).toBe('bus.topic_undeclared');
    const shape = await r.post('/events/topics', { stream_id: 7, topics: 'health.changed' });
    expect(shape.status).toBe(400);
    await r.bus.publish(health('down'));
    expect((await w.messages(1))[0]?.topic).toBe('health.changed');
  });

  it('can be named as patterns', async () => {
    const r = rig();
    const w = await r.connect('?topics=trash.*');
    await r.bus.publish({ type: 'trash.purged', kind: 'note', count: 2 });
    await r.bus.publish({ type: 'trash.restored', kind: 'note', id: 'not_1' });
    await r.bus.publish(health('ok'));
    expect((await w.messages(2)).map((m) => m.topic)).toEqual(['trash.purged', 'trash.restored']);
  });
});

describe('merging inside one frame', () => {
  it('turns a burst for one key into one message, by the topic’s rule', async () => {
    const r = rig({ frameMs: 30 });
    const w = await r.connect('?topics=activity.changed,trash.purged,run.updated');
    for (let running = 1; running <= 50; running++)
      await r.bus.publish({ type: 'activity.changed', running });
    // Messages with no merge rule all arrive.
    for (let count = 1; count <= 3; count++)
      await r.bus.publish({ type: 'trash.purged', kind: 'note', count });
    // One key per run: each run keeps its own latest.
    for (const run of ['run_a', 'run_b'])
      for (const status of ['queued', 'running', 'succeeded'] as const)
        await r.bus.publish({ type: 'run.updated', run_id: run, status, thread_id: null });
    const got = await w.messages(6);
    await r.quiet(60);

    const msgs = w.frames.filter((f) => !('control' in f)) as unknown as BusEnvelope[];
    expect(msgs).toHaveLength(6);
    expect(
      msgs
        .filter((m) => m.topic === 'activity.changed')
        .map((m) => (m.payload as { running: number }).running),
    ).toEqual([50]);
    expect(msgs.filter((m) => m.topic === 'trash.purged')).toHaveLength(3);
    expect(
      msgs
        .filter((m) => m.topic === 'run.updated')
        .map((m) => [m.key, (m.payload as { status: string }).status]),
    ).toEqual([
      ['run_a', 'succeeded'],
      ['run_b', 'succeeded'],
    ]);
    // Seqs only climb, as the Cockpit’s cursor needs.
    const seqs = got.map((m) => m.seq);
    expect(seqs).toEqual([...seqs].sort((a, b) => a - b));
    expect(r.bus.stats()[0]?.merged).toBe(49 + 4);
  });

  it('starts a timer when something arrives and holds none at rest', async () => {
    const r = rig({ frameMs: 10 });
    const w = await r.connect('?topics=activity.changed');
    await r.bus.publish({ type: 'activity.changed', running: 1 });
    await w.messages(1);
    await r.quiet(30);
    // Nothing is waiting: the window has no timer of its own running (the heartbeat belongs to the connection).
    expect(r.bus.stats()[0]).toMatchObject({ queued: 0, delivered: 1 });
  });
});

describe('hidden mode', () => {
  it('sends nothing ephemeral and the latest per key, and the latest state when shown', async () => {
    const r = rig({ hiddenFrameMs: 80 });
    const w = await r.connect('?topics=activity.changed,health.changed,trash.purged');
    const hide = await r.post('/events/visibility', { stream_id: w.hello.stream_id, hidden: true });
    expect(hide.status).toBe(204);

    for (let running = 1; running <= 20; running++)
      await r.bus.publish({ type: 'activity.changed', running });
    for (const status of ['down', 'ok', 'down', 'ok'] as const) await r.bus.publish(health(status));
    // trash.purged has no merge rule, but has a key (its kind), so a hidden window keeps the latest.
    for (let count = 1; count <= 4; count++)
      await r.bus.publish({ type: 'trash.purged', kind: 'note', count });
    await r.quiet(200);

    const msgs = w.frames.filter((f) => !('control' in f)) as unknown as BusEnvelope[];
    // activity.changed is ephemeral: not sent while hidden.
    expect(msgs.some((m) => m.topic === 'activity.changed')).toBe(false);
    expect(
      msgs.filter((m) => m.topic === 'health.changed').map((m) => (m.payload as { status: string }).status),
    ).toEqual(['ok']);
    expect(
      msgs.filter((m) => m.topic === 'trash.purged').map((m) => (m.payload as { count: number }).count),
    ).toEqual([4]);

    // Shown again: ephemeral resumes, at once.
    await r.post('/events/visibility', { stream_id: w.hello.stream_id, hidden: false });
    await r.bus.publish({ type: 'activity.changed', running: 99 });
    await w.messages(3);
    const shown = w.frames.filter((f) => !('control' in f)) as unknown as BusEnvelope[];
    expect(shown.at(-1)).toMatchObject({ topic: 'activity.changed', payload: { running: 99 } });
  });

  it('can start hidden', async () => {
    const r = rig();
    const w = await r.connect('?topics=activity.changed&hidden=1');
    expect(w.hello.hidden).toBe(true);
    await r.bus.publish({ type: 'activity.changed', running: 1 });
    await r.quiet(100);
    expect(w.frames).toHaveLength(1);
  });

  it('refuses a stream that is not there', async () => {
    const r = rig();
    const res = await r.post('/events/visibility', { stream_id: 'nope', hidden: true });
    expect(res.status).toBe(404);
  });
});

describe('the boot id and the cursor', () => {
  it('replays what the window missed when it reconnects to the same Core', async () => {
    const r = rig();
    await r.bus.publish(health('ok'));
    await r.bus.publish(health('down', 'knowledge'));
    await r.bus.publish(health('ok', 'studio'));
    const w = await r.connect(`?topics=health.changed&after=1&boot=${r.bus.bootId}`);
    expect(w.hello).toMatchObject({ seq: 1, restart: false, gap: false });
    const got = await w.messages(2);
    expect(got.map((m) => m.seq)).toEqual([2, 3]);
  });

  it('says restart, not gap, when the window knew another boot id, and does not replay', async () => {
    const r = rig();
    await r.bus.publish(health('ok'));
    await r.bus.publish(health('ok', 'knowledge'));
    // The window was at seq 900 of a Core that has since restarted: a lower seq here is not a mystery.
    const w = await r.connect('?topics=health.changed&after=900&boot=01JBOLDBOOTIDOLDBOOTIDOLDB');
    expect(w.hello).toMatchObject({ restart: true, gap: false, seq: 2, boot: r.bus.bootId });
    await r.quiet();
    expect(w.frames).toHaveLength(1);
  });

  it('says gap when the ring no longer holds what the window missed', async () => {
    const r = rig({}, { ringSize: 3 });
    for (let i = 1; i <= 8; i++) await r.bus.publish(health('ok', `s${i}`));
    const w = await r.connect(`?topics=health.changed&after=2&boot=${r.bus.bootId}`);
    expect(w.hello).toMatchObject({ restart: false, gap: true, seq: 2 });
    // It still gets what the ring holds.
    expect((await w.messages(3)).map((m) => m.seq)).toEqual([6, 7, 8]);
    // A window that was only missing what the ring still holds has no gap.
    const near = await r.connect(`?topics=health.changed&after=5&boot=${r.bus.bootId}`);
    expect(near.hello).toMatchObject({ restart: false, gap: false });
  });

  it('does not call a gap what was only progress ticks', async () => {
    const r = rig({}, { ringSize: 3 });
    await r.bus.publish(health('ok'));
    for (let i = 1; i <= 50; i++) await r.bus.publish({ type: 'activity.changed', running: i });
    const w = await r.connect(`?topics=health.changed&after=1&boot=${r.bus.bootId}`);
    expect(w.hello).toMatchObject({ restart: false, gap: false, seq: 1 });
  });

  it('says neither when the window is simply up to date', async () => {
    const r = rig();
    for (let i = 1; i <= 3; i++) await r.bus.publish(health('ok', `s${i}`));
    const w = await r.connect(`?after=3&boot=${r.bus.bootId}`);
    expect(w.hello).toMatchObject({ restart: false, gap: false, seq: 3 });
  });

  it('takes Last-Event-ID too, for a client that cannot send ?after', async () => {
    const r = rig();
    for (let i = 1; i <= 3; i++) await r.bus.publish(health('ok', `s${i}`));
    const res = await r.app.request('/api/v1/events?topics=health.changed', {
      headers: { 'last-event-id': '1' },
    });
    const reader = (res.body as ReadableStream<Uint8Array>).getReader();
    let text = '';
    while ((text.match(/"topic":"health.changed"/g) ?? []).length < 2) {
      const { value, done } = await reader.read();
      if (done) break;
      text += new TextDecoder().decode(value);
    }
    await reader.cancel();
    expect(text).toContain('"seq":2');
    expect(text).toContain('"seq":3');
  });
});

describe('the heartbeat', () => {
  it('is 60 s for a window on this computer and 15 s for anything else', async () => {
    const r = rig();
    const local = await r.connect('', { incoming: { socket: { remoteAddress: '127.0.0.1' } } });
    expect(local.hello.heartbeat_ms).toBe(LOOPBACK_HEARTBEAT_MS);
    expect(LOOPBACK_HEARTBEAT_MS).toBe(60_000);
    const v6 = await r.connect('', { incoming: { socket: { remoteAddress: '::1' } } });
    expect(v6.hello.heartbeat_ms).toBe(60_000);
    const mapped = await r.connect('', { incoming: { socket: { remoteAddress: '::ffff:127.0.0.1' } } });
    expect(mapped.hello.heartbeat_ms).toBe(60_000);

    const lan = await r.connect('', { incoming: { socket: { remoteAddress: '192.168.1.20' } } });
    expect(lan.hello.heartbeat_ms).toBe(REMOTE_HEARTBEAT_MS);
    expect(REMOTE_HEARTBEAT_MS).toBe(15_000);
    // Unknown is not loopback: a test client, or an unusual server.
    const unknown = await r.connect('');
    expect(unknown.hello.heartbeat_ms).toBe(15_000);
  });

  it('stays 15 s when a proxy on this computer sits between', () => {
    const env = { incoming: { socket: { remoteAddress: '127.0.0.1' } } };
    const header = (h: Record<string, string>) => ({ env, req: { header: (n: string) => h[n] } });
    expect(onLoopback(header({}))).toBe(true);
    expect(onLoopback(header({ 'x-forwarded-for': '203.0.113.9' }))).toBe(false);
    expect(onLoopback(header({ forwarded: 'for=203.0.113.9' }))).toBe(false);
    expect(onLoopback(header({ 'x-real-ip': '203.0.113.9' }))).toBe(false);
  });
});

describe('a window that falls behind', () => {
  it('is told that messages were dropped, so it can ask again for what it shows', async () => {
    // A queue of 3 that is held for a while: the window’s writes cannot keep up.
    const r = rig({ frameMs: 40, maxQueue: 3 });
    const w = await r.connect('?topics=trash.purged');
    for (let count = 1; count <= 10; count++)
      await r.bus.publish({ type: 'trash.purged', kind: 'note', count });
    await w.messages(3);
    await r.quiet(60);
    const lagged = w.frames.find((f) => f.control === 'lagged');
    expect(lagged).toMatchObject({ control: 'lagged', dropped: 7 });
    expect(r.bus.stats()[0]?.dropped).toBe(7);
  });
});

describe('what a window may see', () => {
  it('includes a private notebook’s messages, marked private, because it is the person’s own window', async () => {
    const r = rig({}, { privacy: { isPrivate: (id) => id === 'nbk_private' } });
    const w = await r.connect('?topics=notebook.deleted');
    await r.bus.publish({ type: 'notebook.deleted', notebook_id: 'nbk_private' });
    await r.bus.publish({ type: 'notebook.deleted', notebook_id: 'nbk_open' });
    const got = await w.messages(2);
    expect(got.map((m) => [m.key, m.privacy])).toEqual([
      ['nbk_private', 'private'],
      ['nbk_open', 'standard'],
    ]);
    expect(got[0]?.scope).toEqual({ notebook: 'nbk_private' });
  });
});
