/**
 * ------------------------------------------------------------------
 *  Title    |  Offers: teaching that waits to be relevant
 *  Ref      |  H4 (spec W1-H4) section 1 (the balance)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  A new person is taught three things in the work. All
 *           |  else is offered once, when it becomes relevant, and
 *           |  never more than one offer an hour, never during an
 *           |  answer, and none in Focus mode or Do not disturb.
 *  How      |  `mayOffer` is the one rule, pure, over what is true
 *           |  now. `dueOffer` names the offer whose moment has come
 *           |  (a first run, a second notebook, the first private
 *           |  notebook). Each kind can be turned off in
 *           |  Notifications > Hints and tips (ui.offer.<kind>) and
 *           |  stays off; a kind is made at most once. Help and the
 *           |  palette still list every tour, so nothing is lost by
 *           |  turning an offer off.
 *  Note     |  The "What is new" offer (WhatsNewOffer) is for a
 *           |  workspace that already has threads, and the first-run
 *           |  offer for one that has none, so they never both fire.
 *           |  It uses mayOffer and counts in the hour, but has no
 *           |  kind or Hints and tips switch yet.
 *           |  TODO(phase-6): H4 give WhatsNewOffer a kind and switch.
 * ------------------------------------------------------------------
 */

export const OFFER_GAP_MS = 60 * 60 * 1000;

export type OfferKind = 'start' | 'sources' | 'private';

export interface OfferWords {
  kind: OfferKind;
  /** The tour "Show me" starts, or null when it opens a guide article. */
  tour: string | null;
  article?: string;
  title: string;
  body: string;
  action: string;
}

export const OFFERS: Record<OfferKind, OfferWords> = {
  start: {
    kind: 'start',
    tour: 'first-run',
    title: 'Three things to know',
    body: 'Asking, choosing a model, and that nothing leaves without your yes.',
    action: 'Show me',
  },
  sources: {
    kind: 'sources',
    tour: null,
    article: 'sources',
    title: 'Notebooks can share sources',
    body: 'A source you add once can sit in more than one notebook.',
    action: 'Show me',
  },
  private: {
    kind: 'private',
    tour: 'private-notebooks',
    title: 'This notebook is private',
    body: 'Three short steps show what private keeps on this computer.',
    action: 'Show me',
  },
};

/** What is true now, for the rule. */
export interface OfferContext {
  now: number;
  lastOfferAt: number | null;
  /** An answer is being written or waiting. */
  runActive: boolean;
  /** An approval is waiting: the gate wins. */
  approvals: number;
  focus: boolean;
  dnd: boolean;
  /** A tour is running. */
  touring: boolean;
  /** Help hints are off altogether (Settings > Notifications > Help hints). */
  hintsOff: boolean;
  /** Automation drives the window: it keeps its toasts. */
  automated: boolean;
}

/** May any unprompted offer be made now? */
export function mayOffer(c: OfferContext): boolean {
  if (c.automated || c.hintsOff || c.touring || c.runActive || c.approvals > 0 || c.focus || c.dnd)
    return false;
  return c.lastOfferAt === null || c.now - c.lastOfferAt >= OFFER_GAP_MS || c.now < c.lastOfferAt;
}

/** What has happened that makes an offer relevant. */
export interface OfferMoments {
  threads: number;
  notebooks: number;
  privateOpen: boolean;
  /** Settled: the lists have loaded, so a zero is a real zero. */
  ready: boolean;
}

/**
 * The offer whose moment has come, in the order they matter, skipping kinds that are off, already made, or
 * whose tour has been taken. Null when none is due.
 */
export function dueOffer(
  m: OfferMoments,
  seen: readonly string[],
  off: Readonly<Record<string, unknown>>,
  tours: Readonly<Record<string, string>>,
): OfferWords | null {
  if (!m.ready) return null;
  const open = (k: OfferKind) =>
    !off[k] && !seen.includes(offerId(k)) && !(OFFERS[k].tour && tours[OFFERS[k].tour as string]);
  if (m.privateOpen && open('private')) return OFFERS.private;
  if (m.notebooks >= 2 && open('sources')) return OFFERS.sources;
  if (m.threads === 0 && m.notebooks === 0 && open('start')) return OFFERS.start;
  return null;
}

/** The id the help store remembers a made offer by. */
export const offerId = (k: OfferKind): string => `offer:${k}`;
