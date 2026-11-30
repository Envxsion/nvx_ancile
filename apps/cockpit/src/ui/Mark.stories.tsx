/**
 * ------------------------------------------------------------------
 *  Title    |  Stories: the Pearled mark
 *  Ref      |  LG1 · docs/brand.md · LI1
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  The mark in every cut and state: at rest by size (the
 *           |  favicon, small and master cuts), working (the ring
 *           |  held at none, one and two steps, and the repeating
 *           |  cycle), waiting on you, offline and alarm, with the
 *           |  clear gap each cut keeps between the ring's caps, and
 *           |  the app icon and the favicon as shipped. One board per
 *           |  edition: Free, and Pro (the gold heart, with the glint
 *           |  at the ring's end while it grows).
 *  How      |  The real <AncileMark>. `meta.variants` runs every
 *           |  state again in Performance and Beautiful, in both
 *           |  worlds; Reduced motion and Still are states of their
 *           |  own here, because the ring must hold the length the
 *           |  work has reached and never read as idle.
 * ------------------------------------------------------------------
 */

import {
  AncileMark,
  type MarkCutName,
  type MarkState,
  markCutFor,
  REACH_CAP,
  ringGapPx,
  ringReach,
} from '@nvx/aperture';
import { type CSSProperties, type ReactNode, useEffect } from 'react';
import { defineStories, na } from '../../testbed/gallery/define';

const NA = 'A mark is paint on a surface: it makes no request, so it has no';

const heading: CSSProperties = {
  margin: '14px 0 8px',
  fontSize: 'var(--t-small)',
  fontWeight: 650,
  color: 'var(--ink-2)',
};
const row: CSSProperties = {
  display: 'flex',
  flexWrap: 'wrap',
  alignItems: 'flex-end',
  gap: 18,
  minWidth: 0,
};
const meta: CSSProperties = { fontSize: 'var(--t-meta)', color: 'var(--mute)', overflowWrap: 'anywhere' };

type Env = { pro?: boolean; motion?: 'reduced' | 'still' };

/** Puts the edition and the motion form on <html> for the life of the tile, as the Cockpit does. */
function Environment({ pro, motion, children }: Env & { children: ReactNode }) {
  useEffect(() => {
    const root = document.documentElement;
    const before = root.dataset.motion;
    if (pro) root.dataset.edition = 'pro';
    if (motion) root.dataset.motion = motion;
    return () => {
      if (pro) delete root.dataset.edition;
      if (motion) {
        if (before) root.dataset.motion = before;
        else delete root.dataset.motion;
      }
    };
  }, [pro, motion]);
  return <>{children}</>;
}

function Figure({ caption, children }: { caption: string; children: ReactNode }) {
  return (
    <figure style={{ margin: 0, display: 'grid', justifyItems: 'center', gap: 6, minWidth: 0 }}>
      {children}
      <figcaption style={{ ...meta, textAlign: 'center' }} data-text="meta">
        {caption}
      </figcaption>
    </figure>
  );
}

const SIZES = [16, 20, 21, 32, 40, 44, 51, 96] as const;

const gap = (cut: MarkCutName, px: number) =>
  cut === 'favicon'
    ? 'no ring'
    : `${ringReach(cut, px)}°, ${ringGapPx(ringReach(cut, px), cut === 'small' ? 2.1 : 2, px).toFixed(1)} px clear`;

function Board({ env }: { env: Env }) {
  const mark = (state: MarkState, size: number, steps?: number, label?: string) => (
    <Figure key={`${state}-${size}-${steps ?? 'x'}`} caption={label ?? `${size} px`}>
      <AncileMark size={size} state={state} steps={steps} />
    </Figure>
  );
  return (
    <Environment {...env}>
      <div
        // The board is taller than the smallest tile, so it scrolls inside its own block, never the page.
        data-scrollable
        role="region"
        aria-label="The mark"
        // biome-ignore lint/a11y/noNoninteractiveTabindex: a scrolling region must be reachable from the keyboard
        tabIndex={0}
        style={{ padding: 8, minWidth: 0, height: '100%', overflowY: 'auto', scrollPadding: 8 }}
      >
        <h3 style={{ ...heading, marginTop: 0 }}>At rest, by size</h3>
        <div style={row}>
          {SIZES.map((px) => (
            <Figure key={px} caption={`${px} px, ${markCutFor(px)}`}>
              <AncileMark size={px} />
            </Figure>
          ))}
        </div>

        <h3 style={heading}>The ring's clear gap between its caps (never under 1.5 px)</h3>
        <ul
          style={{ margin: 0, padding: 0, listStyle: 'none', display: 'grid', gap: 2, ...meta }}
          data-text="meta"
        >
          {([21, 32, 40, 44, 50, 51, 96] as const).map((px) => (
            <li key={px}>
              {px} px, {markCutFor(px)} cut (up to {REACH_CAP[markCutFor(px)]}°): {gap(markCutFor(px), px)}
            </li>
          ))}
        </ul>

        <h3 style={heading}>Working: the ring grows a pearl at a time, and never closes</h3>
        <div style={row}>
          {mark('thinking', 96, 0, 'No steps yet')}
          {mark('thinking', 96, 1, 'One step')}
          {mark('thinking', 96, 2, 'Two steps, still open')}
          {mark('thinking', 44, 2, '44 px: holds at 300°')}
          {mark('thinking', 32, 2, '32 px: holds at 280°')}
        </div>
        <h3 style={heading}>Working, repeating its three rests</h3>
        <div style={row}>
          {mark('thinking', 96, undefined, 'Thinking')}
          {mark('streaming', 96, undefined, 'Streaming')}
          {mark('thinking', 44, undefined, '44 px')}
          {mark('thinking', 22, undefined, 'In the title bar')}
        </div>

        <h3 style={heading}>Waiting on you, offline, alarm</h3>
        <div style={row}>
          {mark('ask', 96, undefined, 'Waiting: one pulse, then held')}
          {mark('ask', 32, undefined, '32 px')}
          {mark('offline', 96, undefined, 'Offline')}
          {mark('alarm', 96, undefined, 'Alarm')}
        </div>

        <h3 style={heading}>With a model's own tone</h3>
        <div style={row}>
          <Figure caption="Never gold">
            <AncileMark size={44} state="thinking" tone="var(--info)" />
          </Figure>
        </div>

        <h3 style={heading}>The app icon and the favicon, as shipped</h3>
        <div style={row}>
          <Figure caption="App icon, 64 px">
            <img src="/icon-128.svg" width={64} height={64} alt="The NVX Ancile app icon" />
          </Figure>
          <Figure caption="Favicon, 32 px">
            <img src="/favicon.svg" width={32} height={32} alt="The NVX Ancile favicon" />
          </Figure>
          <Figure caption="Favicon, 16 px">
            <img src="/favicon.svg" width={16} height={16} alt="The NVX Ancile favicon at 16 px" />
          </Figure>
        </div>
      </div>
    </Environment>
  );
}

const board = (env: Env) => () => <Board env={env} />;

export default defineStories({
  id: 'aperture.mark',
  title: 'The Pearled mark',
  minTile: [320, 560],
  maturity: 'draft',
  meta: {
    layer: 2,
    intent: 'inspect',
    attention: 'none',
    variants: ['performance', 'beautiful'],
  },
  states: {
    loading: na(`${NA} loading state.`),
    empty: na(`${NA} empty state.`),
    error: na(`${NA} error state.`),
    partial: na(`${NA} partial state.`),
    cancelled: na(`${NA} cancelled state.`),
    offline: na(`${NA} offline state of its own: Offline is drawn on the board.`),
    private: na(`${NA} private state: privacy changes the ground, not the mark.`),
    noKey: na(`${NA} key to be missing.`),
    overBudget: na(`${NA} budget to go over.`),
    modelUnavailable: na(`${NA} model to be unavailable.`),

    free: board({}),
    pro: board({ pro: true }),
    reduced: board({ motion: 'reduced' }),
  },
});
