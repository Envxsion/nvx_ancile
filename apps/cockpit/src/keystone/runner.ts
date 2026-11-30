/**
 * ------------------------------------------------------------------
 *  Title    |  Keystone: providers with deadlines
 *  Ref      |  K2a · K2a §1 ("each source is a provider with a
 *           |  budget and a deadline")
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Ask every source at once and draw each answer as it
 *           |  arrives, so a slow one never holds the others back and
 *           |  the first useful row is drawn at once.
 *  How      |  `runProviders` starts every provider that answers in
 *           |  this scope (and has enough characters to go on) and
 *           |  races each against its own deadline. A synchronous one
 *           |  answers before the function returns. An answer past
 *           |  its deadline is dropped for this query and reported as
 *           |  late; one that fails is reported as failed. Each answer
 *           |  is cut to the provider's budget. Calling `stop` drops
 *           |  everything still on its way (a newer query took over).
 *  Note     |  The fetches themselves are not cancelled (lib/api.ts
 *           |  has no signal); their answers are simply not used.
 * ------------------------------------------------------------------
 */

import type { KItem, Provider, ProviderCtx, Scope } from './types';

export type ProviderState = 'waiting' | 'done' | 'late' | 'failed' | 'away';

export interface ProviderReport {
  id: string;
  label: string;
  state: ProviderState;
  items: KItem[];
  /** Milliseconds it took, when it answered. */
  ms?: number;
}

export interface RunOpts {
  scope: Scope;
  ctx: ProviderCtx;
  /** Core is away: providers that ask it report `away` without being asked. */
  coreAway?: boolean;
  now?: () => number;
}

/** Whether this provider is asked for this query in this scope. */
export function eligible(p: Provider, query: string, scope: Scope): boolean {
  if (!p.scopes.includes(scope)) return false;
  const min = p.minChars ?? 2;
  if (!query.trim()) return !!p.listsIn?.includes(scope);
  return query.trim().length >= min;
}

/**
 * Start the providers. `onReport` is called once per provider with its final state (and once
 * with `waiting` for the ones that are asynchronous). Returns `stop`.
 */
export function runProviders(
  providers: readonly Provider[],
  query: string,
  opts: RunOpts,
  onReport: (r: ProviderReport) => void,
): () => void {
  let live = true;
  const timers: ReturnType<typeof setTimeout>[] = [];
  const now = opts.now ?? (() => Date.now());
  const start = (p: Provider) => {
    const started = now();
    let settled = false;
    const finish = (r: Omit<ProviderReport, 'id' | 'label'>) => {
      if (settled || !live) return;
      settled = true;
      onReport({ id: p.id, label: p.label, ...r });
    };
    let out: Promise<KItem[]> | KItem[];
    try {
      out = p.search(query, opts.ctx);
    } catch {
      finish({ state: 'failed', items: [] });
      return;
    }
    if (Array.isArray(out)) {
      finish({ state: 'done', items: out.slice(0, p.budget), ms: 0 });
      return;
    }
    onReport({ id: p.id, label: p.label, state: 'waiting', items: [] });
    timers.push(setTimeout(() => finish({ state: 'late', items: [] }), p.deadlineMs));
    out.then(
      (items) => finish({ state: 'done', items: items.slice(0, p.budget), ms: now() - started }),
      () => finish({ state: 'failed', items: [] }),
    );
  };
  for (const p of providers) {
    if (!eligible(p, query, opts.scope)) continue;
    if (p.core && opts.coreAway) {
      onReport({ id: p.id, label: p.label, state: 'away', items: [] });
      continue;
    }
    const quiet = p.quietMs ?? 0;
    if (quiet > 0) {
      onReport({ id: p.id, label: p.label, state: 'waiting', items: [] });
      timers.push(setTimeout(() => live && start(p), quiet));
    } else start(p);
  }
  return () => {
    live = false;
    for (const t of timers) clearTimeout(t);
  };
}
