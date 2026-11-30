/**
 * ------------------------------------------------------------------
 *  Title    |  Keystone: the row that draws Ancile's own data
 *  Ref      |  K4 · DI3c · spec DI3 §6.1 (rung 1)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  When what is typed names one of NVX Ancile's own views
 *           |  ("spend by model this week", "my runs today"), offer to
 *           |  draw it, and say before Enter that no model is asked.
 *  How      |  Core lists the views it can draw (GET /keystone/views);
 *           |  the same matcher Core answers with reads them here, so
 *           |  what the row promises is what Enter does. The list is
 *           |  read once while the bar is open and kept for a few
 *           |  minutes; with no Core (sample data) or no views there is
 *           |  no row. Choosing the row asks Core the same question the
 *           |  Answer row does, and Core draws the surface.
 *  Note     |  The row is quiet: its title is what will be drawn, its
 *           |  meta says where from and that nothing is asked of a
 *           |  model. Nothing is sent until Enter.
 * ------------------------------------------------------------------
 */

import { type KeystoneViewDecl, KeystoneViewList, matchView } from '@nvx/contracts';
import { useQuery } from '@tanstack/react-query';
import { api } from '../lib/api';
import { useUi } from '../state/ui';
import { setViewWords } from './grammar';
import type { KItem } from './types';

export const viewKeys = { list: ['keystone', 'views'] as const };

/** The views Core can draw with no model. Read once when the bar mounts, so they are known before the first key is
 * typed (one small read, none at rest after); never with sample data; empty until read, and when Core has none or
 * cannot be reached. */
export function useViewDecls(): readonly KeystoneViewDecl[] {
  const demo = useUi((s) => s.demo);
  const q = useQuery({
    queryKey: viewKeys.list,
    enabled: !demo,
    retry: false,
    staleTime: 5 * 60_000,
    queryFn: async () => {
      try {
        const views = (await api.get('/keystone/views', KeystoneViewList)).views;
        // The grammar leaves these words alone: they are drawn from Core's data, not read as a find ("runs today").
        setViewWords(views.length ? (text) => matchView(text, views) !== null : null);
        return views;
      } catch (err) {
        setViewWords(null);
        throw err;
      }
    },
  });
  return q.data ?? [];
}

/** The row that draws a view, or null when what is typed does not name one. Never throws. */
export function viewRow(
  query: string,
  decls: readonly KeystoneViewDecl[],
  start: (question: string) => void,
  now: Date = new Date(),
): KItem | null {
  const m = decls.length ? matchView(query, decls, now) : null;
  if (!m) return null;
  const from = decls.find((d) => d.id === m.id)?.from;
  return {
    key: 'ask view',
    section: 'answer',
    title: m.label,
    icon: 'pulse',
    fixed: true,
    stays: true,
    meta: `Drawn from ${from ?? 'NVX Ancile’s own data'}. No model asked`,
    run: () => start(query.trim()),
  };
}
