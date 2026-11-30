/**
 * ------------------------------------------------------------------
 *  Title    |  Stories: one component at every size class
 *  Ref      |  UR1 · docs/layout.md · docs/testing.md (States gallery)
 *  ID       |  cockpit (gallery only, never shipped)
 * ------------------------------------------------------------------
 *  Purpose  |  A run card drawn in a pane at each size class, folded
 *           |  to vast, in both worlds, for a fine pointer and for
 *           |  touch: how a component declares its sizes, what gives
 *           |  way first, text that narrows, wraps and truncates, and
 *           |  targets from the tokens. The runner draws every state
 *           |  at the gallery's tile widths and on both sides of each
 *           |  class boundary (`breakpoints`), so each class is seen
 *           |  at its narrowest and its widest.
 *  How      |  `touch` and `largeTouch` wrap the card in an input
 *           |  scope (data-hit, data-sized-for), the same attributes
 *           |  a layer opened by touch carries. The card is the
 *           |  pattern docs/layout.md describes, drawn from Pane,
 *           |  useGiveWay, useFitText and the target tokens.
 * ------------------------------------------------------------------
 */

import { Button, IconButton } from '@nvx/aperture';
import { type ReactNode, useRef } from 'react';
import { defineStories, na } from '../../testbed/gallery/define';
import type { StoryCtx } from '../../testbed/gallery/types';
import { Icon } from '../ui/Icon';
import { useFitText } from './fit';
import { Pane, SIZE_CLASSES, type SizeDecl, useGiveWay, usePaneSize } from './sizeClass';

/** What the card declares (UR3 puts this in its contract). */
const CARD: SizeDecl = {
  min: [240, 112],
  ideal: [560, 320],
  giveWay: [
    { part: 'meta', form: 'hover', below: 'medium' },
    { part: 'meta', form: 'hide', below: 'narrow' },
    { part: 'labels', form: 'icon', below: 'medium' },
    { part: 'actions', form: 'menu', below: 'narrow' },
    { part: 'body', form: 'hide', below: 'slim' },
    { part: 'primary', form: 'icon', below: 'slim' },
  ],
  keep: ['title', 'close'],
};

const BREAKS = SIZE_CLASSES.filter((c) => c.min > 0).map((c) => c.min);

const CSS = `
.ux-card { display: flex; flex-direction: column; gap: 10px; box-sizing: border-box; max-height: 100%;
  padding: 12px; min-width: 0; color: var(--fg-2);
  background: var(--surface); box-shadow: inset 0 0 0 1px var(--hair); border-radius: var(--r-md); }
.ux-card__head { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; min-width: 0; }
.ux-card__title { flex: 1 1 0; min-width: min(10ch, 100%); margin: 0; font-size: var(--t-h3); line-height: 1.3; color: var(--fg); }
.ux-card__meta { margin: 0; font-size: var(--t-meta); color: var(--mute); }
.ux-card[data-meta='hover'] .ux-card__meta { opacity: 0; }
.ux-card[data-meta='hover']:is(:hover, :focus-within) .ux-card__meta { opacity: 1; }
.ux-card__acts { display: flex; flex: 0 0 auto; flex-wrap: wrap; justify-content: flex-end; align-items: center;
  gap: 4px; max-width: 100%; margin-inline-start: auto; }
.ux-card .ap-btn { min-height: max(28px, var(--ctl)); min-width: max(28px, var(--ctl)); }
.ux-card .ap-btn:not(.ap-btn--icon) { height: auto; padding-inline: 10px; }
.ux-card .ap-btn--primary { min-height: max(28px, var(--ctl-pri)); }
.ux-card__head, .ux-card__meta { flex: none; }
/* A short pane: the head stays, the body scrolls. */
.ux-card__body { display: grid; flex: 1 1 auto; align-content: start; gap: 10px; min-width: 0; min-height: 0; overflow: auto; }
.ux-card__body p { margin: 0; max-width: 72ch; font-size: var(--t-body); line-height: 1.55; overflow-wrap: anywhere; }
.ux-card__steps { display: grid; gap: 4px 16px; margin: 0; padding: 0; list-style: none; font-size: var(--t-ui); }
.ux-card__steps li { min-width: 0; overflow-wrap: anywhere; }
@container tile (max-width: 239px) { .ux-card__title { min-width: 4ch; } }
@container tile (min-width: 900px) { .ux-card__steps { grid-template-columns: 1fr 1fr; } }
@container tile (min-width: 1280px) { .ux-card { max-width: 1040px; margin-inline: auto; } }
`;

function Card({ title, body, steps }: { title: string; body: string; steps: string[] }) {
  const way = useGiveWay(CARD);
  const { size } = usePaneSize();
  const titleRef = useRef<HTMLHeadingElement>(null);
  // Folded, the head is all there is: the title keeps to one line beside the way out.
  useFitText(titleRef, size === 'folded' ? 'line' : 'title', title);
  const iconOnly = way.get('labels') === 'icon';
  const primaryIcon = way.get('primary') === 'icon';
  return (
    <article className="ux-card" data-meta={way.get('meta') ?? 'show'} aria-label={title}>
      <div className="ux-card__head">
        <h3 className="ux-card__title fit" ref={titleRef}>
          {title}
        </h3>
        <div className="ux-card__acts">
          {way.get('actions') === 'menu' ? (
            <IconButton type="button" label="More actions">
              <Icon name="more" size={16} />
            </IconButton>
          ) : (
            <>
              <Button type="button" aria-label="Rename" title={iconOnly ? 'Rename' : undefined}>
                <Icon name="edit" size={14} />
                {iconOnly ? null : <span>Rename</span>}
              </Button>
              <Button type="button" aria-label="Copy link" title={iconOnly ? 'Copy link' : undefined}>
                <Icon name="link" size={14} />
                {iconOnly ? null : <span>Copy link</span>}
              </Button>
            </>
          )}
          <Button
            type="button"
            variant="primary"
            icon={primaryIcon}
            aria-label="Open run"
            title={primaryIcon ? 'Open run' : undefined}
          >
            <Icon name="play" size={14} />
            {primaryIcon ? null : <span>Open run</span>}
          </Button>
          <IconButton type="button" label="Close">
            <Icon name="close" size={14} />
          </IconButton>
        </div>
      </div>
      {way.get('meta') === 'hide' ? null : (
        <p className="ux-card__meta" data-text="meta">
          Started 2 minutes ago, 12 steps, drawn {size}
        </p>
      )}
      {way.get('body') === 'hide' ? null : (
        <div className="ux-card__body">
          <p>{body}</p>
          <ul className="ux-card__steps">
            {steps.map((s) => (
              <li key={s}>{s}</li>
            ))}
          </ul>
        </div>
      )}
    </article>
  );
}

/** A pane filling the tile, in an input scope when asked. */
function frame(node: ReactNode, input?: 'touch' | 'fine', large = false) {
  const scope = input ? { 'data-hit': input, 'data-sized-for': input } : {};
  return (
    <div {...scope} data-targets={large ? 'large' : undefined} style={{ height: '100%' }}>
      <style>{CSS}</style>
      <Pane as="section" aria-label="Pane" style={{ height: '100%' }}>
        {node}
      </Pane>
    </div>
  );
}

const card = (c: StoryCtx) => (
  <Card
    title={c.hard ? c.str.german : 'Weekly rainfall summary for the north catchment'}
    body={
      c.hard
        ? c.str.paragraph
        : 'Reads the gauge logs, fills the gaps from the nearest station and writes a short summary.'
    }
    steps={
      c.hard
        ? [c.str.url, c.str.unbroken, c.str.marks, c.num.big]
        : ['Read 14 gauge logs', 'Filled 3 gaps', 'Wrote the summary', 'Kept it as a note']
    }
  />
);

const st = (render: (c: StoryCtx) => ReactNode) => ({ render, breakpoints: BREAKS });

export default defineStories({
  id: 'runtime.size-classes',
  title: 'One component at every size class',
  minTile: [240, 112],
  maturity: 'draft',
  meta: { layer: 2, intent: 'read', attention: 'none' },
  states: {
    loading: na(
      'The card is a pattern for size classes; its loading shape is size memory, tested in runtimeMemory.',
    ),
    empty: st(() => frame(<Card title="No steps yet" body="Nothing has run." steps={[]} />)),
    error: na(
      'The card shows no data from Core; an error is drawn by the component that adopts the pattern.',
    ),
    partial: st((c) => frame(card(c))),
    cancelled: na('Nothing here can be cancelled; the card only shows how space is shared.'),
    offline: na('Nothing is fetched; the card is drawn from fixed words.'),
    private: na('A private notebook changes no size or target rule.'),
    noKey: na('No model is called to draw the card.'),
    overBudget: na('Drawing the card spends nothing.'),
    modelUnavailable: na('No model is called to draw the card.'),

    fine: st((c) => frame(card(c), 'fine')),
    touch: st((c) => frame(card(c), 'touch')),
    largeTouch: st((c) => frame(card(c), 'touch', true)),
  },
});
