/**
 * ------------------------------------------------------------------
 *  Title    |  Stories: the tour card
 *  Ref      |  H4 (spec W1-H4) section 4 · LI1 (docs/testing.md, States gallery)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Every state of a tour card: a plain step, one with a
 *           |  clip, the clip under Reduced motion, "Do it for me", a
 *           |  step whose target is hidden, a step that has waited 30
 *           |  seconds, the first card that asks how well you know the
 *           |  app, and a tour paused for an approval.
 *  How      |  The card's contents are drawn on their own (the
 *           |  engine places the real card); each sits in a box the
 *           |  width of the tile, with the long strings the hard data
 *           |  brings, so the check measures it at three widths in
 *           |  both worlds.
 * ------------------------------------------------------------------
 */

import { defineStories, na } from '../../testbed/gallery/define';
import type { StoryCtx } from '../../testbed/gallery/types';
import { TourCardBody, type TourCardProps, TourPausedNote } from './TourCardBody';

const noop = () => undefined;

function card(c: StoryCtx, over: Partial<TourCardProps> = {}) {
  const props: TourCardProps = {
    tourTitle: c.hard ? c.str.title : 'Getting started',
    index: 1,
    total: 3,
    title: c.hard ? c.str.title : 'Ask anything',
    body: c.hard
      ? c.str.sentence
      : 'Type a question and press Enter. Shift Enter starts a new line. Try it now.',
    waits: false,
    last: false,
    canDo: false,
    onNext: noop,
    onBack: noop,
    onStop: noop,
    ...over,
  };
  return (
    <div className="tour__card" style={{ position: 'relative', width: '100%', maxWidth: 320 }}>
      <TourCardBody {...props} />
    </div>
  );
}

export default defineStories({
  id: 'help.tour-card',
  title: 'Tour card',
  minTile: [240, 360],
  maturity: 'draft',
  meta: { layer: 5, intent: 'read', attention: 'low' },
  states: {
    loading: na('A tour card is drawn only once its target is there; until then nothing is shown.'),
    empty: na('A card always has a title and a sentence; a step with nothing to say is not a step.'),
    error: na('A step whose target is missing says so in the card: see the hiddenTarget state.'),
    partial: na('A card is whole or absent.'),
    cancelled: na('Stopping a tour keeps its place and removes the card; there is no cancelled card.'),
    offline: na('The card is drawn from tour data in the app and needs no connection.'),
    private: na('A private notebook changes what a tour says in the work, not how its card looks.'),
    noKey: na('A tour does not use a provider key.'),
    overBudget: na('A tour does not spend.'),
    modelUnavailable: na('A tour does not call a model.'),

    plain: (c) => card(c),
    withClip: (c) => card(c, { clip: { caption: 'Type a question, then press Enter.' } }),
    reducedMotion: (c) =>
      card(c, {
        reduced: true,
        clip: { src: 'clip-ask.webm', caption: 'Type a question, then press Enter.' },
      }),
    doItForMe: (c) => card(c, { canDo: true, waits: true }),
    hiddenTarget: (c) =>
      card(c, {
        missing: c.hard
          ? c.str.sentence
          : 'This part is not on this screen. Carry on, or come back to it later.',
      }),
    idle: (c) => card(c, { waits: true, idle: true }),
    asksOnce: (c) => card(c, { index: 0, ask: noop }),
    lastStep: (c) => card(c, { index: 2, last: true }),
    paused: () => (
      <div style={{ position: 'relative', height: 64, width: '100%' }}>
        <TourPausedNote />
      </div>
    ),
  },
});
