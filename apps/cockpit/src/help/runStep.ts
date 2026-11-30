/**
 * ------------------------------------------------------------------
 *  Title    |  Doing a first step
 *  Ref      |  design note: calm chrome (the start card)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  What pressing a first step does: open the palette
 *           |  scope that does it, or go where its tour can point and
 *           |  start the tour, or open its guide article. Shared by
 *           |  the start card on Home and the list in the guide.
 *  How      |  A step's tour starts where its targets are: the latest
 *           |  notebook thread for citations and branches, a notebook
 *           |  for sources and flows. The tour text loads only now:
 *           |  it is not part of the first download.
 * ------------------------------------------------------------------
 */

import { useNavigate } from '@tanstack/react-router';
import { useNotebooks, useThreads } from '../lib/data';
import { useUi } from '../state/ui';
import type { FirstStep } from './steps';
import { useHelp } from './store';

/** Wait (up to 3 s) for a tour target to render after a route change. */
function whenShown(target: string): Promise<void> {
  return new Promise((resolve) => {
    const started = Date.now();
    const look = () => {
      const el = document.querySelector<HTMLElement>(`[data-tour="${target}"]`);
      if (el) {
        el.scrollIntoView({ block: 'center' });
        resolve();
      } else if (Date.now() - started > 3_000) resolve();
      else setTimeout(look, 100);
    };
    look();
  });
}

/** Do a step: open the palette scope, or go where its tour can point, then start it. */
export function useRunStep() {
  const navigate = useNavigate();
  const threads = useThreads().data ?? [];
  const notebooks = (useNotebooks().data ?? []).filter((n) => !n.archived);
  const openPalette = useUi((s) => s.openPalette);
  const { startTour, stepTour } = useHelp.getState();

  return async (step: FirstStep) => {
    if (step.palette) {
      openPalette(step.palette);
      return;
    }
    if (!step.tour) {
      useUi.getState().setHelp(true, step.article);
      return;
    }
    const notebook = notebooks.find((n) => n.sources > 0) ?? notebooks[0];
    // A thread in a notebook with sources is the likeliest to have citations.
    const withSources = new Set(notebooks.filter((n) => n.sources > 0).map((n) => n.id));
    const groundedThread = threads.find((t) => t.notebookId && withSources.has(t.notebookId)) ?? threads[0];
    if ((step.id === 'cite' || step.id === 'branch') && groundedThread) {
      await navigate({ to: '/t/$threadId', params: { threadId: groundedThread.id } });
    } else if ((step.id === 'source' || step.id === 'flow') && notebook) {
      await navigate({ to: '/n/$notebookId', params: { notebookId: notebook.id } });
    } else if (step.id === 'notebook' && !useUi.getState().railOpen) {
      useUi.getState().toggleRail();
    }
    // With a notebook already there, the notebook tour starts at its sources.
    const first = step.id === 'source' && notebook ? 1 : 0;
    // The tour text loads only now: it is not part of the first download.
    const { TOURS } = await import('./tours');
    const target = TOURS[step.tour]?.steps[first]?.target;
    if (target) await whenShown(target);
    startTour(step.tour);
    if (first) stepTour(first);
  };
}
