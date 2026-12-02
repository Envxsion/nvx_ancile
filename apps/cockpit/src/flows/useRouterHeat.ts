/**
 * ------------------------------------------------------------------
 *  Title    |  The flow editor: how often each router sent a message
 *           |  each way
 *  Ref      |  LF1 · moved out of FlowEditor.tsx unchanged · DESIGN.md
 *           |  §16.6
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Read the recent decisions of every router and rule in a
 *           |  flow and work out, for each way out, the share of
 *           |  messages it took and how sure the router was.
 *  How      |  One query per router, kept for a minute; the share is
 *           |  counted over the last hundred decisions. The result is
 *           |  keyed by router and route name, for the edge to colour
 *           |  itself with.
 *  Note     |  A Core that cannot answer leaves the map empty; the
 *           |  edges draw without heat.
 * ------------------------------------------------------------------
 */

import { useQueries } from '@tanstack/react-query';
import { useMemo } from 'react';
import { api } from '../lib/api';
import { flowKeys } from './api';
import type { useEditor } from './store';

export function useRouterHeat(
  flowId: string,
  nodes: ReturnType<typeof useEditor.getState>['graph']['nodes'],
) {
  // Router heat: recent decisions per router node.
  const routers = nodes.filter((n) => n.kind === 'router' || n.kind === 'rule').map((n) => n.id);
  const decisions = useQueries({
    queries: routers.map((node) => ({
      queryKey: flowKeys.decisions(flowId, node),
      queryFn: () =>
        api.get<
          | { items: { chose: string[]; confidence: number | null }[] }
          | { chose: string[]; confidence: number | null }[]
        >(`/flows/${flowId}/decisions?node=${node}&limit=100`),
      retry: false,
      staleTime: 60_000,
    })),
  });
  // biome-ignore lint/correctness/useExhaustiveDependencies: recompute when decisions arrive
  const heat = useMemo(() => {
    const out = new Map<string, { share: number; confidence: number | null; n: number }>();
    routers.forEach((node, i) => {
      const raw = decisions[i]?.data;
      const list = raw ? (Array.isArray(raw) ? raw : raw.items) : [];
      if (!list.length) return;
      const counts = new Map<string, { n: number; conf: number; c: number }>();
      for (const d of list)
        for (const r of d.chose) {
          const c = counts.get(r) ?? { n: 0, conf: 0, c: 0 };
          c.n++;
          if (d.confidence != null) {
            c.conf += d.confidence;
            c.c++;
          }
          counts.set(r, c);
        }
      for (const [r, c] of counts)
        out.set(`${node}:${r}`, {
          share: c.n / list.length,
          confidence: c.c ? c.conf / c.c : null,
          n: list.length,
        });
    });
    return out;
  }, [decisions.map((d) => d.dataUpdatedAt).join(','), routers.join(',')]);
  return heat;
}
