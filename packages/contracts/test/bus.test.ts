/**
 * The bus contract (IB1a, invariants 1 and 2): every topic is declared once, every version's
 * fixtures read through the upcasters, and a payload over the cap is refused.
 */
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import {
  assertPayloadSize,
  BUS_MAX_BYTES,
  BusEnvelope,
  canSubscribe,
  encodedSize,
  expandTopics,
  GLOBAL_KINDS,
  GlobalEvent,
  readFlat,
  readPayload,
  stripContent,
  TOPICS,
  type Topic,
  type TopicName,
  toFlat,
  topicOf,
} from '../src/index';

const names = Object.keys(TOPICS) as TopicName[];
const topic = (name: string) => topicOf(name);

describe('every topic is declared', () => {
  it('has one topic per GlobalEvent kind, with the kind as its name, and one for run.state.changed', () => {
    const kinds = GlobalEvent.options.map((o) => (o.shape.type as z.ZodLiteral<string>).value).sort();
    expect([...GLOBAL_KINDS].sort()).toEqual(kinds);
    expect(names.sort()).toEqual(
      [
        ...kinds,
        'run.state.changed',
        'run.ledger.changed',
        'runs.stopped_all',
        'task.state.changed',
        // WB2a: the search layer's engine health and reliability counts.
        'search.engine.rested',
        'search.engine.back',
        'search.reliability.changed',
        // IB1b: what crosses from Core to Knowledge by the outbox.
        'embed.config.changed',
        // PV2a: a plan's allowance moved, or its engine signed out.
        'plan.allowance.changed',
        'plan.signed_out',
        // C2: a level on this computer moved.
        'guard.changed',
        // CA6a: the start of a request was not what the last one sent.
        'cache.prefix_break',
        // AB1b: an engine session is open and waiting for the person, or closed.
        'fleet.session.changed',
        // AM1: a message between threads was written, or was delivered or came back.
        'thread.mail.sent',
        'thread.mail.changed',
      ].sort(),
    );
    for (const [name, t] of Object.entries(TOPICS)) expect(t.name, name).toBe(name);
  });

  it('is refused for a name that is not declared, with a code that says what to do', () => {
    expect(() => topicOf('invented.topic')).toThrow(/no bus topic called invented.topic/);
    try {
      topicOf('invented.topic');
    } catch (e) {
      expect(e).toMatchObject({ code: 'bus.topic_undeclared', status: 400 });
      expect((e as { hint: string }).hint).toContain('packages/contracts/src/bus.ts');
    }
    // A name that only looks like an object property is not a topic either.
    expect(() => topicOf('constructor')).toThrow();
    expect(() => topicOf('__proto__')).toThrow();
  });

  it('declares each one completely', () => {
    for (const t of Object.values(TOPICS)) {
      expect(t.kind, t.name).toBe('event');
      expect(t.publishers.length, `${t.name} publishers`).toBeGreaterThan(0);
      expect(['durable', 'ephemeral']).toContain(t.durability);
      expect(['latest', 'count', 'none']).toContain(t.merge);
      expect(['open', 'granted', 'session']).toContain(t.subscribers);
      expect(t.retention_days).toBeGreaterThan(0);
      // Versions climb by one and end at the current one.
      const vs = t.versions.map((v) => v.v);
      expect(vs, t.name).toEqual([...vs].sort((a, b) => a - b));
      expect(vs.at(-1), t.name).toBe(t.v);
      // Every version but the last can be read up to the next.
      for (const v of t.versions.slice(0, -1)) expect(v.upcast, `${t.name} v${v.v}`).toBeTypeOf('function');
      expect(t.versions.at(-1)?.upcast).toBeUndefined();
    }
  });

  it('names real payload fields as content, and only fields of that payload', () => {
    for (const t of Object.values(TOPICS)) {
      const shape = (t.schema as unknown as z.ZodObject<z.ZodRawShape>).shape;
      for (const field of t.content) expect(Object.keys(shape), `${t.name}.${field}`).toContain(field);
    }
  });

  it('keeps the words a person wrote out of topics that carry none', () => {
    // A message that says something changed, never what it says: these hold words and are declared.
    const holdsWords = (n: TopicName) => TOPICS[n].content.length > 0;
    for (const n of ['notification', 'memory.note', 'suggestion', 'memory.proposal'] as TopicName[])
      expect(holdsWords(n), n).toBe(true);
    for (const n of [
      'run.updated',
      'approval.requested',
      'run.state.changed',
      'run.ledger.changed',
      'runs.stopped_all',
      'health.changed',
    ] as TopicName[])
      expect(holdsWords(n), n).toBe(false);
  });

  it('finds a key and a scope in the payload where the topic declares them', () => {
    for (const t of Object.values(TOPICS)) {
      const fixture = t.versions.at(-1)?.fixtures[0];
      if (t.key) expect(typeof (t.key as (p: unknown) => unknown)(fixture), `${t.name} key`).toBe('string');
      if (t.scope)
        expect((t.scope as (p: unknown) => object)(fixture), `${t.name} scope`).toBeTypeOf('object');
    }
    expect(topic('run.updated').scope?.({ run_id: 'r', status: 'running', thread_id: 'thr_9' })).toEqual({
      thread: 'thr_9',
    });
    expect(topic('notebook.deleted').scope?.({ notebook_id: 'nbk_9' })).toEqual({ notebook: 'nbk_9' });
    expect(topic('run.state.changed').key?.({ run: 'run_5', seq: 3 })).toBe('run_5');
  });
});

describe('every fixture version reads through its upcaster', () => {
  it('turns each old version into a payload the current schema accepts', () => {
    let read = 0;
    for (const t of Object.values(TOPICS)) {
      for (const version of t.versions) {
        expect(version.fixtures.length, `${t.name} v${version.v} has a fixture`).toBeGreaterThan(0);
        for (const fixture of version.fixtures) {
          // The fixture is valid at the version it is written for...
          expect(version.schema.safeParse(fixture).success, `${t.name} v${version.v} fixture`).toBe(true);
          // ...and reads as the current version.
          const current = readPayload(t, version.v, fixture);
          expect(t.schema.safeParse(current).success, `${t.name} v${version.v} read`).toBe(true);
          read++;
        }
      }
    }
    expect(read).toBeGreaterThanOrEqual(names.length * 2);
  });

  it('reads today’s { type, seq, at } shape as the same payload without them', () => {
    const t = topic('source.progress');
    const today = {
      type: 'source.progress',
      seq: 41,
      at: '2026-10-26T09:00:00.000Z',
      source_id: 'src_1',
      status: 'ready',
      stage: 'done',
      message: 'Ready',
    };
    // It is a valid GlobalEvent as the code stands...
    expect(GlobalEvent.parse(today)).toMatchObject({ type: 'source.progress', seq: 41 });
    // ...and the upcaster takes the envelope fields off it.
    expect(readPayload(t, 0, today)).toEqual({
      source_id: 'src_1',
      status: 'ready',
      stage: 'done',
      message: 'Ready',
    });
  });

  it('reads what Knowledge publishes today, which has no seq or at', () => {
    const published = {
      type: 'embed.progress',
      status: 'running',
      target_model_key: 'm',
      done: 1,
      total: 4,
      percent: 25,
    };
    expect(readFlat(published)).toEqual({
      topic: 'embed.progress',
      payload: { status: 'running', target_model_key: 'm', done: 1, total: 4, percent: 25 },
    });
    expect(readFlat({ type: 'not.a.topic' })).toBeNull();
    expect(readFlat('text')).toBeNull();
    expect(readFlat({ type: 'constructor' })).toBeNull();
  });

  it('turns a bus message back into the flat shape the screens already know', () => {
    const flat = toFlat({
      topic: 'health.changed',
      seq: 9,
      at: '2026-10-26T09:00:00.000Z',
      payload: { service: 'core', status: 'ok' },
    });
    expect(flat).toEqual({
      type: 'health.changed',
      seq: 9,
      at: '2026-10-26T09:00:00.000Z',
      service: 'core',
      status: 'ok',
    });
    expect(GlobalEvent.safeParse(flat).success).toBe(true);
    // run.state.changed has no flat form: its own `seq` would collide with the message's.
    expect(toFlat({ topic: 'run.state.changed', seq: 1, at: 'x', payload: { run: 'r', seq: 2 } })).toBeNull();
  });

  it('can fail: a broken upcaster, an unknown version and a bad payload are all refused', () => {
    const NextV = z.object({ n: z.number() });
    const broken: Topic<{ n: number }> = {
      name: 'test.broken',
      kind: 'event',
      v: 2,
      schema: NextV,
      versions: [
        {
          v: 1,
          schema: z.object({ n: z.string() }),
          upcast: (p) => ({ n: (p as { n: string }).n }),
          fixtures: [{ n: '3' }],
        },
        { v: 2, schema: NextV, fixtures: [{ n: 3 }] },
      ],
      durability: 'ephemeral',
      merge: 'none',
      content: [],
      publishers: ['core'],
      subscribers: 'open',
      retention_days: 1,
      trust: 'own',
    };
    // The upcaster forgot to convert the string: the read fails instead of passing a wrong payload on.
    expect(() => readPayload(broken as Topic<unknown>, 1, { n: '3' })).toThrow(/did not match its schema/);
    try {
      readPayload(broken as Topic<unknown>, 1, { n: '3' });
    } catch (e) {
      expect(e).toMatchObject({ code: 'bus.payload_invalid' });
    }
    expect(() => readPayload(broken as Topic<unknown>, 7, { n: 1 })).toThrow(/no version 7/);
    expect(() => readPayload(topic('run.state.changed'), 1, { run: 'r' })).toThrow(/did not match/);
    expect(() => readPayload(topic('run.state.changed'), 1, { run: 'r', seq: -1 })).toThrow();
  });
});

describe('a payload over 8 KB is refused', () => {
  it('counts bytes as they are encoded, not characters', () => {
    expect(BUS_MAX_BYTES).toBe(8192);
    const ok = { id: 'ntf_1', level: 'info', title: 'x'.repeat(BUS_MAX_BYTES - 40) };
    expect(encodedSize(ok)).toBeLessThanOrEqual(BUS_MAX_BYTES);
    expect(() => assertPayloadSize('notification', ok)).not.toThrow();

    const tooBig = { id: 'ntf_1', level: 'info', title: 'x'.repeat(BUS_MAX_BYTES) };
    expect(() => assertPayloadSize('notification', tooBig)).toThrow(/too large/);
    try {
      assertPayloadSize('notification', tooBig);
    } catch (e) {
      expect(e).toMatchObject({ code: 'bus.too_large', errorClass: 'bug' });
      expect((e as { hint: string }).hint).toContain('ids');
    }

    // 3,000 characters of three bytes each is 9,000 bytes: under the cap by length, over it as bytes.
    const euros = { title: '€'.repeat(3000) };
    expect(euros.title.length).toBeLessThan(BUS_MAX_BYTES);
    expect(() => assertPayloadSize('notification', euros)).toThrow(/too large/);
  });
});

describe('who may subscribe, and what a subscriber that may not read words gets', () => {
  it('lets the window and Ancile’s services read any topic, and an extension only what is open or granted', () => {
    const session = { subscribers: 'session' } as const;
    const granted = { subscribers: 'granted' } as const;
    const open = { subscribers: 'open' } as const;
    for (const who of ['session', 'service'] as const)
      for (const t of [session, granted, open]) expect(canSubscribe(t, who)).toBe(true);
    expect(canSubscribe(open, 'extension')).toBe(true);
    expect(canSubscribe(granted, 'extension')).toBe(false);
    expect(canSubscribe(granted, 'extension_granted')).toBe(true);
    expect(canSubscribe(session, 'extension')).toBe(false);
    expect(canSubscribe(session, 'extension_granted')).toBe(false);
  });

  it('expands names and prefix patterns, and refuses one that matches nothing', () => {
    expect(expandTopics(['health.changed'])).toEqual(['health.changed']);
    expect(expandTopics(['embed.*']).sort()).toEqual([
      'embed.config.changed',
      'embed.progress',
      'embed.reindex.started',
    ]);
    expect(expandTopics(['trash.*', 'trash.purged']).sort()).toEqual(['trash.purged', 'trash.restored']);
    expect(expandTopics(['*']).length).toBe(names.length);
    expect(() => expandTopics(['nope.*'])).toThrow(/no bus topic/);
    expect(() => expandTopics(['health'])).toThrow(/no bus topic/);
  });

  it('takes the declared content fields off a payload and leaves the rest', () => {
    const payload = {
      id: 'ntf_1',
      level: 'info',
      title: 'Private words',
      body: 'More words',
      category: 'runs',
    };
    const stripped = stripContent(topic('notification'), payload);
    expect(stripped).toEqual({ id: 'ntf_1', level: 'info', category: 'runs' });
    expect('title' in stripped).toBe(false);
    // A topic with no content fields is returned as it is.
    const plain = { run: 'r', seq: 1 };
    expect(stripContent(topic('run.state.changed'), plain)).toBe(plain);
  });
});

describe('the envelope', () => {
  const sample = {
    id: '01JC0000000000000000000000',
    seq: 1,
    at: '2026-10-26T09:00:00.000Z',
    kind: 'event',
    topic: 'run.state.changed',
    v: 1,
    trace_id: null,
    cause: null,
    correlation: 'run_1',
    principal: 'service:core',
    scope: { thread: 'thr_1' },
    privacy: 'standard',
    trust: 'own',
    key: 'run_1',
    payload: { run: 'run_1', seq: 3 },
  };

  it('accepts a message and every principal the design names', () => {
    expect(BusEnvelope.safeParse(sample).success).toBe(true);
    for (const principal of [
      'person',
      'agent:run_1',
      'automation:backup',
      'extension:notes-sync@1.2.0',
      'service:knowledge',
      'service:controller',
    ])
      expect(BusEnvelope.safeParse({ ...sample, principal }).success, principal).toBe(true);
  });

  it('can fail: a principal that is nobody, an id that is not a ULID, a kind that is not one', () => {
    for (const bad of [
      { principal: 'root' },
      { principal: 'extension:no-version' },
      { principal: 'service:other' },
      { id: 'not-a-ulid' },
      { id: '01jc0000000000000000000000' },
      { kind: 'rumour' },
      { privacy: 'secret' },
      { trust: 'friend' },
      { v: 0 },
      { seq: -1 },
    ])
      expect(BusEnvelope.safeParse({ ...sample, ...bad }).success, JSON.stringify(bad)).toBe(false);
  });
});
