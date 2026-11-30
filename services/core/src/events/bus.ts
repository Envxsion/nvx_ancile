/**
 * ------------------------------------------------------------------
 *  Title    |  The bus inside Core
 *  Ref      |  DESIGN.md §2 and §4.1 · docs/events.md · IB1 (part a)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Notifications, approvals, ingest progress, node
 *           |  operations, health and every other "something changed"
 *           |  reach every part of Core and every open window through
 *           |  one typed publish and subscribe over the topic registry
 *           |  (packages/contracts/src/bus.ts).
 *  How      |  publish validates the payload against the topic's
 *           |  schema, stamps privacy from the scope, gives the message
 *           |  a seq and puts it in a short ring (for resume) and in one
 *           |  bounded queue per subscriber. Each queue merges bursts by
 *           |  the topic's rule (latest or count, by key), drops the
 *           |  oldest and counts it when full, and drains on its own
 *           |  turn, so a slow subscriber slows only itself and the
 *           |  publisher never waits. PgEventBus is the same bus across
 *           |  processes: Knowledge still publishes with NOTIFY
 *           |  ancile_events (today's flat shape reads through the
 *           |  topic's upcaster).
 *  Note     |  Nothing here keeps a timer at rest: a queue drains in a
 *           |  microtask, or after one short window that an arrival
 *           |  starts (the window stream's merge), and ends. The bus is
 *           |  not the memory: the ring is for resuming a window, the
 *           |  tables are the history. Between services the outbox
 *           |  (outbox/) delivers into this bus through relay(); NOTIFY
 *           |  with a payload is left to the Controller. TODO(phase-5):
 *           |  the per-subscriber numbers to the resource view.
 * ------------------------------------------------------------------
 */

import {
  AncileError,
  assertPayloadSize,
  BusEnvelope,
  BusPrincipal,
  type BusScope,
  BusTrust,
  canSubscribe,
  expandTopics,
  type GlobalEvent,
  type PayloadOf,
  type Reach,
  readFlat,
  readPayload,
  type SubscriberKind,
  stripContent,
  TOPICS,
  type Topic,
  type TopicMap,
  type TopicName,
  toFlat,
  topicOf,
  Ulid,
} from '@nvx/contracts';
import type { Sql } from 'postgres';
import { monotonicFactory } from 'ulid';
import type { z } from 'zod';
import { currentContext } from '../context';
import { logFor } from '../obs/logger';

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;
/** A GlobalEvent as a service hands it to the bus: `{ type, ...fields }`; the bus adds seq and at. */
export type GlobalEventInput = DistributiveOmit<GlobalEvent, 'seq' | 'at'>;

export const CHANNEL = 'ancile_events';

/** Messages kept for a window that reconnects and asks for what it missed. */
export const RING_SIZE = 500;
/** A queue holds at most this many messages (after merging) before it drops the oldest. */
export const QUEUE_CAP = 1_000;
/** A subscriber's queue drains this many messages, then gives the event loop a turn. */
const BATCH = 64;
/** NOTIFY refuses a payload of 8,000 bytes or more: stay clear of it. */
const NOTIFY_LIMIT = 7_900;

const log = logFor('events');

/* ---- what publishers and subscribers see ------------------------------------ */

export interface PublishOptions {
  /** More scope than the payload says (a thread's notebook). The topic's own scope always wins. */
  scope?: BusScope;
  /** Overrides the topic's key. */
  key?: string;
  trace_id?: string;
  /** The message that caused this one. */
  cause?: string;
  /** The run, turn or job it belongs to. */
  correlation?: string;
  principal?: BusPrincipal;
  trust?: BusTrust;
}

/**
 * The part of the bus every feature takes. `publish` accepts today's `{ type, ...fields }` and
 * `subscribe` hands back the same shape with seq and at, so a feature moves onto the registry
 * without a rewrite.
 */
export interface EventBus {
  publish(event: GlobalEventInput, opts?: PublishOptions): Promise<void>;
  /**
   * Replay events after `afterSeq` that are still buffered, then live. Every event arrives, in
   * order (an internal subscriber never loses one to merging); `reach` says where its data goes.
   */
  subscribe(
    afterSeq: number,
    fn: (e: GlobalEvent) => void,
    opts?: { name?: string; reach?: Reach },
  ): () => void;
}

export interface ListenOptions {
  /** Shown in the numbers the bus keeps per subscriber. */
  name: string;
  /** Topic names or `prefix.*` patterns. Default: every topic this subscriber may read. */
  topics?: readonly string[];
  /** Who is subscribing; decides which topics it may read. Default: one of Ancile's own services. */
  access?: SubscriberKind;
  /** Where its data can go. Default: this machine. A may-leave subscriber never gets a private scope. */
  reach?: Reach;
  /** Content fields reach a may-leave subscriber only for scopes it was granted. */
  contentGrant?: (scope: BusScope) => boolean;
  /** Replay what the ring still holds after this seq, then live. Omitted: live only. */
  afterSeq?: number;
  /** Messages the queue holds, after merging. Default QUEUE_CAP. */
  maxQueue?: number;
  /**
   * Hold a burst for this long before delivering it, so it arrives merged. The wait is one timer
   * that an arrival starts and the delivery ends: nothing ticks at rest. Default 0: the next turn.
   */
  windowMs?: number;
  /** The window while the subscriber is hidden. Default: the longer of windowMs and 1 s. */
  hiddenWindowMs?: number;
  /** `topic`: merge by each topic's rule. `off`: deliver every message. Default `topic`. */
  merge?: 'topic' | 'off';
  /** Start in hidden mode: nothing ephemeral, latest by key only. */
  hidden?: boolean;
  /** Messages were dropped from a full queue: told once, before the next delivery. */
  onLagged?: (dropped: number) => void | Promise<void>;
}

export interface ListenerStats {
  name: string;
  reach: Reach;
  hidden: boolean;
  /** Messages waiting now. */
  queued: number;
  delivered: number;
  /** Messages folded into a later one by the topic's merge rule. */
  merged: number;
  /** Messages lost because the queue was full. Counted, never silent. */
  dropped: number;
  /** Messages a may-leave subscriber was not given because their scope is private. */
  withheld: number;
  /** Messages a may-leave subscriber got without their content fields. */
  stripped: number;
  /** Ephemeral messages not queued because the subscriber is hidden. */
  skipped: number;
  /** Handlers that threw. */
  failed: number;
}

export interface Listener {
  readonly name: string;
  unsubscribe(): void;
  /** Change what it reads. Queued messages of topics it no longer reads are dropped. */
  setTopics(topics: readonly string[]): void;
  /** A hidden subscriber gets nothing ephemeral and the latest message per key. */
  setHidden(hidden: boolean): void;
  topics(): string[];
  stats(): ListenerStats;
}

type MessageHandler = (m: BusEnvelope) => void | Promise<void>;

export interface MessageBus extends EventBus {
  /** This process. A window that knew another boot id knows Core restarted. */
  readonly bootId: string;
  publishMessage<N extends TopicName>(topic: N, payload: PayloadOf<N>, opts?: PublishOptions): Promise<void>;
  listen(opts: ListenOptions, handler: MessageHandler): Listener;
  /** The seq of the latest message. */
  head(): number;
  /**
   * The highest seq the ring has let go of. A window whose cursor is below it missed something that
   * cannot be given to it again. (Ephemeral messages are never kept, so they do not count.)
   */
  floor(): number;
  stats(): ListenerStats[];
  /** Resolves when every queue is empty and no handler is running (a stuck subscriber can be named in `except`). */
  idle(opts?: { except?: readonly string[]; timeoutMs?: number }): Promise<void>;
}

/**
 * Where a scope's privacy comes from. The bus asks about notebooks and remembers the answers until
 * a `notebook.changed` or `notebook.deleted` goes by.
 */
export interface PrivacyResolver {
  /** The notebook a scope is in: its own, or the notebook its thread belongs to. */
  notebookOf?(scope: BusScope): string | null | undefined | Promise<string | null | undefined>;
  isPrivate(notebookId: string): boolean | Promise<boolean>;
}

export interface BusOptions {
  /** Default: every topic in the contracts. */
  registry?: TopicMap;
  ringSize?: number;
  privacy?: PrivacyResolver;
}

/* ---- the bus ----------------------------------------------------------------- */

interface Sub {
  id: number;
  name: string;
  topics: Set<string>;
  access: SubscriberKind;
  reach: Reach;
  contentGrant: ((scope: BusScope) => boolean) | undefined;
  handler: MessageHandler;
  maxQueue: number;
  merge: 'topic' | 'off';
  baseWindowMs: number;
  hiddenWindowMs: number;
  windowMs: number;
  hidden: boolean;
  onLagged: ((dropped: number) => void | Promise<void>) | undefined;
  queue: Map<string, BusEnvelope>;
  running: boolean;
  timer: ReturnType<typeof setTimeout> | null;
  turn: boolean;
  gone: boolean;
  lagged: number;
  counts: Omit<ListenerStats, 'name' | 'reach' | 'hidden' | 'queued'>;
}

/** A short reason for a message that was dropped: the first fields a schema refused, not the whole report. */
function whyBad(err: unknown): string {
  const issues = (err as { issues?: { path: PropertyKey[]; message: string }[] }).issues;
  if (Array.isArray(issues))
    return issues
      .slice(0, 3)
      .map((i) => `${i.path.map(String).join('.') || 'message'}: ${i.message}`)
      .join('; ');
  return err instanceof Error ? err.message : String(err);
}

const thenable = (v: unknown): v is PromiseLike<unknown> =>
  !!v && typeof (v as { then?: unknown }).then === 'function';

const nextTurn = () => new Promise<void>((resolve) => setImmediate(resolve));

type Unstamped = Omit<BusEnvelope, 'seq' | 'at' | 'privacy'> & { at?: string };
/** A built message that has no seq and no privacy yet: what an outbox row is made from. */
export type PreparedMessage = Unstamped;
/** An outbox row, as the relay hands it to the bus. */
export interface RelayedMessage {
  id: string;
  topic: string;
  v: number;
  key: string | null;
  scope: BusScope;
  principal: string;
  trust: string;
  trace_id: string | null;
  cause: string | null;
  correlation: string | null;
  payload: unknown;
  at: string;
}

/** The in-process bus. PgEventBus adds the other processes. */
export class MemoryEventBus implements MessageBus {
  readonly bootId: string;
  protected readonly registry: TopicMap;
  private readonly ringSize: number;
  private privacy: PrivacyResolver | undefined;
  private readonly mint = monotonicFactory();
  private seq = 0;
  private ring: BusEnvelope[] = [];
  /** The highest seq the ring has let go of. */
  private floorSeq = 0;
  private subs = new Map<number, Sub>();
  private nextSub = 1;
  /** Notebook id → private. Dropped on notebook.changed and notebook.deleted. */
  private privateNotebooks = new Map<string, boolean>();
  private asking = new Map<string, Promise<boolean>>();
  private epoch = 0;
  /** Messages that are waiting for a privacy answer, in order; later ones queue behind them. */
  private stamping: Promise<void> = Promise.resolve();
  private stampsWaiting = 0;

  constructor(opts: BusOptions = {}) {
    this.registry = opts.registry ?? (TOPICS as unknown as TopicMap);
    this.ringSize = opts.ringSize ?? RING_SIZE;
    this.privacy = opts.privacy;
    this.bootId = this.mint();
  }

  /* ---- publishing ---- */

  async publish(event: GlobalEventInput, opts?: PublishOptions): Promise<void> {
    const { type, ...payload } = event;
    await this.publishMessage(type as TopicName, payload as never, opts);
  }

  async publishMessage<N extends TopicName>(
    topic: N,
    payload: PayloadOf<N>,
    opts: PublishOptions = {},
  ): Promise<void> {
    const message = this.build(topic, payload, opts);
    await this.route(message, topicOf(topic, this.registry));
  }

  /**
   * A message ready to be written to an outbox: the same checks as publish (declared topic, valid payload,
   * 8 KB), with its id, scope, key and trust, but not yet numbered or stamped.
   */
  prepare<N extends TopicName>(topic: N, payload: PayloadOf<N>, opts: PublishOptions = {}): PreparedMessage {
    return this.build(topic, payload, opts);
  }

  /** The privacy the bus would stamp on a message in this scope now. When it cannot tell, private. */
  async stampOf(scope: BusScope): Promise<'private' | 'standard'> {
    const known = this.knownPrivacy(scope);
    if (known !== undefined) return known;
    try {
      return await this.lookUpPrivacy(scope);
    } catch (err) {
      log.warn({ err: (err as Error).message }, 'privacy not known; treated as private');
      return 'private';
    }
  }

  /**
   * A message that came out of an outbox, delivered as if it had just been published: checked against
   * its topic again (the writer may be another service or an older build), stamped from its scope
   * (never from what the writer said, except that it can only make it stricter), numbered and queued.
   */
  async relay(row: RelayedMessage, floor: 'private' | 'standard' = 'standard'): Promise<void> {
    const def = topicOf(row.topic, this.registry);
    const payload = readPayload(def, row.v, row.payload);
    assertPayloadSize(row.topic, payload);
    // Windows read the id as a ULID: a writer that sends anything else is refused here, not there.
    Ulid.parse(row.id);
    const principal = BusPrincipal.parse(row.principal);
    const trust = BusTrust.parse(row.trust);
    const message: Unstamped = {
      id: row.id,
      kind: def.kind,
      topic: row.topic,
      v: def.v,
      trace_id: row.trace_id,
      cause: row.cause,
      correlation: row.correlation,
      principal,
      // What the topic says about its own scope counts too.
      scope: { ...row.scope, ...(def.scope?.(payload as never) ?? {}) },
      trust,
      key: row.key,
      payload,
      at: row.at,
    };
    await this.stampAndAccept(message, floor);
  }

  /** Validate, size-check and wrap a payload. Throws an AncileError for a bad topic, payload or size. */
  protected build(topic: string, payload: unknown, opts: PublishOptions): Unstamped {
    const def = topicOf(topic, this.registry);
    let valid: unknown;
    try {
      valid = readPayload(def, def.v, payload);
      assertPayloadSize(topic, valid);
    } catch (err) {
      // A bug in the publisher: in a release build the person sees nothing, so the log must.
      if (err instanceof AncileError) log.error({ code: err.code, topic, ...err.context }, err.title);
      throw err;
    }
    const derived = def.scope?.(valid as never) ?? {};
    const key = opts.key ?? def.key?.(valid as never) ?? null;
    return {
      id: this.mint(),
      kind: def.kind,
      topic,
      v: def.v,
      trace_id: opts.trace_id ?? currentContext()?.traceId ?? null,
      cause: opts.cause ?? null,
      correlation: opts.correlation ?? null,
      principal: opts.principal ?? 'service:core',
      // What the topic says about its own scope wins over what a publisher adds.
      scope: { ...(opts.scope ?? {}), ...derived },
      trust: opts.trust ?? def.trust,
      key,
      payload: valid,
    };
  }

  /** Where a built message goes. In-process: stamped and accepted here. */
  protected route(message: Unstamped, _def: Topic<unknown>): Promise<void> {
    return this.stampAndAccept(message);
  }

  /**
   * Work out the message's privacy from its scope, whatever the sender claimed, and accept it.
   * With the answer already known (no scope, or the notebook is cached) this is synchronous; a
   * message that has to wait for a lookup holds the ones behind it, so order is kept.
   */
  protected stampAndAccept(message: Unstamped, floor?: 'private' | 'standard'): Promise<void> {
    // A notebook's privacy may have just changed: the message that says so is stamped with the new answer.
    if (message.topic === 'notebook.changed' || message.topic === 'notebook.deleted')
      this.forgetPrivacy((message.payload as { notebook_id?: string }).notebook_id);
    // A message from an outbox was stamped when it was written; it can become private since, never less so.
    const stricter = (p: 'private' | 'standard'): 'private' | 'standard' =>
      floor === 'private' ? 'private' : p;
    if (this.stampsWaiting === 0) {
      const known = this.knownPrivacy(message.scope);
      if (known !== undefined) {
        this.accept(message, stricter(known));
        return Promise.resolve();
      }
    }
    this.stampsWaiting += 1;
    const done = this.stamping.then(async () => {
      let privacy: 'private' | 'standard';
      try {
        privacy = await this.lookUpPrivacy(message.scope);
      } catch (err) {
        // Cannot tell: private, so nothing that may leave gets it.
        log.warn(
          { err: (err as Error).message, topic: message.topic },
          'privacy not known; treated as private',
        );
        privacy = 'private';
      }
      this.stampsWaiting -= 1;
      this.accept(message, stricter(privacy));
    });
    this.stamping = done.catch(() => undefined);
    return done;
  }

  /** 'private' / 'standard' when it is known without asking anyone; undefined when a lookup is needed. */
  private knownPrivacy(scope: BusScope): 'private' | 'standard' | undefined {
    if (!this.privacy) return 'standard';
    if (!scope.notebook && !scope.thread && !scope.project) return 'standard';
    // A thread or a project names its notebook only by asking.
    if (!scope.notebook) return undefined;
    const cached = this.privateNotebooks.get(scope.notebook);
    return cached === undefined ? undefined : cached ? 'private' : 'standard';
  }

  private async lookUpPrivacy(scope: BusScope): Promise<'private' | 'standard'> {
    const resolver = this.privacy;
    if (!resolver) return 'standard';
    const indirect = !!(scope.thread || scope.project);
    const notebook = scope.notebook ?? (indirect ? await resolver.notebookOf?.(scope) : null);
    if (!notebook) {
      // A thread or project that names no notebook and a resolver that cannot find one: not safe to call it standard.
      return indirect && !resolver.notebookOf ? 'private' : 'standard';
    }
    const cached = this.privateNotebooks.get(notebook);
    if (cached !== undefined) return cached ? 'private' : 'standard';
    let asked = this.asking.get(notebook);
    if (!asked) {
      const epoch = this.epoch;
      asked = Promise.resolve(resolver.isPrivate(notebook))
        .then((priv) => {
          // A change that went by while we asked makes the answer possibly stale: use it, do not keep it.
          if (epoch === this.epoch) this.privateNotebooks.set(notebook, priv);
          return priv;
        })
        .finally(() => this.asking.delete(notebook));
      this.asking.set(notebook, asked);
    }
    return (await asked) ? 'private' : 'standard';
  }

  /** Where privacy comes from, once the stores that know it exist (the bus starts before them). */
  usePrivacy(resolver: PrivacyResolver | undefined): void {
    this.privacy = resolver;
    this.forgetPrivacy();
  }

  /** The bus forgets what it knew about a notebook's privacy (its flag changed, or it is gone). */
  forgetPrivacy(notebookId?: string): void {
    this.epoch += 1;
    if (notebookId) this.privateNotebooks.delete(notebookId);
    else this.privateNotebooks.clear();
  }

  /** Give the message its seq, keep it for resuming and queue it for each subscriber that may have it. */
  protected accept(message: Unstamped, privacy: 'private' | 'standard'): void {
    const envelope: BusEnvelope = {
      ...message,
      at: message.at ?? new Date().toISOString(),
      seq: ++this.seq,
      privacy,
    };
    // Only what is worth replaying is kept: a progress tick that a window missed is not asked for again.
    if (this.defOf(envelope.topic).durability === 'durable') {
      this.ring.push(envelope);
      if (this.ring.length > this.ringSize) this.floorSeq = (this.ring.shift() as BusEnvelope).seq;
    }
    for (const sub of this.subs.values()) this.offer(sub, envelope);
  }

  /* ---- subscribing ---- */

  subscribe(
    afterSeq: number,
    fn: (e: GlobalEvent) => void,
    opts: { name?: string; reach?: Reach } = {},
  ): () => void {
    const listener = this.listen(
      {
        name: opts.name ?? 'internal',
        access: 'service',
        reach: opts.reach ?? 'this_machine',
        afterSeq,
        // An internal subscriber gets every event as it always has: no merging, a deep queue.
        merge: 'off',
        maxQueue: 5_000,
        topics: ['*'],
      },
      (m) => {
        const flat = toFlat(m);
        if (flat) fn(flat);
      },
    );
    return () => listener.unsubscribe();
  }

  listen(opts: ListenOptions, handler: MessageHandler): Listener {
    const access = opts.access ?? 'service';
    const topics = this.permitted(opts.topics ?? ['*'], access, opts.name);
    const base = opts.windowMs ?? 0;
    const sub: Sub = {
      id: this.nextSub++,
      name: opts.name,
      topics,
      access,
      reach: opts.reach ?? 'this_machine',
      contentGrant: opts.contentGrant,
      handler,
      maxQueue: opts.maxQueue ?? QUEUE_CAP,
      merge: opts.merge ?? 'topic',
      baseWindowMs: base,
      hiddenWindowMs: opts.hiddenWindowMs ?? Math.max(base, 1_000),
      windowMs: opts.hidden ? (opts.hiddenWindowMs ?? Math.max(base, 1_000)) : base,
      hidden: opts.hidden ?? false,
      onLagged: opts.onLagged,
      queue: new Map(),
      running: false,
      timer: null,
      turn: false,
      gone: false,
      lagged: 0,
      counts: { delivered: 0, merged: 0, dropped: 0, withheld: 0, stripped: 0, skipped: 0, failed: 0 },
    };
    this.subs.set(sub.id, sub);
    // Replay first, so what the ring holds arrives before anything new.
    if (opts.afterSeq !== undefined)
      for (const envelope of this.ring) if (envelope.seq > opts.afterSeq) this.offer(sub, envelope);

    return {
      name: sub.name,
      unsubscribe: () => this.drop(sub),
      setTopics: (next) => {
        sub.topics = this.permitted(next, sub.access, sub.name);
        for (const [k, m] of sub.queue) if (!sub.topics.has(m.topic)) sub.queue.delete(k);
      },
      setHidden: (hidden) => {
        if (sub.hidden === hidden) return;
        sub.hidden = hidden;
        sub.windowMs = hidden ? sub.hiddenWindowMs : sub.baseWindowMs;
        if (hidden) {
          // Nothing ephemeral, and what is waiting becomes the latest per key.
          for (const [k, m] of sub.queue)
            if (this.defOf(m.topic).durability === 'ephemeral') sub.queue.delete(k);
        } else if (sub.timer) {
          // Shown again: the latest state now, not at the end of a long wait.
          clearTimeout(sub.timer);
          sub.timer = null;
        }
        if (sub.queue.size) this.schedule(sub, !hidden);
      },
      topics: () => [...sub.topics],
      stats: () => this.statsOf(sub),
    };
  }

  /** The declared topics a subscriber may read from a list of names and patterns. */
  private permitted(patterns: readonly string[], access: SubscriberKind, who: string): Set<string> {
    const wanted = expandTopics(patterns, this.registry);
    const out = new Set<string>();
    const explicit = patterns.filter((p) => !p.includes('*'));
    for (const name of wanted) {
      if (canSubscribe(topicOf(name, this.registry), access)) out.add(name);
      // Asking for a topic by name that you may not read is refused; a pattern just skips it.
      else if (explicit.includes(name))
        throw new AncileError({
          code: 'bus.topic_not_allowed',
          title: `${who} may not read ${name}`,
          hint: 'That topic is for the person’s own window and Ancile’s services, or needs the person’s grant.',
          status: 403,
          errorClass: 'permanent',
          context: { topic: name, subscriber: who },
        });
    }
    return out;
  }

  private drop(sub: Sub): void {
    sub.gone = true;
    if (sub.timer) clearTimeout(sub.timer);
    sub.timer = null;
    sub.queue.clear();
    this.subs.delete(sub.id);
  }

  private defOf(topic: string): Topic<unknown> {
    return topicOf(topic, this.registry);
  }

  /* ---- one subscriber's queue ---- */

  private offer(sub: Sub, envelope: BusEnvelope): void {
    if (!sub.topics.has(envelope.topic)) return;
    const def = this.defOf(envelope.topic);
    if (sub.hidden && def.durability === 'ephemeral') {
      sub.counts.skipped += 1;
      return;
    }
    let message = envelope;
    if (sub.reach === 'may_leave') {
      if (envelope.privacy === 'private') {
        sub.counts.withheld += 1;
        return;
      }
      if (def.content.length && !sub.contentGrant?.(envelope.scope)) {
        message = { ...envelope, payload: stripContent(def, envelope.payload) };
        sub.counts.stripped += 1;
      }
    }

    // Merging: a hidden subscriber keeps the latest per key whatever the topic says.
    const rule = sub.merge === 'off' ? 'none' : sub.hidden && def.merge === 'none' ? 'latest' : def.merge;
    if (rule === 'none' || message.key === null) {
      sub.queue.set(`#${message.seq}`, message);
    } else {
      const id = `${message.topic}\u0001${message.key}`;
      const earlier = sub.queue.get(id);
      if (earlier) {
        sub.queue.delete(id);
        sub.counts.merged += 1;
        if (rule === 'count') message = { ...message, merged: (earlier.merged ?? 1) + 1 };
      }
      // Re-inserted at the end, so a queue is always in seq order.
      sub.queue.set(id, message);
    }

    while (sub.queue.size > sub.maxQueue) {
      const oldest = sub.queue.keys().next().value as string;
      sub.queue.delete(oldest);
      sub.counts.dropped += 1;
      sub.lagged += 1;
    }
    this.schedule(sub);
  }

  /** Start a drain: next turn, or after the subscriber's window (one timer, started by this arrival). */
  private schedule(sub: Sub, now = false): void {
    if (sub.gone || sub.running || sub.timer || sub.turn) return;
    if (sub.windowMs > 0 && !now) {
      sub.timer = setTimeout(() => {
        sub.timer = null;
        void this.drain(sub);
      }, sub.windowMs);
      sub.timer.unref?.();
      return;
    }
    sub.turn = true;
    queueMicrotask(() => {
      sub.turn = false;
      void this.drain(sub);
    });
  }

  private async drain(sub: Sub): Promise<void> {
    if (sub.running || sub.gone) return;
    sub.running = true;
    try {
      for (;;) {
        if (sub.gone) return;
        if (sub.lagged > 0 && sub.onLagged) {
          const dropped = sub.lagged;
          sub.lagged = 0;
          try {
            await sub.onLagged(dropped);
          } catch (err) {
            log.warn(
              { err: (err as Error).message, subscriber: sub.name },
              'a subscriber could not be told it lagged',
            );
          }
        }
        // A window delivers everything it gathered; the next arrival starts the next window.
        const take = sub.windowMs > 0 ? sub.queue.size : BATCH;
        const batch: BusEnvelope[] = [];
        for (const [k, m] of sub.queue) {
          if (batch.length >= take) break;
          sub.queue.delete(k);
          batch.push(m);
        }
        if (!batch.length) return;
        for (const m of batch) {
          if (sub.gone) return;
          try {
            const result = sub.handler(m);
            if (thenable(result)) await result;
            sub.counts.delivered += 1;
          } catch (err) {
            sub.counts.failed += 1;
            log.warn(
              { err: (err as Error).message, subscriber: sub.name, topic: m.topic },
              'a subscriber failed',
            );
          }
        }
        if (sub.windowMs > 0) return;
        if (sub.queue.size) await nextTurn();
      }
    } finally {
      sub.running = false;
      if (!sub.gone && sub.queue.size) this.schedule(sub);
    }
  }

  /* ---- reading the bus ---- */

  head(): number {
    return this.seq;
  }

  floor(): number {
    return this.floorSeq;
  }

  stats(): ListenerStats[] {
    return [...this.subs.values()].map((s) => this.statsOf(s));
  }

  private statsOf(sub: Sub): ListenerStats {
    return { name: sub.name, reach: sub.reach, hidden: sub.hidden, queued: sub.queue.size, ...sub.counts };
  }

  async idle(opts: { except?: readonly string[]; timeoutMs?: number } = {}): Promise<void> {
    await this.stamping;
    const deadline = Date.now() + (opts.timeoutMs ?? 5_000);
    while (Date.now() < deadline) {
      const watched = [...this.subs.values()].filter((s) => !opts.except?.includes(s.name));
      if (!watched.some((s) => s.running || s.turn || s.timer || s.queue.size)) return;
      // A window waits for its timer; anything else for the next turn.
      if (watched.some((s) => s.timer)) await new Promise<void>((resolve) => setTimeout(resolve, 1));
      else await nextTurn();
    }
  }
}

/* ---- across processes -------------------------------------------------------- */

/** The wire form of a message sent through NOTIFY: an envelope the receiver numbers and stamps itself. */
const WireEnvelope = BusEnvelope.omit({ seq: true, at: true, privacy: true });
type Wire = z.infer<typeof WireEnvelope>;

/**
 * Postgres-backed: events from Knowledge arrive here too. A topic that only Core publishes is
 * delivered in-process (nothing else listens); a topic another service publishes goes through
 * NOTIFY ancile_events, so every process sees one order.
 */
export class PgEventBus extends MemoryEventBus {
  private constructor(
    private readonly sql: Sql,
    opts: BusOptions,
  ) {
    super(opts);
  }

  static async start(sql: Sql, opts: BusOptions = {}): Promise<PgEventBus> {
    const bus = new PgEventBus(sql, opts);
    await sql.listen(CHANNEL, (payload) => bus.received(payload));
    return bus;
  }

  protected override async route(message: Unstamped, def: Topic<unknown>): Promise<void> {
    if (!def.publishers.some((p) => p === 'knowledge' || p === 'controller'))
      return super.route(message, def);
    const { at: _at, ...wire } = message;
    const payload = JSON.stringify(wire satisfies Wire);
    if (Buffer.byteLength(payload) > NOTIFY_LIMIT)
      throw new AncileError({
        code: 'bus.too_large',
        title: `A ${message.topic} message was too large to send`,
        hint: 'Send ids, numbers and short labels, and let the reader ask for the content. The limit is 8 KB.',
        status: 500,
        errorClass: 'bug',
        context: { topic: message.topic, bytes: Buffer.byteLength(payload) },
      });
    await this.sql.notify(CHANNEL, payload);
  }

  /** A NOTIFY arrived: a bus message, or today's flat event from a service that has not moved yet. */
  private received(raw: string): void {
    try {
      const data: unknown = JSON.parse(raw);
      const flat = readFlat(data);
      const message: Unstamped = flat ? this.fromFlat(flat.topic, flat.payload) : this.fromWire(data as Wire);
      void this.stampAndAccept(message).catch((err: unknown) =>
        log.warn({ err: (err as Error).message }, 'dropped an event that could not be delivered'),
      );
    } catch (err) {
      log.warn({ err: whyBad(err) }, 'dropped malformed event');
    }
  }

  private fromFlat(topic: string, payload: unknown): Unstamped {
    const def = topicOf(topic, this.registry);
    const from = def.publishers.find((p) => p === 'knowledge' || p === 'controller' || p === 'core');
    return {
      ...this.build(topic, payload, { principal: `service:${from ?? 'core'}` as BusPrincipal }),
    };
  }

  private fromWire(raw: Wire): Unstamped {
    const wire = WireEnvelope.parse(raw);
    const def = topicOf(wire.topic, this.registry);
    const payload = readPayload(def, wire.v, wire.payload);
    assertPayloadSize(wire.topic, payload);
    // Whatever privacy the sender wrote is not read: the bus works it out from the scope.
    // Nor is its scope: what the topic says about the payload counts too.
    return { ...wire, v: def.v, payload, scope: { ...wire.scope, ...(def.scope?.(payload as never) ?? {}) } };
  }
}
