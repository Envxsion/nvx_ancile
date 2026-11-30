/**
 * ------------------------------------------------------------------
 *  Title    |  Stories: how the model reads sources
 *  Ref      |  S1, S2 · docs/testing.md (States gallery)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  The notebook setting (Automatic, Read up front, Let
 *           |  the model look, Both) and the warning that names the
 *           |  sources marked Always include that did not fit
 *           |  (ReadingRow.tsx), at every width, with long names.
 *  How      |  Both parts are drawn from plain props, so a state is a
 *           |  value and a warning; nothing is fetched.
 * ------------------------------------------------------------------
 */

import type { SourcesMode } from '@nvx/contracts';
import { defineStories, na } from '../../testbed/gallery/define';
import type { StoryCtx } from '../../testbed/gallery/types';
import { ReadingControl, WarningLine } from './ReadingRow';

const row = (mode: SourcesMode | null, busy = false) => (
  <div style={{ padding: 8 }}>
    <ReadingControl id="gallery" mode={mode} busy={busy} onChange={() => undefined} />
  </div>
);

const warned = (_c: StoryCtx, titles: string[]) => (
  <div style={{ padding: 8 }}>
    <ReadingControl id="gallery" mode="both" onChange={() => undefined} />
    <WarningLine
      warning={`${titles.map((t) => `"${t}"`).join(', ')} ${titles.length === 1 ? 'does' : 'do'} not fit in the 12,000 tokens that Always include may use, so ${titles.length === 1 ? 'it is' : 'they are'} left out. Turn off Always include on an older source to make room.`}
    />
  </div>
);

export default defineStories({
  id: 'sources.reading',
  title: 'How the model reads sources',
  minTile: [260, 280],
  maturity: 'draft',
  meta: { layer: 2, intent: 'write', attention: 'low' },
  states: {
    loading: (c) => row(null, c.hard),
    empty: () => row(null),
    error: (c) => warned(c, ['House style guide']),
    partial: (c) => warned(c, ['Style guide', 'Brand voice', 'Glossary of terms']),
    cancelled: na('Choosing a setting saves at once; there is nothing to cancel.'),
    offline: na('The setting is drawn from the notebook list the Cockpit already has.'),
    private: na('A private notebook changes what leaves the machine, not how this row is drawn.'),
    noKey: na('Reading sources needs no key to choose; the model that answers needs one.'),
    overBudget: na('Choosing how sources are read spends nothing.'),
    modelUnavailable: na('The setting is kept for the notebook whatever model answers.'),

    upFront: () => row('up_front'),
    look: () => row('look'),
    both: () => row('both'),
    longName: (c) => warned(c, [c.str.title, c.str.german]),
  },
});
