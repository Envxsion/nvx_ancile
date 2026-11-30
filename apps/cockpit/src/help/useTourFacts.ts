/**
 * ------------------------------------------------------------------
 *  Title    |  Gathering the tour facts
 *  Ref      |  H4 (spec W1-H4) section 2
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Read what tourFacts.ts asks about from the app: the
 *           |  lists the Cockpit already holds, the palette, the
 *           |  private notebook open, the edition and the runtime.
 *  How      |  One hook, used by the engine and the offer watcher.
 *           |  It asks for nothing new from Core except the licence
 *           |  details, under the key the edition mark already uses.
 * ------------------------------------------------------------------
 */

import { dndActive } from '@nvx/contracts/dnd';
import { useQuery } from '@tanstack/react-query';
import { api } from '../lib/api';
import { useApprovals, useModels, useNotebooks, useThreads } from '../lib/data';
import { useRuns } from '../lib/run';
import { isDesktop } from '../lib/runtime';
import { usePrivateOpen } from '../settings/privateOpen';
import { usePrefs } from '../state/prefs';
import { useUi } from '../state/ui';
import { useHelp } from './store';
import { NO_FACTS, type TourFacts } from './tourFacts';

interface Licence {
  features?: { id: string; unlocked: boolean }[];
}

export function useTourFacts(): TourFacts {
  const models = useModels();
  const nb = useNotebooks();
  const th = useThreads();
  const licence = useQuery({
    queryKey: ['license', 'details'],
    queryFn: () => api.get<Licence>('/license/details'),
    staleTime: 30_000,
    retry: false,
  });
  const approvals = useApprovals();
  const experience = useHelp((s) => s.experience);
  const priv = usePrivateOpen((s) => s.open);
  const paletteOpen = useUi((s) => s.paletteOpen);
  const paletteScope = useUi((s) => s.paletteScope);
  const settled = (q: { data: unknown; isError: boolean }) => q.data !== undefined || q.isError;
  return {
    ...NO_FACTS,
    ready: settled(models) && settled(nb) && settled(th),
    experience,
    pro: licence.data?.features?.some((f) => f.unlocked) ?? false,
    desktop: isDesktop(),
    privateOpen: priv,
    approvals: approvals.data?.length ?? 0,
    models: models.data?.length ?? 0,
    notebooks: nb.data?.filter((n) => !n.archived).length ?? 0,
    threads: th.data?.length ?? 0,
    paletteOpen,
    paletteScope,
  };
}

/** Everything that holds an offer back, read now (outside React, from a timer). */
export function offerGates(): { runActive: boolean; focus: boolean; dnd: boolean; hintsOff: boolean } {
  const runActive = Object.values(useRuns.getState().turns).some((t) => !t.done);
  const p = usePrefs.getState().prefs;
  return {
    runActive,
    focus: useUi.getState().focusMode,
    dnd: dndActive(p.notifications.dnd),
    hintsOff: !p.advanced.hints,
  };
}
