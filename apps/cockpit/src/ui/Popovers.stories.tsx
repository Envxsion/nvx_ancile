/**
 * ------------------------------------------------------------------
 *  Title    |  Stories: the popovers family
 *  Ref      |  UO1b · contracts/layers.ts (aperture.popovers)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Every state the popovers contract declares: a panel
 *           |  open at rest, a control in it under the pointer,
 *           |  pressed and focused, long words, the arrow, a hover
 *           |  card opened by resting on a link, and the frame it
 *           |  closes from.
 *  How      |  A real click opens a popover and a real hover (and a
 *           |  wait) opens a hover card. Both are portalled: stages.
 * ------------------------------------------------------------------
 */

import { Button, HoverCard, Popover } from '@nvx/aperture';
import { defineStories, na } from '../../testbed/gallery/define';
import type { Step, StoryCtx } from '../../testbed/gallery/types';
import { popovers } from '../contracts/layers';
import { dataStatesNa } from './familyBoard';

const stage = { width: 200, at: ['tl', 'centre', 'br'] } as const;

function Panel({ c, arrow = false, closing = false }: { c: StoryCtx; arrow?: boolean; closing?: boolean }) {
  return (
    <Popover.Root>
      <Popover.Trigger asChild>
        <Button data-demo="trigger">Usage</Button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          arrow={arrow}
          side="bottom"
          align="start"
          style={{
            width: 'min(280px, calc(100vw - 16px))',
            ...(closing ? { animation: 'none', opacity: 0.6 } : {}),
          }}
        >
          <p style={{ margin: '0 0 10px', fontWeight: 600 }}>{c.hard ? c.str.title : 'This week'}</p>
          <p style={{ margin: '0 0 12px', color: 'var(--ink-2)' }}>
            {c.hard
              ? arrow
                ? c.str.sentence
                : c.str.paragraph
              : '41% of your plan is used. It resets on Sunday at 9 pm.'}
          </p>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, justifyContent: 'flex-end' }}>
            <Popover.Close asChild>
              <Button size="sm" data-demo="close">
                Close
              </Button>
            </Popover.Close>
            <Button size="sm" variant="primary" data-demo="primary">
              Open usage
            </Button>
          </div>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

function Card({ c }: { c: StoryCtx }) {
  return (
    <HoverCard.Root openDelay={100}>
      <HoverCard.Trigger asChild>
        <Button size="sm" variant="quiet" data-demo="cite">
          Source 1
        </Button>
      </HoverCard.Trigger>
      <HoverCard.Portal>
        {/* Clear of the link's own place to press, which reaches past its words. */}
        <HoverCard.Content side="top" sideOffset={16} style={{ width: 'min(300px, calc(100vw - 16px))' }}>
          <p style={{ margin: '0 0 4px', fontWeight: 600 }}>{c.hard ? c.str.title : 'Annual report 2025'}</p>
          <p style={{ margin: 0, color: 'var(--ink-2)' }}>
            {c.hard ? c.str.paragraph : 'Page 14: revenue grew 12% on the year before.'}
          </p>
        </HoverCard.Content>
      </HoverCard.Portal>
    </HoverCard.Root>
  );
}

const open: Step[] = [{ do: 'click', target: '[data-demo="trigger"]' }];
const state = (play: Step[] = [], o: { arrow?: boolean; closing?: boolean } = {}) => ({
  render: (c: StoryCtx) => <Panel c={c} {...o} />,
  play: [...open, ...play],
  stage,
});

export default defineStories({
  id: 'aperture.popovers',
  title: 'Popovers and hover cards',
  minTile: [240, 48],
  maturity: 'draft',
  contract: popovers,
  meta: { layer: 4, intent: 'read', attention: 'low', loaded: 'rest' },
  states: {
    ...dataStatesNa,
    loading: na('A popover opens with what it shows already known; the screen inside draws any wait.'),
    empty: na('A popover with nothing to say is not drawn at all.'),
    error: na('A popover cannot fail on its own: the screen inside says what went wrong.'),

    rest: state(),
    hover: state([{ do: 'hover', target: '[data-demo="primary"]', page: true }]),
    press: state([{ do: 'hold', target: '[data-demo="primary"]', page: true }]),
    focus: state([{ do: 'focus', target: '[data-demo="primary"]', page: true }]),
    hardText: state(),
    arrow: state([], { arrow: true }),
    card: {
      render: (c: StoryCtx) => <Card c={c} />,
      play: [
        { do: 'hover', target: '[data-demo="cite"]' },
        { do: 'wait', ms: 400 },
      ],
      stage,
    },
    closing: state([], { closing: true }),
  },
});
