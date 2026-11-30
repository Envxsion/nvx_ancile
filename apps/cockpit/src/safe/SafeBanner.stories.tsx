/**
 * ------------------------------------------------------------------
 *  Title    |  Stories: safe mode
 *  Ref      |  LI1 · docs/testing.md (States gallery) · ST1 §5.5, §7
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  The plain banner while safe mode is on, the question
 *           |  "Find the cause" asks at each step, and the one
 *           |  sentence it ends with.
 *  How      |  A stage: the banner in a one-row grid, as the shell
 *           |  gives it a row of its own. The run is set before it
 *           |  draws.
 * ------------------------------------------------------------------
 */

import { answerBisect, type Suspect, startBisect } from '@nvx/contracts/settings-recovery';
import { defineStories, na } from '../../testbed/gallery/define';
import { useBisect } from './bisect';
import { SafeBanner } from './SafeBanner';

const suspects: Suspect[] = [
  { id: 'set:appearance.grain', kind: 'setting', label: 'Film grain: off to on' },
  { id: 'set:appearance.zoom', kind: 'setting', label: 'Size: 100% to 110%' },
  { id: 'css', kind: 'css', label: 'Your custom CSS' },
  { id: 'ext:inbox', kind: 'extension', label: 'Extension Inbox tidy' },
];

const held = {
  'set:appearance.grain': { path: 'appearance.grain', from: false, to: true, at: '2026-10-31T09:00:00.000Z' },
  'set:appearance.zoom': { path: 'appearance.zoom', from: 1, to: 1.1, at: '2026-10-31T09:01:00.000Z' },
};

function banner(run: ReturnType<typeof startBisect> | null) {
  useBisect.setState({ run, held: run ? held : {} });
  return (
    <div style={{ display: 'grid', gridTemplateAreas: "'safe'", gap: 0, width: '100%' }}>
      <SafeBanner />
    </div>
  );
}

const stage = { fill: true, at: ['tl'] } as const;

export default defineStories({
  id: 'safe.banner',
  title: 'Safe mode',
  minTile: [320, 120],
  maturity: 'draft',
  meta: { layer: 2, intent: 'write', attention: 'high' },
  states: {
    // Safe mode, plain: the look, extensions and custom CSS are off; two things to do.
    empty: { render: () => banner(null), stage },
    loading: na('Safe mode starts with the page; there is no waiting state of its own.'),
    error: {
      // The end of "Find the cause": one sentence, and what to do about it.
      render: () => {
        let run = startBisect(suspects);
        run = answerBisect(run, 'broken');
        run = answerBisect(run, 'fine');
        return banner(run);
      },
      stage,
    },
    // A step: what was turned back on, and the question.
    partial: { render: () => banner(startBisect(suspects)), stage },
    cancelled: na('Stop leaves the run at once and goes back to plain safe mode; nothing is in flight.'),
    offline: na('Safe mode does not use Core; the connection banner speaks for itself.'),
    private: na('Nothing in safe mode is specific to a private notebook.'),
    noKey: na('Safe mode does not use a provider key.'),
    overBudget: na('Safe mode does not spend anything.'),
    modelUnavailable: na('Safe mode does not call a model.'),
  },
});
