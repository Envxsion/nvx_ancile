/**
 * ------------------------------------------------------------------
 *  Title    |  Contract: the agents board and the usage roster
 *  Ref      |  UR3 · LT2 · AB1
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  What the board declares: four columns of runs across
 *           |  every notebook, Needs you tinted amber with a shape of
 *           |  its own, Ended for you alone, a burst folded into one
 *           |  row, hundreds of runs drawn only where they are on
 *           |  screen, and what a private notebook changes.
 *  How      |  The story `fleet.board` draws every state listed here;
 *           |  the gallery fails for any it omits.
 * ------------------------------------------------------------------
 */

import { defineContract } from './define';

const ARIA =
  "Its controls are Aperture's, whose hover, press and focus are drawn by aperture.materials; this component adds no look of its own to them.";

export default defineContract({
  id: 'fleet.board',
  name: 'The agents board',
  help: 'Every run across your notebooks in four columns: what needs you, what is working, what has ended (only you stop seeing it when you dismiss it) and what is waiting its turn. Open a run to go to it; answer what needs you where it is.',
  intent: {
    intent: 'watch',
    layer: 2,
    note: 'A tile you open to see the agents at work. Only Needs you is tinted. It asks for nothing while it is not the tab in view.',
  },
  sizes: {
    fine: {
      min: [320, 280],
      ideal:
        'four columns side by side from about 760 px; narrower, one column at a time under a row of tabs',
    },
    touch: { min: [360, 320], ideal: 'one column at a time, rows and buttons at 44 px' },
  },
  givesWay: {
    order: [
      'the four columns become tabs',
      'the filters wrap under the search box',
      'a row cuts its title and its line of words at the end, never wrapping',
      'a long column is windowed: only the rows in view are drawn',
    ],
    never: ['Needs you and its count', 'the shape beside each run', 'Dismiss', 'a private run’s lock'],
  },
  states: {
    shared: ['loading', 'empty', 'error', 'partial', 'core-away', 'private-notebook', 'a-lot-of-data'],
    own: ['busy-day', 'burst', 'needs-you', 'interrupted', 'idle-session'],
  },
  signals: {
    emits: 'None',
    uses: ['run.ledger.changed', 'approval.requested', 'fleet.session.changed'],
    proposed: 'None',
  },
  attention: {
    class: 'waiting',
    claims:
      'Needs you is the tile’s own waiting-on-you state, in amber with a diamond; it claims no glow, toast or motion beyond the approval notification that already exists.',
  },
  motion: ['arrive', 'withdraw'],
  actions: 'None',
  settings: 'None',
  privacy: {
    private:
      'A run in a private notebook is drawn with its lock; no notification names it ("A run in a private notebook needs you"); presentation mode names no notebook.',
    proAdds: 'None. The board is never paywalled.',
  },
  devices: {
    tablet: 'The same board; the columns become tabs below about 760 px.',
    touch: 'Rows and buttons at 44 px; Dismiss is always shown.',
    pen: 'None',
  },
  material: {
    rest: 'A hairline and a surface tint for each column; no shadow. Only the burst’s list is raised.',
    motion: 'A working run’s ring turns; a card arrives in place when Core says a run moved.',
    performance: 'The ring stands still, and nothing arrives with motion.',
  },
  gallery: {
    story: 'fleet.board',
    widths: [360, 640, 1024],
    worlds: ['day', 'night'],
    inputs: ['fine', 'touch'],
  },
  checklist: {
    exempt: [
      {
        item: 'rest',
        reason: 'It rests in one of the states it declares; it has no separate neutral state.',
      },
      { item: 'hover', reason: ARIA },
      { item: 'press', reason: ARIA },
      { item: 'focus', reason: ARIA },
      {
        item: 'disabled',
        reason: 'A row that cannot be opened (its notebook is deleted) is drawn in the busy-day state.',
      },
    ],
  },
  showcase: {
    name: 'The agents board',
    what: 'Every agent across your notebooks in one view: what needs you, what is working, what has ended.',
    how: 'Read from the run ledger; answer an approval or a question where it is, through the same checks.',
  },
});
