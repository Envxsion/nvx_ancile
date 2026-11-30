/**
 * ------------------------------------------------------------------
 *  Title    |  Stories: the start card
 *  Ref      |  design note: calm chrome · LI1 (docs/testing.md, States gallery)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  The one card on Home that teaches the next step or two:
 *           |  a first run (nothing done), half done, a step that has
 *           |  just been ticked, the last step, and the two ways it is
 *           |  gone: finished and hidden (both draw nothing, which is
 *           |  the state). Also the guide's full list with the card
 *           |  hidden, and the Settings row.
 *  How      |  The real card over the help store; Home's width is the
 *           |  tile's. What the workspace proves is stood in by
 *           |  Core's threads and notebooks.
 * ------------------------------------------------------------------
 */

import { quietCore } from '../../testbed/gallery/core';
import { defineStories, na } from '../../testbed/gallery/define';
import type { StoryCtx } from '../../testbed/gallery/types';
import { StartCard, StartCardControl, StartList } from './StartCard';
import { STEPS } from './steps';
import { useHelp } from './store';

const done = (n: number, extra: Record<string, boolean> = {}) => ({
  ...Object.fromEntries(STEPS.slice(0, n).map((s) => [s.id, true])),
  ...extra,
});

function seed(c: StoryCtx, checklist: Record<string, boolean>) {
  quietCore(c);
  useHelp.setState({ checklist, tour: null });
}

/** Home's column: the card sits under the composer, at the column's width. */
const home = (node: React.ReactNode) => <div className="home__inner">{node}</div>;

/** A card hidden or finished draws nothing; the tile says so, so an empty tile is read as the state it is. */
const gone = (why: string) => <p className="mute">{why}</p>;

export default defineStories({
  id: 'help.start-card',
  title: 'Start card',
  minTile: [240, 340],
  maturity: 'draft',
  meta: { layer: 2, intent: 'read', attention: 'low' },
  states: {
    loading: na('The card reads the help progress kept on this computer; it never waits for anything.'),
    empty: (c) => {
      // A first run: nothing done.
      seed(c, {});
      return home(<StartCard />);
    },
    error: na('The card reads local progress; if Core is away the workspace facts are simply not known yet.'),
    partial: (c) => {
      seed(c, done(4));
      return home(<StartCard />);
    },
    cancelled: na('Hiding the card has its own notice with Undo; nothing here is cancelled mid-way.'),
    offline: na('The card needs no connection.'),
    private: na('The card names steps, never a notebook or a thread.'),
    noKey: na('No model is called here.'),
    overBudget: na('The card spends nothing.'),
    modelUnavailable: na('No model is called here.'),

    firstRun: (c) => {
      seed(c, {});
      return home(<StartCard />);
    },
    halfDone: (c) => {
      seed(c, done(4));
      return home(<StartCard />);
    },
    lastStep: (c) => {
      // One step left: the card shows it alone.
      seed(c, done(7));
      return home(<StartCard />);
    },
    dismissed: (c) => {
      seed(c, done(2, { dismissed: true }));
      return home(
        <>
          <StartCard />
          {gone('Hidden: nothing is drawn on Home.')}
        </>,
      );
    },
    finished: (c) => {
      seed(c, done(8));
      return home(
        <>
          <StartCard />
          {gone('Every step done: the card has gone for good.')}
        </>,
      );
    },
    guideList: (c) => {
      seed(c, done(3, { dismissed: true }));
      return <StartList />;
    },
    settingsRow: (c) => {
      seed(c, done(3, { dismissed: true }));
      return <StartCardControl />;
    },
  },
});
