/**
 * ------------------------------------------------------------------
 *  Title    |  Stories: popovers and tooltips
 *  Ref      |  LI1 · docs/testing.md (States gallery)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  The small floating things: the "?" hint (help/Hint),
 *           |  the dotted-underline term (help/Term) and the tooltip
 *           |  on a control (Tip in ui/primitives). Each is opened by
 *           |  a real click or hover at each corner and the centre of
 *           |  the window, with words that run long: it must flip,
 *           |  stay 8 px inside the window and never run off.
 *  How      |  Stages. Content wider than the window is the point of
 *           |  the hard data.
 * ------------------------------------------------------------------
 */

import { IconButton } from '@nvx/aperture';
import { defineStories, na } from '../../testbed/gallery/define';
import type { StoryCtx } from '../../testbed/gallery/types';
import { Hint } from '../help/Hint';
import { Term } from '../help/Term';
import { Icon } from './Icon';
import { Tip } from './primitives';

const hint = (c: StoryCtx, article?: string) => (
  <span
    style={{
      display: 'inline-flex',
      flexWrap: 'wrap',
      gap: 8,
      alignItems: 'center',
      minWidth: 0,
      maxWidth: '100%',
    }}
  >
    <span style={{ minWidth: 0, overflowWrap: 'anywhere' }}>{c.str.label}</span>
    <Hint id="gallery-hint" title={c.str.title} {...(article ? { article } : {})}>
      {c.hard ? c.str.paragraph : 'A thin gold edge on what you have kept.'}
    </Hint>
  </span>
);

const everywhere = { width: 160, at: ['tl', 'tr', 'bl', 'br', 'centre'] as const };

export default defineStories({
  id: 'ui.popover',
  title: 'Popovers and tooltips',
  minTile: [240, 48],
  maturity: 'draft',
  meta: { layer: 4, intent: 'read', attention: 'low' },
  states: {
    loading: na('A popover holds words that are known when it opens; it never waits on data.'),
    empty: na('A hint or a tooltip with nothing to say is not drawn at all.'),
    error: na('A popover cannot fail.'),
    partial: {
      render: (c) => hint(c, 'notebooks'),
      play: [{ do: 'click', target: 'button.hint-btn' }],
      stage: everywhere,
    },
    cancelled: na('Escape closes a popover and changes nothing.'),
    offline: na('Popovers hold bundled words, not Core data.'),
    private: na('Popovers hold bundled words, not notebook content.'),
    noKey: na('Popovers do not use a provider key.'),
    overBudget: na('Popovers do not spend anything.'),
    modelUnavailable: na('Popovers do not call a model.'),

    hint: {
      render: (c) => hint(c),
      play: [{ do: 'click', target: 'button.hint-btn' }],
      stage: everywhere,
    },
    term: {
      render: (c) => (
        <span style={{ overflowWrap: 'anywhere' }}>
          {c.str.label} <Term id="notebook">{c.hard ? c.str.german : 'notebook'}</Term>
        </span>
      ),
      play: [
        { do: 'hover', target: '.gloss-term' },
        { do: 'wait', ms: 600 },
      ],
      stage: everywhere,
    },
    tooltip: {
      render: (c) => (
        <Tip label={c.hard ? c.str.paragraph : 'Change who answers'} binding="model.switch">
          <IconButton type="button" label="Change who answers" tip={false}>
            <Icon name="model" size={14} />
          </IconButton>
        </Tip>
      ),
      play: [
        { do: 'hover', target: 'button' },
        { do: 'wait', ms: 700 },
      ],
      stage: everywhere,
    },
  },
});
