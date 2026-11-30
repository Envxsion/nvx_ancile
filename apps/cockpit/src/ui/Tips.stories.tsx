/**
 * ------------------------------------------------------------------
 *  Title    |  Stories: the tooltips family
 *  Ref      |  UO1b · contracts/layers.ts (aperture.tips)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Every state the tooltips contract declares: shown after
 *           |  a rest, shown at once to the keyboard, long words, and
 *           |  the keys beside the words. Each control is named by its
 *           |  own aria-label; the tooltip only describes it.
 *  How      |  A real hover and a wait, or a real focus. Tooltips are
 *           |  portalled: stages.
 * ------------------------------------------------------------------
 */

import { IconButton } from '@nvx/aperture';
import { defineStories, na } from '../../testbed/gallery/define';
import type { Step, StoryCtx } from '../../testbed/gallery/types';
import { tips } from '../contracts/layers';
import { dataStatesNa } from './familyBoard';
import { Icon } from './Icon';
import { Tip } from './primitives';

const stage = { width: 160, at: ['tl', 'centre', 'br'] } as const;

function Demo({ c, keys = false }: { c: StoryCtx; keys?: boolean }) {
  return (
    <Tip label={c.hard ? c.str.sentence : 'Copy the answer'} {...(keys ? { keys: 'mod+shift+c' } : {})}>
      <IconButton type="button" label="Copy" tip={false} data-demo="trigger">
        <Icon name="copy" size={14} />
      </IconButton>
    </Tip>
  );
}

const rest: Step[] = [
  { do: 'hover', target: '[data-demo="trigger"]' },
  { do: 'wait', ms: 600 },
];
const state = (play: Step[], keys = false) => ({
  render: (c: StoryCtx) => <Demo c={c} keys={keys} />,
  play,
  stage,
});

export default defineStories({
  id: 'aperture.tips',
  title: 'Tooltips',
  minTile: [240, 48],
  maturity: 'draft',
  contract: tips,
  meta: { layer: 6, intent: 'read', attention: 'none', loaded: 'rest' },
  states: {
    ...dataStatesNa,
    loading: na('A tooltip opens with what it shows already known.'),
    empty: na('A tooltip with nothing to say is not drawn at all.'),
    error: na('A tooltip cannot fail on its own.'),

    rest: state(rest),
    hover: state(rest),
    focus: state([
      { do: 'focus', target: '[data-demo="trigger"]' },
      { do: 'wait', ms: 600 },
    ]),
    hardText: state(rest),
    keys: state(rest, true),
  },
});
