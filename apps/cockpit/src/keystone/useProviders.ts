/**
 * ------------------------------------------------------------------
 *  Title    |  Keystone: the providers, as a hook
 *  Ref      |  K2a · runner.ts
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Ask the providers for the query in view (each after its
 *           |  own quiet moment) and draw each answer as it lands.
 *  How      |  A new query (or scope, or filter) stops the last run:
 *           |  answers still on their way for it are dropped. Reports
 *           |  are kept per provider; `pending` is true while any is
 *           |  still out, and `slow` names the ones that missed their
 *           |  deadline, for the bar's status line, whose "Try again"
 *           |  is `retry`.
 * ------------------------------------------------------------------
 */

import { useCallback, useEffect, useMemo, useState } from 'react';
import { eligible, type ProviderReport, runProviders } from './runner';
import type { KItem, Provider, ProviderCtx, Scope } from './types';

export interface ProviderResults {
  items: KItem[];
  pending: boolean;
  /** Labels of the providers that missed their deadline. */
  slow: string[];
  /** Core is away and was not asked. */
  away: boolean;
  /** Ask every provider again for the same query ("Try again" on the line that names the slow ones). */
  retry: () => void;
}

export function useProviders(
  providers: readonly Provider[],
  query: string,
  scope: Scope,
  ctx: ProviderCtx,
  opts: { enabled: boolean; coreAway: boolean },
): ProviderResults {
  const [reports, setReports] = useState<Record<string, ProviderReport>>({});
  // A bump asks again without touching what is on screen: answers stay until each is replaced.
  const [again, setAgain] = useState(0);
  const retry = useCallback(() => setAgain((n) => n + 1), []);
  // The context changes identity every render; what it says is what matters.
  const ctxKey = JSON.stringify(ctx);
  // A new scope starts clean; a new query keeps the last answers on screen until each is replaced,
  // so rows do not blink between keys (the ranker drops any that no longer match).
  // biome-ignore lint/correctness/useExhaustiveDependencies: a change of scope or of being open is the reason
  useEffect(() => setReports({}), [scope, opts.enabled]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: ctxKey stands for ctx
  useEffect(() => {
    if (!opts.enabled) return;
    // Providers this query no longer asks (too short now) take their rows away.
    const asked = new Set(providers.filter((p) => eligible(p, query, scope)).map((p) => p.id));
    setReports((prev) => Object.fromEntries(Object.entries(prev).filter(([id]) => asked.has(id))));
    return runProviders(providers, query, { scope, ctx, coreAway: opts.coreAway }, (r) =>
      setReports((prev) => ({
        ...prev,
        [r.id]: r.state === 'waiting' ? { ...r, items: prev[r.id]?.items ?? [] } : r,
      })),
    );
  }, [providers, query, scope, ctxKey, opts.enabled, opts.coreAway, again]);

  return useMemo(() => {
    const list = Object.values(reports);
    return {
      items: list.flatMap((r) => r.items),
      pending: list.some((r) => r.state === 'waiting'),
      slow: list.filter((r) => r.state === 'late').map((r) => r.label),
      away: list.some((r) => r.state === 'away'),
      retry,
    };
  }, [reports, retry]);
}
