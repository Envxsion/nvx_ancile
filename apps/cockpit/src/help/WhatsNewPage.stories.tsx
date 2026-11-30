/**
 * ------------------------------------------------------------------
 *  Title    |  Stories: the What is new page
 *  Ref      |  H5a (spec H5a) · LI1 (docs/testing.md, States gallery)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  The rows of a release's page in the guide: each feature
 *           |  in a line with a quiet Show me, under four group
 *           |  headings; a release that is a single group; and a row
 *           |  whose tour is gone, which has no button rather than a
 *           |  button that does nothing.
 *  How      |  Drawn from release data, with the long strings the hard
 *           |  data set brings, so the check measures every row at
 *           |  three widths in both worlds.
 * ------------------------------------------------------------------
 */

import { defineStories, na } from '../../testbed/gallery/define';
import type { StoryCtx } from '../../testbed/gallery/types';
import { WhatsNewPage } from './WhatsNewPage';
import { LATEST, type Release } from './whatsNew';

/** The real release, or the same shape with the hard data's long strings in every name and line. */
function release(c: StoryCtx, over: (r: Release) => Release = (r) => r): Release {
  const real = LATEST;
  const r: Release = c.hard
    ? {
        ...real,
        lead: c.str.sentence,
        groups: real.groups.map((g) => ({
          title: c.str.title,
          features: g.features.map((f) => ({ ...f, title: c.str.title, line: c.str.sentence })),
        })),
      }
    : real;
  return over(r);
}

const frame = (c: StoryCtx, r: Release) => (
  <div
    className="help__scroll"
    style={{
      width: '100%',
      maxWidth: 420,
      height: '100%',
      boxSizing: 'border-box',
      overflowY: 'auto',
      overscrollBehavior: 'contain',
    }}
  >
    <WhatsNewPage release={release(c, () => r)} />
  </div>
);

export default defineStories({
  id: 'help.whats-new',
  title: 'What is new page',
  minTile: [260, 420],
  maturity: 'draft',
  meta: { layer: 5, intent: 'read', attention: 'low' },
  states: {
    loading: na('The page is made from data in the app: there is nothing to wait for.'),
    empty: na('A release is listed only when it has features, and a test keeps every feature with a tour.'),
    error: na('Nothing here is fetched, so nothing can fail to load.'),
    partial: na('A page is whole: see noTour for a row whose tour is gone.'),
    cancelled: na('Starting a tour closes the guide; there is no half-started state to show.'),
    offline: na('The page is drawn from data in the app and needs no connection.'),
    private: na('A private notebook changes what a tour says in the work, not how this page looks.'),
    noKey: na('Starting a tour does not use a provider key.'),
    overBudget: na('Starting a tour does not spend.'),
    modelUnavailable: na('Starting a tour does not call a model.'),

    plain: (c) => frame(c, release(c)),
    singleGroup: (c) =>
      frame(
        c,
        release(c, (r) => ({ ...r, groups: r.groups.slice(0, 1) })),
      ),
    noTour: (c) =>
      frame(
        c,
        release(c, (r) => ({
          ...r,
          groups: r.groups.map((g, i) =>
            i === 0
              ? { ...g, features: g.features.map((f, j) => (j === 0 ? { ...f, tour: 'gone' } : f)) }
              : g,
          ),
        })),
      ),
  },
});
