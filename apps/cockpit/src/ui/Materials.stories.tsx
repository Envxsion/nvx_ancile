/**
 * ------------------------------------------------------------------
 *  Title    |  Stories: the materials
 *  Ref      |  DX3 (§3 States) · LI1
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Every recipe of the material language in Aperture
 *           |  (materials.css, <Slab>), in every state it has: the
 *           |  slab in each cut, layer and material, the Pro and
 *           |  private edges, live and moving; the control, the
 *           |  primary control and the keycap; the scrollbar. Rest,
 *           |  hover, press, focus, unavailable, and the board again
 *           |  with every slab live, moving or private.
 *  How      |  One board, drawn per state. `meta.variants` runs every
 *           |  state again in Performance, Beautiful and Reduced
 *           |  transparency, in both worlds. The checks that matter
 *           |  here: the focus ring sits inside the cut corner (the
 *           |  Tab walk fails on a ring a clip-path cuts off), no
 *           |  more than 6 surfaces blur what is behind them, and no
 *           |  layout fault. Air slabs sit on a striped ground, so
 *           |  the frosting can be seen.
 * ------------------------------------------------------------------
 */

import { Button, Slab, type SlabCut, type SlabLayer, type SlabMaterial } from '@nvx/aperture';
import type { CSSProperties } from 'react';
import { defineStories, na } from '../../testbed/gallery/define';
import type { Step, StoryCtx } from '../../testbed/gallery/types';

type Mode = 'rest' | 'press' | 'unavailable' | 'moving' | 'live' | 'private' | 'scrolling';

const NA = 'A material is paint on a surface: it makes no request, so it has no';

const grid: CSSProperties = {
  display: 'grid',
  gridTemplateColumns: 'repeat(auto-fill, minmax(104px, 1fr))',
  gap: 18,
  minWidth: 0,
};
const heading: CSSProperties = {
  margin: '14px 0 8px',
  fontSize: 'var(--t-small)',
  fontWeight: 650,
  color: 'var(--ink-2)',
};
// The ground the frosting shows: ink at low alpha, so it is a token and works in both worlds.
const stripes: CSSProperties = {
  padding: 12,
  background: 'repeating-linear-gradient(135deg, rgb(var(--ink-rgb) / 0.16) 0 10px, transparent 10px 20px)',
};
const body: CSSProperties = { padding: 10, display: 'grid', gap: 2, minWidth: 0, overflowWrap: 'anywhere' };

interface SlabSpec {
  name: string;
  cut?: SlabCut;
  layer?: SlabLayer;
  material?: SlabMaterial;
  live?: boolean;
  edition?: 'free' | 'pro';
  privacy?: 'public' | 'private';
  moving?: boolean;
  /** Reachable with Tab, so the walk checks its ring. One per recipe is enough: the ring is the same CSS. */
  focus?: boolean;
  demo?: string;
}

function Board({ c, mode }: { c: StoryCtx; mode: Mode }) {
  const slab = (s: SlabSpec) => (
    <Slab
      key={s.name}
      cut={s.cut}
      layer={s.layer}
      material={s.material}
      live={mode === 'live' || s.live}
      moving={mode === 'moving' || s.moving}
      edition={s.edition}
      privacy={mode === 'private' ? 'private' : s.privacy}
      faceProps={{
        ...(s.focus ? { tabIndex: 0 } : {}),
        role: 'group',
        'aria-label': s.name,
        ...(s.demo ? { 'data-demo': s.demo } : {}),
      }}
    >
      <div style={body}>
        <span style={{ fontSize: 'var(--t-small)', fontWeight: 650 }}>{s.name}</span>
      </div>
    </Slab>
  );
  const off = mode === 'unavailable';
  const pressed = mode === 'press';
  const label = c.hard ? c.str.label : 'Start node';
  const items = c.list({ normal: 12, hard: 12 }, (i) => (i === 3 ? c.str.title : `Row ${i + 1}`));

  return (
    <div
      // The board is taller than the smallest tile, so it scrolls inside its own block, never the page.
      data-scrollable
      role="region"
      aria-label="Materials"
      // biome-ignore lint/a11y/noNoninteractiveTabindex: a scrolling region must be reachable from the keyboard
      tabIndex={0}
      style={{ padding: 8, minWidth: 0, height: '100%', overflowY: 'auto', scrollPadding: 8 }}
    >
      <h3 style={{ ...heading, marginTop: 0 }}>Cut</h3>
      <div style={grid}>
        {slab({ name: 'xs 3', cut: 'xs', focus: true })}
        {slab({ name: 's 6', cut: 's' })}
        {slab({ name: 'm 10', cut: 'm', focus: true, demo: 'focus-slab' })}
        {slab({ name: 'l 14', cut: 'l', focus: true })}
      </div>

      <h3 style={heading}>Layer</h3>
      <div style={grid}>
        {slab({ name: 'Layer 2', layer: 2 })}
        {slab({ name: 'Layer 3', layer: 3 })}
        {slab({ name: 'Layer 4', layer: 4 })}
      </div>

      <h3 style={heading}>Material</h3>
      <div style={grid}>
        {slab({ name: 'Solid' })}
        {slab({ name: 'Raise', material: 'raise' })}
      </div>
      <div style={{ ...stripes, marginTop: 14 }}>
        <div style={grid}>
          {slab({ name: 'Air 2', material: 'air' })}
          {slab({ name: 'Air 3', material: 'air', layer: 3, focus: true })}
          {slab({ name: 'Air 4', material: 'air', layer: 4 })}
        </div>
      </div>

      <h3 style={heading}>Edges</h3>
      <div style={{ ...grid, paddingTop: 6 }}>
        {slab({ name: 'Pro', edition: 'pro', focus: true })}
        {slab({ name: 'Private', privacy: 'private', focus: true })}
        {slab({ name: 'Both', edition: 'pro', privacy: 'private', focus: true })}
      </div>

      <h3 style={heading}>Live and moving</h3>
      <div style={stripes}>
        <div style={grid}>
          {slab({ name: 'Live', live: true })}
          {slab({ name: 'Live air', live: true, material: 'air', focus: true })}
          {slab({ name: 'Moving', moving: true, material: 'air' })}
        </div>
      </div>

      <h3 style={heading}>Content</h3>
      <Slab faceProps={{ tabIndex: 0, role: 'group', 'aria-label': 'A tile with content' }}>
        <div style={body}>
          <strong style={{ fontSize: 'var(--t-small)' }}>{c.str.title}</strong>
          <span style={{ fontSize: 'var(--t-small)' }}>{c.str.paragraph}</span>
        </div>
      </Slab>

      <h3 style={heading}>Controls</h3>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 14, alignItems: 'center', padding: 4 }}>
        <Button data-demo="ctl" disabled={off}>
          {label}
        </Button>
        <Button variant="primary" data-demo="primary" disabled={off}>
          {label}
        </Button>
        <Button aria-pressed={pressed}>Pinned</Button>
        <Button aria-disabled="true">Locked</Button>
        <Button size="sm" disabled={off}>
          Small
        </Button>
        <span style={{ display: 'inline-flex', gap: 4, alignItems: 'center' }}>
          <kbd className="m-key">Ctrl</kbd>
          <kbd className="m-key">K</kbd>
        </span>
      </div>

      <h3 style={heading}>Scrollbar</h3>
      <div
        className="m-scroll"
        data-scrolling={mode === 'scrolling' ? '' : undefined}
        role="region"
        aria-label="Scrollbar sample"
        // biome-ignore lint/a11y/noNoninteractiveTabindex: a scrolling region must be reachable from the keyboard
        tabIndex={0}
        style={{ maxHeight: 96, overflow: 'auto', minWidth: 0 }}
      >
        {items.map((row) => (
          <p
            key={row}
            style={{ margin: 0, padding: '2px 8px', fontSize: 'var(--t-small)', overflowWrap: 'anywhere' }}
          >
            {row}
          </p>
        ))}
      </div>
    </div>
  );
}

// A state: the board in a mode, and the real input that puts one control in its hover, press or focus look.
const state = (mode: Mode, play?: Step[]) => ({
  render: (c: StoryCtx) => <Board c={c} mode={mode} />,
  ...(play ? { play } : {}),
});

export default defineStories({
  id: 'aperture.materials',
  title: 'Materials',
  minTile: [240, 240],
  maturity: 'draft',
  meta: {
    layer: 2,
    intent: 'inspect',
    attention: 'none',
    variants: ['performance', 'beautiful', 'reduced-transparency'],
  },
  states: {
    loading: na(`${NA} loading state. Skeletons are a component (DX5).`),
    empty: na(`${NA} empty state.`),
    error: na(`${NA} error state.`),
    partial: na(`${NA} partial state.`),
    cancelled: na(`${NA} cancelled state.`),
    offline: na(`${NA} offline state.`),
    // The private state of a tile is its edge: the board again, with every slab wearing it.
    private: state('private'),
    noKey: na(`${NA} key to be missing.`),
    overBudget: na(`${NA} budget to go over.`),
    modelUnavailable: na(`${NA} model to be unavailable.`),

    rest: state('rest'),
    hover: state('rest', [{ do: 'hover', target: '[data-demo="ctl"]' }]),
    press: state('press', [{ do: 'hold', target: '[data-demo="primary"]' }]),
    focus: state('rest', [{ do: 'focus', target: '[data-demo="focus-slab"]' }]),
    focusControl: state('rest', [{ do: 'focus', target: '[data-demo="ctl"]' }]),
    unavailable: state('unavailable'),
    live: state('live'),
    moving: state('moving'),
    scrolling: state('scrolling'),
  },
});
