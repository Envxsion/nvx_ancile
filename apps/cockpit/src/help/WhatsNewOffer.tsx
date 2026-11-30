/**
 * ------------------------------------------------------------------
 *  Title    |  Offer the "What is new" page
 *  Ref      |  ROADMAP H4 (tours) · GD1 · H5a
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  After an update, say once that there is a short list of
 *           |  what is new, each line with a tour, and let the person
 *           |  open it or leave it.
 *  How      |  A single quiet notice with a "See what is new" button,
 *           |  a few seconds after the workspace has loaded. It is
 *           |  made once for a release (help/whatsNew.ts, the newest):
 *           |  the offer is remembered as a seen hint (help store,
 *           |  which Core keeps), so it follows you to another device.
 *           |  A workspace with no threads is a new install, which
 *           |  learns from the first-steps list instead: it is never
 *           |  offered this release's news, and the offer is marked
 *           |  seen so the first thread does not bring it back. The
 *           |  page itself stays in the guide (Getting started).
 *  Note     |  It waits for the quiet moments every offer waits for
 *           |  (offers.ts mayOffer: not during an answer, an approval,
 *           |  a tour, Focus mode or Do not disturb, and one an hour),
 *           |  looking again each minute, and counts as the offer of
 *           |  the hour once made. It has no Hints and tips switch of
 *           |  its own yet: TODO(phase-6): H4 give it a kind in
 *           |  offers.ts with its switch. Never while automation
 *           |  drives the window, so a test run keeps its toasts. The
 *           |  desktop "What changed" sheet has its own button for the
 *           |  same page (desktop/WhatChanged). The 0.1.1 tour
 *           |  (NEWS_TOUR) is still in the guide.
 * ------------------------------------------------------------------
 */

import { useEffect, useRef } from 'react';
import { useApprovals, useThreads } from '../lib/data';
import { notify } from '../state/notify';
import { useUi } from '../state/ui';
import { mayOffer } from './offers';
import { useHelp } from './store';
import { offerGates } from './useTourFacts';
import { LATEST } from './whatsNew';

/** The 0.1.1 tour, still in the guide and on the desktop sheet for that release. */
export const NEWS_TOUR = 'whats-new';
/** The release the offer is for, its guide page, and the hint that says it was made. */
export const NEWS_RELEASE = LATEST.id;
export const NEWS_ARTICLE = LATEST.article;
export const NEWS_OFFER_ID = `offer:whats-new:${NEWS_RELEASE}`;
const DELAY_MS = 8_000;
/** How long before it looks again, while an answer, Focus mode or an approval holds the offer back. */
export const RETRY_MS = 60_000;

/** Now, not yet (try again), or not at all (and remember that). */
export type NewsVerdict = 'offer' | 'later' | 'never';

/** What to do now. Pure, so the rules can be tested. */
export function newsVerdict(s: {
  threads: number | undefined;
  hintsSeen: readonly string[];
  touring: boolean;
  automated: boolean;
}): NewsVerdict {
  if (s.automated || s.touring || s.threads === undefined) return 'later';
  if (s.hintsSeen.includes(NEWS_OFFER_ID) || s.threads === 0) return 'never';
  return 'offer';
}

export const shouldOffer = (s: Parameters<typeof newsVerdict>[0]): boolean => newsVerdict(s) === 'offer';

export function WhatsNewOffer() {
  const threads = useThreads().data;
  const approvals = useApprovals().data?.length ?? 0;
  // Read when the timer fires, so a waiting approval holds the offer back without restarting the wait.
  const approvalsNow = useRef(approvals);
  approvalsNow.current = approvals;
  const count = threads?.length;
  useEffect(() => {
    let timer = 0;
    const attempt = () => {
      const h = useHelp.getState();
      const automated = typeof navigator !== 'undefined' && navigator.webdriver === true;
      const verdict = newsVerdict({ threads: count, hintsSeen: h.hintsSeen, touring: !!h.tour, automated });
      // Loading, or automation: nothing to do now (a change of the thread list runs this again).
      if (automated || count === undefined) return;
      // A new install is not offered this release's news, now or when its first thread is made.
      if (verdict === 'never') {
        if (!h.hintsSeen.includes(NEWS_OFFER_ID)) h.seeHint(NEWS_OFFER_ID);
        return;
      }
      // The same quiet moments as every other offer: not during an answer, an approval, a tour, Focus mode or
      // Do not disturb, and one offer an hour. Waiting does not use the offer up.
      const quiet = mayOffer({
        now: Date.now(),
        lastOfferAt: h.lastOfferAt,
        ...offerGates(),
        approvals: approvalsNow.current,
        touring: !!h.tour,
        automated,
      });
      if (verdict === 'later' || !quiet) {
        timer = window.setTimeout(attempt, RETRY_MS);
        return;
      }
      h.seeHint(NEWS_OFFER_ID);
      h.madeOffer(Date.now());
      notify({
        level: 'info',
        title: `New in ${NEWS_RELEASE}`,
        body: 'A short list of what is new, each with a tour you can start. You can find it later in the guide (G H).',
        action: { label: 'See what is new', run: () => useUi.getState().setHelp(true, NEWS_ARTICLE) },
      });
    };
    timer = window.setTimeout(attempt, DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [count]);
  return null;
}
