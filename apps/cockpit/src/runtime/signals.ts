/**
 * ------------------------------------------------------------------
 *  Title    |  The UI signal bus
 *  Ref      |  UR2 · DESIGN §13.10
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Features say what is happening (an agent is working,
 *           |  spend is rising, a private notebook is in view) and the
 *           |  interface subscribes. Nothing is a badge stuck on
 *           |  afterwards.
 *  How      |  emit(topic, payload), subscribe(topic, fn) and the hook
 *           |  useSignal(topic) (its latest payload). Topics are the
 *           |  SIGNAL_TOPICS in contracts/src/bus.ts, typed and checked
 *           |  against their schema. Only the Cockpit's own modules
 *           |  emit an Ancile topic; an extension emits only under
 *           |  its own namespace, `ext.<its name>.<topic>`.
 *  Note     |  A payload carries ids, numbers and short labels, never
 *           |  content or a secret. A private signal (the `privacy`
 *           |  topic, or any emitted while the `privacy` signal says a
 *           |  private notebook is in view) reaches only subscribers
 *           |  inside the window: `tap`,
 *           |  the one door out (devtools, extensions), never sees it.
 * ------------------------------------------------------------------
 */

import {
  assertPayloadSize,
  type BusPrivacy,
  isSignal,
  SIGNAL_TOPICS,
  type SignalName,
  type SignalPayload,
} from '@nvx/contracts/bus';
import { AncileError } from '@nvx/contracts/errors';
import { useSyncExternalStore } from 'react';

/** Who is emitting: a Cockpit module, or an extension by its name (which is its namespace). */
export type Emitter = 'cockpit' | { extension: string };

export interface SignalMessage<T = unknown> {
  topic: string;
  payload: T;
  /** The stamp: private signals stay in the window. */
  privacy: BusPrivacy;
  /** Who sent it. */
  from: 'cockpit' | `extension:${string}`;
  at: number;
}

export interface EmitOptions {
  from?: Emitter;
  /** A private notebook is in view: the signal is stamped private whatever its topic says. */
  private?: boolean;
  at?: number;
}

type Listener = (m: SignalMessage) => void;

const EXT_TOPIC = /^ext\.([a-z0-9][a-z0-9-]*)\.([a-z0-9]+(?:[.-][a-z0-9]+)*)$/;

const listeners = new Map<string, Set<Listener>>();
const taps = new Set<Listener>();
const latest = new Map<string, SignalMessage>();

const refused = (code: string, title: string, hint: string, context: Record<string, unknown>) =>
  new AncileError({ code, title, hint, status: 400, errorClass: 'bug', context });

/** Is this an NVX Ancile signal (one an extension may not send)? */
export function isAncileTopic(topic: string): topic is SignalName {
  return isSignal(topic);
}

/** Send a signal. Throws an AncileError for a topic that is not yours, not declared, or not valid. */
export function emit<N extends SignalName>(topic: N, payload: SignalPayload<N>, opts?: EmitOptions): void;
export function emit(topic: string, payload: unknown, opts?: EmitOptions): void;
export function emit(topic: string, payload: unknown, opts: EmitOptions = {}): void {
  const from = opts.from ?? 'cockpit';
  // While a private notebook is in view, whatever is said stays in the window.
  const inPrivate = (latest.get('privacy')?.payload as { private?: boolean } | undefined)?.private === true;
  let privacy: BusPrivacy = opts.private || inPrivate ? 'private' : 'standard';
  let checked = payload;

  if (isSignal(topic)) {
    if (from !== 'cockpit')
      throw refused(
        'signal.not_yours',
        `${topic} is an NVX Ancile signal, and ${from.extension} cannot send it`,
        `An extension sends its own signals, named ext.${from.extension}.<topic>.`,
        { topic, extension: from.extension },
      );
    const def = SIGNAL_TOPICS[topic];
    const parsed = def.schema.safeParse(payload);
    if (!parsed.success)
      throw refused(
        'signal.payload_invalid',
        `A ${topic} signal did not match its schema`,
        'Send what the topic declares in packages/contracts/src/bus.ts: ids, numbers and short labels.',
        { topic, issues: parsed.error.issues.slice(0, 3).map((i) => i.path.join('.') || '(root)') },
      );
    checked = parsed.data;
    if (def.stamp === 'private') privacy = 'private';
  } else {
    const m = EXT_TOPIC.exec(topic);
    if (from === 'cockpit' || !m || m[1] !== from.extension)
      throw refused(
        'signal.undeclared',
        `There is no signal called ${topic}`,
        from === 'cockpit'
          ? 'Declare the signal in packages/contracts/src/bus.ts before emitting it.'
          : `An extension may only send signals under its own name: ext.${from.extension}.<topic>.`,
        { topic },
      );
    // An extension's payload is never trusted to be small or flat.
    assertPayloadSize(topic, payload);
    // Its signals are its own business and may be shown to anything the person allowed to watch; the window
    // never lowers a stamp, and an extension signal in a private notebook stays inside.
  }

  const message: SignalMessage = {
    topic,
    payload: checked,
    privacy,
    from: from === 'cockpit' ? 'cockpit' : `extension:${from.extension}`,
    at: opts.at ?? Date.now(),
  };
  latest.set(topic, message);
  for (const fn of listeners.get(topic) ?? []) fn(message);
  // The one door out of the window: private signals never pass it.
  if (privacy !== 'private') for (const fn of taps) fn(message);
}

/** Be told of every signal on a topic. Returns the way to stop. */
export function subscribe<N extends SignalName>(
  topic: N,
  fn: (m: SignalMessage<SignalPayload<N>>) => void,
): () => void;
export function subscribe(topic: string, fn: Listener): () => void;
export function subscribe(topic: string, fn: Listener): () => void {
  let set = listeners.get(topic);
  if (!set) {
    set = new Set();
    listeners.set(topic, set);
  }
  set.add(fn);
  return () => {
    set?.delete(fn);
  };
}

/**
 * Everything that may leave the window: standard signals only. Devtools and extensions that were allowed to
 * watch read from here; a private signal is never delivered to a tap.
 */
export function tap(fn: Listener): () => void {
  taps.add(fn);
  return () => {
    taps.delete(fn);
  };
}

/** The last message on a topic, or undefined before the first. */
export function lastSignal<N extends SignalName>(topic: N): SignalMessage<SignalPayload<N>> | undefined;
export function lastSignal(topic: string): SignalMessage | undefined;
export function lastSignal(topic: string): SignalMessage | undefined {
  return latest.get(topic);
}

/** The latest payload on a topic, live: the component draws again when a new one arrives. */
export function useSignal<N extends SignalName>(topic: N): SignalPayload<N> | undefined {
  const message = useSyncExternalStore(
    (notify) => subscribe(topic, notify),
    () => latest.get(topic),
    () => undefined,
  );
  return message?.payload as SignalPayload<N> | undefined;
}

/** Test and reload use: forget every listener and the latest values. */
export function resetSignals(): void {
  listeners.clear();
  taps.clear();
  latest.clear();
}
