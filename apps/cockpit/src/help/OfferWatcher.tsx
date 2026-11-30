/**
 * ------------------------------------------------------------------
 *  Title    |  Offer watcher
 *  Ref      |  H4 (spec W1-H4) section 1 (the balance)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Make an offer when it becomes relevant: a first run, a
 *           |  second notebook, the first private notebook. One
 *           |  quiet notice with one button, at most one an hour.
 *  How      |  When an offer is due (offers.ts) a single timer is set
 *           |  for the moment it may be made: a few seconds from now,
 *           |  or when the hour since the last offer is up. When it
 *           |  fires the rule is asked again with what is true then,
 *           |  so an answer being written, an approval, Focus mode
 *           |  and Do not disturb all hold it back. A made offer is
 *           |  remembered as a seen hint (help store, which Core
 *           |  keeps), so it follows you to another device and never
 *           |  repeats. No timer runs at rest.
 * ------------------------------------------------------------------
 */

import { useEffect, useState } from 'react';
import { useRuns } from '../lib/run';
import { notify } from '../state/notify';
import { useUi } from '../state/ui';
import { dueOffer, mayOffer, OFFER_GAP_MS, type OfferWords, offerId } from './offers';
import { useHelp } from './store';
import { offerGates, useTourFacts } from './useTourFacts';

/** How long after the moment comes before the offer is made. */
export const OFFER_DELAY_MS = 5_000;

const anyRun = (turns: Record<string, { done: boolean }>) => Object.values(turns).some((t) => !t.done);

function show(due: OfferWords) {
  notify({
    level: 'info',
    title: due.title,
    body: due.body,
    action: {
      label: due.action,
      run: () => {
        if (due.tour) useHelp.getState().startTour(due.tour);
        else useUi.getState().setHelp(true, due.article ?? null);
      },
    },
  });
}

export function OfferWatcher() {
  const facts = useTourFacts();
  const touring = useHelp((s) => !!s.tour);
  const [again, setAgain] = useState(0);

  // An answer finishing, or Focus mode ending, is a moment to look again.
  useEffect(() => {
    const bump = () => setAgain((n) => n + 1);
    const a = useRuns.subscribe((s, p) => anyRun(s.turns) !== anyRun(p.turns) && bump());
    const b = useUi.subscribe((s, p) => s.focusMode !== p.focusMode && bump());
    return () => {
      a();
      b();
    };
  }, []);

  const moments = {
    threads: facts.threads,
    notebooks: facts.notebooks,
    privateOpen: facts.privateOpen,
    ready: facts.ready,
  };
  const dueNow = () => {
    const h = useHelp.getState();
    return dueOffer(moments, h.hintsSeen, useUi.getState().offersOff, h.tours);
  };
  const kind = dueNow()?.kind;

  // biome-ignore lint/correctness/useExhaustiveDependencies: `kind` stands for the offer that is due, `again` for a moment to look again
  useEffect(() => {
    if (!kind || touring) return;
    const h = useHelp.getState();
    const now = Date.now();
    const wait = Math.max(OFFER_DELAY_MS, (h.lastOfferAt ?? Number.NEGATIVE_INFINITY) + OFFER_GAP_MS - now);
    const timer = window.setTimeout(() => {
      const s = useHelp.getState();
      const due = dueNow();
      const ok = mayOffer({
        now: Date.now(),
        lastOfferAt: s.lastOfferAt,
        ...offerGates(),
        approvals: facts.approvals,
        touring: !!s.tour,
        automated: typeof navigator !== 'undefined' && navigator.webdriver === true,
      });
      if (!due || !ok) return;
      s.seeHint(offerId(due.kind));
      s.madeOffer(Date.now());
      show(due);
    }, wait);
    return () => window.clearTimeout(timer);
  }, [kind, touring, facts.approvals, again]);

  return null;
}
