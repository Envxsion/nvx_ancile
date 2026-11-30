/**
 * ------------------------------------------------------------------
 *  Title    |  The attention arbiter
 *  Ref      |  UR2 · DESIGN §13.10
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Every view has one bold move. Each glow, badge, motion,
 *           |  toast and motif claims attention with a class, and the
 *           |  arbiter says what it gets: granted, waiting, merged into
 *           |  the bar, moved to the bar's instrument, or gathered.
 *           |  However many features and extensions there are, one bold
 *           |  move per view stays true by construction.
 *  How      |  claim({ id, class, kind, view, mergeKey?, text?, ttl? })
 *           |  returns a live grant that updates as the view changes;
 *           |  release(id); useClaim(...) in a component. Classes in
 *           |  order: safety, waiting on you, live work, value, pride,
 *           |  other. The grant of a view is worked out from the set
 *           |  of its claims, so the order they arrive in never matters.
 *           |  The rules, as built:
 *           |  1 Safety is always granted, on layer 5, never covered. A
 *           |    safety claim of a bold kind holds the view's bold move.
 *           |  2 At most one bold move (glow, motion, toast) is granted
 *           |    in a view. The rest wait in class order; toasts share
 *           |    one move, the stack, so a stack is not a queue.
 *           |  3 Live work with the same mergeKey merges into one line
 *           |    in the bar ("3 agents working"), and takes no move.
 *           |  4 Value moves to the bar's instrument.
 *           |  5 Pride waits until nothing safety, waiting or live is in
 *           |    the view.
 *           |  6 Other is gathered in the bar (a bold one is granted
 *           |    only when nothing else holds the move). A motif at rest
 *           |    is counted like any claim; one motif per view.
 *           |  7 An extension claims live work at most: a higher class
 *           |    is lowered, logged and kept in the ledger.
 *           |  8 Under Reduced motion or Performance a motion claim is
 *           |    granted as its still form.
 *  Note     |  The ledger keeps the last 200 claims and what happened
 *           |  to each (the gallery draws it). Nothing here draws.
 * ------------------------------------------------------------------
 */

import type { AttentionClass, AttentionKind } from '@nvx/contracts/design-contract';
import { useCallback, useLayoutEffect, useRef, useSyncExternalStore } from 'react';
import { devWarn } from './safe';
import type { Emitter } from './signals';

export type { AttentionClass, AttentionKind };

export const BOLD_KINDS: readonly AttentionKind[] = ['motion', 'glow', 'toast'];
export const isBold = (k: AttentionKind): boolean => BOLD_KINDS.includes(k);
/** The classes in the order they are granted. A copy of ATTENTION_CLASSES (design-contract.ts), so the entry does not carry the contract schema; a test holds them equal. */
export const CLASS_ORDER: readonly AttentionClass[] = [
  'safety',
  'waiting',
  'live',
  'value',
  'pride',
  'other',
];
const RANK = Object.fromEntries(CLASS_ORDER.map((c, i) => [c, i])) as Record<AttentionClass, number>;

export const LEDGER_MAX = 200;

export type GrantState = 'granted' | 'waiting' | 'merged' | 'moved-to-bar' | 'gathered';

export interface Claim {
  id: string;
  class: AttentionClass;
  kind: AttentionKind;
  /** The screen the claim is about: one budget per view. */
  view: string;
  /** Live work with the same key merges into one line in the bar. */
  mergeKey?: string;
  /** Words for the bar, the ledger and a screen reader: "agent working". */
  text?: string;
  /** The plural of `text` for a merged line: "agents working". */
  plural?: string;
  /** How many this claim speaks for (3 agents). Default 1. */
  count?: number;
  /** The visible form, for the ledger: "the gate", "amber notch, one pulse". */
  how?: string;
  /** Milliseconds the claim lasts before it lets go of itself. */
  ttl?: number;
  /** Cockpit modules by default; an extension names itself and is held to live work. */
  from?: Emitter;
}

export interface Grant {
  id: string;
  state: GrantState;
  /** A motion claim granted in its still form (Reduced motion or Performance). */
  still: boolean;
  /** Safety draws on layer 5 and is never covered. */
  layer?: 5;
  /** What happened, in the words the ledger shows. */
  what: string;
  /** The class it was judged under (lowered for an extension). */
  class: AttentionClass;
}

export interface LedgerEntry {
  seq: number;
  at: number;
  id: string;
  text: string;
  class: AttentionClass;
  kind: AttentionKind;
  view: string;
  state: GrantState | 'released' | 'expired';
  what: string;
  /** The class the claimant asked for, when it was lowered. */
  loweredFrom?: AttentionClass;
}

export interface BarLine {
  mergeKey: string;
  count: number;
  text: string;
}
export interface BarItem {
  id: string;
  text: string;
}
export interface Bar {
  merged: BarLine[];
  instruments: BarItem[];
  gathered: BarItem[];
}

export interface LiveGrant {
  readonly id: string;
  readonly state: GrantState | undefined;
  get(): Grant | undefined;
  subscribe(fn: () => void): () => void;
  release(): void;
}

export interface ArbiterOptions {
  now?: () => number;
  /** True under Reduced motion or Performance. */
  still?: () => boolean;
  /** Called with one JSON line when an extension's claim is lowered. */
  log?: (line: string) => void;
}

interface Active {
  claim: Claim;
  /** The class it is judged under. */
  cls: AttentionClass;
  loweredFrom?: AttentionClass;
  seq: number;
  timer?: ReturnType<typeof setTimeout>;
}

const extensionName = (c: Claim): string | undefined =>
  c.from && c.from !== 'cockpit' ? c.from.extension : undefined;

const describe = (a: Active, state: GrantState, still: boolean): string => {
  const how = a.claim.how;
  switch (state) {
    case 'granted':
      if (a.claim.kind === 'motif') return 'Counted like any other claim';
      return `Granted${how ? `: ${how}` : ''}${still ? ' (still form)' : ''}`;
    case 'merged':
      return 'Merged into one line in the bar';
    case 'moved-to-bar':
      return "Moved to the bar's instrument";
    case 'gathered':
      return 'Gathered in the bar';
    case 'waiting':
      return a.cls === 'pride' ? 'Waits until the view is idle' : 'Waits: another claim holds the bold move';
  }
};

/** What every claim in one view gets. A pure function of the set, so arrival order never matters. */
export function resolveView(active: readonly Active[], still: boolean): Map<string, Grant> {
  const sorted = [...active].sort((a, b) => RANK[a.cls] - RANK[b.cls] || a.seq - b.seq);
  const out = new Map<string, Grant>();
  const busy = sorted.some((a) => a.cls === 'safety' || a.cls === 'waiting' || a.cls === 'live');
  let holder: Active | undefined;
  let motif = false;

  const put = (a: Active, state: GrantState, extra: Partial<Grant> = {}) => {
    const isStill = state === 'granted' && a.claim.kind === 'motion' && still;
    out.set(a.claim.id, {
      id: a.claim.id,
      state,
      still: isStill,
      what: describe(a, state, isStill),
      class: a.cls,
      ...(a.cls === 'safety' ? { layer: 5 as const } : {}),
      ...extra,
    });
  };

  for (const a of sorted) {
    const { kind } = a.claim;
    if (a.cls === 'safety') {
      put(a, 'granted');
      if (isBold(kind)) holder ??= a;
      continue;
    }
    if (a.cls === 'live' && a.claim.mergeKey) {
      put(a, 'merged');
      continue;
    }
    if (a.cls === 'value') {
      put(a, 'moved-to-bar');
      continue;
    }
    const lowerRest = a.cls === 'other' ? 'gathered' : 'waiting';
    if (a.cls === 'pride' && busy) {
      put(a, 'waiting');
      continue;
    }
    if (isBold(kind)) {
      // A toast joins a stack of toasts: the stack is the one move.
      if (!holder || (holder.claim.kind === 'toast' && kind === 'toast')) {
        holder ??= a;
        put(a, 'granted');
      } else put(a, lowerRest);
      continue;
    }
    if (kind === 'motif') {
      if (motif) put(a, 'waiting');
      else {
        motif = true;
        put(a, 'granted');
      }
      continue;
    }
    // A badge: it takes no move. Other badges are gathered into the bar.
    put(a, a.cls === 'other' ? 'gathered' : 'granted');
  }
  return out;
}

const textOf = (c: Claim) => c.text ?? c.id;

export function createArbiter(opts: ArbiterOptions = {}) {
  const now = opts.now ?? (() => Date.now());
  const isStill = opts.still ?? (() => false);
  const log = opts.log ?? ((line: string) => console.debug(line));

  const claims = new Map<string, Active>();
  let grants = new Map<string, Grant>();
  const ledger: LedgerEntry[] = [];
  const listeners = new Set<() => void>();
  let seq = 0;
  let ledgerSeq = 0;
  let version = 0;
  /** Cached bars, by view ("*" for all), valid for one version. */
  const barCache = new Map<string, { v: number; bar: Bar }>();

  const record = (a: Active, state: LedgerEntry['state'], what: string) => {
    ledger.push({
      seq: ++ledgerSeq,
      at: now(),
      id: a.claim.id,
      text: textOf(a.claim),
      class: a.cls,
      kind: a.claim.kind,
      view: a.claim.view,
      state,
      what,
      ...(a.loweredFrom ? { loweredFrom: a.loweredFrom } : {}),
    });
    if (ledger.length > LEDGER_MAX) ledger.splice(0, ledger.length - LEDGER_MAX);
  };

  const sameGrant = (a: Grant | undefined, b: Grant) =>
    !!a && a.state === b.state && a.still === b.still && a.class === b.class;

  /** Work out every view again, note what changed, tell the listeners. */
  function settle(notify = true): void {
    const byView = new Map<string, Active[]>();
    for (const a of claims.values()) {
      const list = byView.get(a.claim.view);
      if (list) list.push(a);
      else byView.set(a.claim.view, [a]);
    }
    const next = new Map<string, Grant>();
    for (const list of byView.values()) for (const [id, g] of resolveView(list, isStill())) next.set(id, g);
    const merged = new Map<string, Grant>();
    for (const [id, g] of next) {
      const before = grants.get(id);
      if (sameGrant(before, g) && before) {
        merged.set(id, before);
        continue;
      }
      merged.set(id, g);
      const a = claims.get(id);
      if (a) record(a, g.state, g.what);
    }
    grants = merged;
    version += 1;
    if (notify) for (const fn of [...listeners]) fn();
  }

  function build(c: Claim): Active {
    const previous = claims.get(c.id);
    let cls = c.class;
    let loweredFrom: AttentionClass | undefined;
    const ext = extensionName(c);
    // Extensions claim live work at most (safety and waiting on you belong to NVX Ancile).
    if (ext && RANK[cls] < RANK.live) {
      loweredFrom = cls;
      cls = 'live';
      log(
        JSON.stringify({
          level: 'warn',
          msg: 'attention.claim_lowered',
          extension: ext,
          claim: c.id,
          asked: loweredFrom,
          granted_as: cls,
        }),
      );
    }
    if (previous?.timer) clearTimeout(previous.timer);
    const a: Active = { claim: c, cls, seq: previous?.seq ?? ++seq, ...(loweredFrom ? { loweredFrom } : {}) };
    if (c.ttl !== undefined && c.ttl >= 0) a.timer = setTimeout(() => release(c.id, 'expired'), c.ttl);
    return a;
  }

  function handle(id: string): LiveGrant {
    return {
      id,
      get state() {
        return grants.get(id)?.state;
      },
      get: () => grants.get(id),
      subscribe: (fn) => {
        listeners.add(fn);
        return () => {
          listeners.delete(fn);
        };
      },
      release: () => release(id),
    };
  }

  /** Make several claims at once: the view is worked out once, so the ledger shows only what each got. */
  function claimMany(list: readonly Claim[]): LiveGrant[] {
    for (const c of list) claims.set(c.id, build(c));
    settle();
    return list.map((c) => handle(c.id));
  }

  function claim(c: Claim): LiveGrant {
    return claimMany([c])[0] as LiveGrant;
  }

  function release(id: string, why: 'released' | 'expired' = 'released'): void {
    const a = claims.get(id);
    if (!a) return;
    if (a.timer) clearTimeout(a.timer);
    claims.delete(id);
    record(a, why, why === 'expired' ? 'Let go: its time was up' : 'Let go');
    grants.delete(id);
    settle();
  }

  function bar(view?: string): Bar {
    const hit = barCache.get(view ?? '*');
    if (hit && hit.v === version) return hit.bar;
    const merged = new Map<string, { count: number; one: string; many: string }>();
    const instruments: BarItem[] = [];
    const gathered: BarItem[] = [];
    for (const a of [...claims.values()].sort((x, y) => x.seq - y.seq)) {
      if (view && a.claim.view !== view) continue;
      const g = grants.get(a.claim.id);
      if (!g) continue;
      if (g.state === 'merged' && a.claim.mergeKey) {
        const key = a.claim.mergeKey;
        const m = merged.get(key) ?? {
          count: 0,
          one: a.claim.text ?? key,
          many: a.claim.plural ?? a.claim.text ?? key,
        };
        m.count += a.claim.count ?? 1;
        merged.set(key, m);
      } else if (g.state === 'moved-to-bar') instruments.push({ id: a.claim.id, text: textOf(a.claim) });
      else if (g.state === 'gathered') gathered.push({ id: a.claim.id, text: textOf(a.claim) });
    }
    const result: Bar = {
      merged: [...merged].map(([mergeKey, m]) => ({
        mergeKey,
        count: m.count,
        text: `${m.count} ${m.count === 1 ? m.one : m.many}`,
      })),
      instruments,
      gathered,
    };
    barCache.set(view ?? '*', { v: version, bar: result });
    return result;
  }

  return {
    claim,
    claimMany,
    release: (id: string) => release(id),
    grantOf: (id: string) => grants.get(id),
    bar,
    /** The last 200 claims and what happened to each, oldest first. */
    ledger: (): readonly LedgerEntry[] => ledger,
    /** Who holds the view's one bold move, if anyone. */
    boldHolder: (view: string): string | undefined => {
      const live = [...claims.values()]
        .filter(
          (a) => a.claim.view === view && isBold(a.claim.kind) && grants.get(a.claim.id)?.state === 'granted',
        )
        .sort((x, y) => RANK[x.cls] - RANK[y.cls] || x.seq - y.seq);
      return live[0]?.claim.id;
    },
    /** Nothing safety, waiting or live is in the view. */
    idle: (view: string): boolean =>
      ![...claims.values()].some(
        (a) => a.claim.view === view && (a.cls === 'safety' || a.cls === 'waiting' || a.cls === 'live'),
      ),
    /** Work every view out again (the environment changed: Reduced motion, a fidelity step). */
    refresh: () => settle(),
    subscribe: (fn: () => void) => {
      listeners.add(fn);
      return () => {
        listeners.delete(fn);
      };
    },
    version: () => version,
    reset: () => {
      for (const a of claims.values()) if (a.timer) clearTimeout(a.timer);
      claims.clear();
      grants = new Map();
      ledger.length = 0;
      seq = 0;
      ledgerSeq = 0;
      barCache.clear();
      settle();
    },
  };
}

export type Arbiter = ReturnType<typeof createArbiter>;

/* ---- the window's one arbiter ------------------------------------------------- */

let environment: () => boolean = () => false;
/** True once the shell has told the arbiter how to know that motion is still (useAttentionWire). */
let wired = false;
export const arbiter: Arbiter = createArbiter({ still: () => environment() });

/**
 * Without the shell's wire (a gallery cell, the Pro harness, a testbed page) the arbiter still works: the view is
 * "main" and motion is never still. This says so once in development, so a claim that looks wrong there is explained.
 */
const needWire = (who: string): void => {
  if (!wired)
    devWarn(
      'attention.unwired',
      `${who}: the attention arbiter is not wired (useAttentionWire has not run), so the view is "main" and motion is never still.`,
    );
};

/** Tell the arbiter how to know that motion is still (Reduced motion, Performance). Wired by the shell. */
export function setAttentionEnv(still: () => boolean): void {
  wired = true;
  environment = still;
  arbiter.refresh();
}

export const claim = (c: Claim): LiveGrant => arbiter.claim(c);
export const claimMany = (list: readonly Claim[]): LiveGrant[] => arbiter.claimMany(list);
export const release = (id: string): void => arbiter.release(id);

/* ---- the view in front --------------------------------------------------------- */

let view = 'main';
const viewListeners = new Set<() => void>();

/** The screen in front: what a claim with no view of its own is about. The shell sets it from the route. */
export function currentView(): string {
  return view;
}

export function setCurrentView(next: string): void {
  if (next === view) return;
  view = next;
  for (const fn of [...viewListeners]) fn();
}

export function useCurrentView(): string {
  return useSyncExternalStore(
    (n) => {
      viewListeners.add(n);
      return () => {
        viewListeners.delete(n);
      };
    },
    currentView,
    currentView,
  );
}

/* ---- hooks ---------------------------------------------------------------------- */

const subscribeArbiter = (n: () => void) => arbiter.subscribe(n);

/**
 * Hold a claim while a component wants it, and let it go when it does not (pass null) or unmounts.
 * Returns the live grant. A claim with no `view` is about the screen in front when it is made.
 */
export function useClaim(c: (Omit<Claim, 'view'> & { view?: string }) | null): Grant | undefined {
  if (c) needWire('useClaim');
  const front = useCurrentView();
  const full: Claim | null = c ? { ...c, view: c.view ?? front } : null;
  // The claim is a new object every render; what it says is what keeps it.
  const key = full ? JSON.stringify({ ...full, from: full.from ?? 'cockpit' }) : '';
  const latest = useRef(full);
  latest.current = full;

  // biome-ignore lint/correctness/useExhaustiveDependencies: `key` stands for the claim's content
  useLayoutEffect(() => {
    const now = latest.current;
    if (!now) return;
    arbiter.claim(now);
    return () => {
      arbiter.release(now.id);
    };
  }, [key]);

  const id = full?.id;
  const snap = useCallback(() => (id ? arbiter.grantOf(id) : undefined), [id]);
  return useSyncExternalStore(subscribeArbiter, snap, () => undefined);
}

/** The bar's merged lines, instruments and gathered claims, live. */
export function useBar(view?: string): Bar {
  return useSyncExternalStore(
    subscribeArbiter,
    () => arbiter.bar(view),
    () => arbiter.bar(view),
  );
}
