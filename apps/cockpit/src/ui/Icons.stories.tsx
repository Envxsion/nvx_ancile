/**
 * ------------------------------------------------------------------
 *  Title    |  Stories: the icon family
 *  Ref      |  D13 · docs/brand.md · LI1
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Every icon, at every size it is cut for (12, 16, 20,
 *           |  24 and 32), by family, in both worlds; the animated
 *           |  variants still and playing (draw on, the seal
 *           |  settling, play to stop, the tool cog, the thinking
 *           |  crescent); and the Pro duotone style, whole and
 *           |  subtle. The mark is not an icon and is not here.
 *  How      |  The real <Icon>. States: free, pro (the duotone
 *           |  style), reduced (Reduced motion: the
 *           |  animated variants show their end state). Pro sets
 *           |  data-edition and data-pro-style on <html> for the
 *           |  life of the tile, as the Cockpit does.
 * ------------------------------------------------------------------
 */

import { Button } from '@nvx/aperture';
import { type CSSProperties, type ReactNode, useEffect, useState } from 'react';
import { defineStories, na } from '../../testbed/gallery/define';
import { Icon, type IconMotion } from './Icon';
import { FAMILIES, familyOf, ICON_NAMES, ICON_SIZES, type IconFamily, type IconName } from './icons';

const NA = 'An icon is paint on a surface: it makes no request, so it has no';

const heading: CSSProperties = {
  margin: '14px 0 8px',
  fontSize: 'var(--t-small)',
  fontWeight: 650,
  color: 'var(--ink-2)',
};
const meta: CSSProperties = { fontSize: 'var(--t-meta)', color: 'var(--mute)', overflowWrap: 'anywhere' };
const grid: CSSProperties = {
  display: 'grid',
  gridTemplateColumns: 'repeat(auto-fill, minmax(168px, 1fr))',
  gap: 10,
  minWidth: 0,
};

type Env = { pro?: 'on' | 'subtle'; motion?: 'reduced' };

/** Puts the edition, the Pro style and the motion form on <html> for the life of the tile. */
function Environment({ pro, motion, children }: Env & { children: ReactNode }) {
  useEffect(() => {
    const root = document.documentElement;
    const before = { style: root.dataset.proStyle, motion: root.dataset.motion };
    if (pro) {
      root.dataset.edition = 'pro';
      root.dataset.proStyle = pro;
    }
    if (motion) root.dataset.motion = motion;
    return () => {
      if (pro) {
        delete root.dataset.edition;
        if (before.style) root.dataset.proStyle = before.style;
        else delete root.dataset.proStyle;
      }
      if (motion) {
        if (before.motion) root.dataset.motion = before.motion;
        else delete root.dataset.motion;
      }
    };
  }, [pro, motion]);
  return <>{children}</>;
}

const FAMILY_TITLE: Record<IconFamily, string> = {
  actions: 'Actions',
  navigation: 'Navigation and layout',
  objects: 'Objects',
  signals: 'Signals',
  world: 'World',
  flow: 'Work moving',
  light: 'Light and moments',
  trust: 'Trust, worth and care',
  housekeeping: 'Keeping house',
};

function Cell({ name }: { name: IconName }) {
  return (
    <div
      style={{
        display: 'grid',
        gap: 6,
        padding: 8,
        minWidth: 0,
        border: '1px solid var(--hair)',
        borderRadius: 'var(--r-sm)',
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
        {ICON_SIZES.map((s) => (
          <Icon key={s} name={name} size={s} />
        ))}
      </div>
      <span style={meta} data-text="meta">
        {name}
      </span>
    </div>
  );
}

/** One animated variant: what it is, the icon, and a button that plays it again. */
function Demo({
  title,
  motion,
  name,
  to,
  run,
  loop,
}: {
  title: string;
  motion: IconMotion;
  name: IconName;
  to?: IconName;
  run: number;
  loop?: boolean;
}) {
  const [n, setN] = useState(0);
  const [on, setOn] = useState(false);
  useEffect(() => {
    if (run > 0) {
      setN((v) => v + 1);
      setOn((v) => !v);
    }
  }, [run]);
  const playing = loop ? run > 0 : undefined;
  return (
    <div style={{ display: 'grid', gap: 8, padding: 10, minWidth: 0 }}>
      <strong style={{ fontSize: 'var(--t-small)' }}>{title}</strong>
      <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
        {[16, 24, 32].map((s) => (
          <Icon
            key={`${s}-${n}`}
            name={name}
            size={s}
            motion={motion}
            to={to}
            on={motion === 'morph' ? on : undefined}
            playing={playing}
          />
        ))}
      </div>
      <Button
        size="sm"
        data-demo={`play-${motion}`}
        onClick={() => {
          setN((v) => v + 1);
          setOn((v) => !v);
        }}
      >
        {motion === 'morph' ? 'Switch' : 'Play'}
      </Button>
    </div>
  );
}

function Board({ env, run }: { env: Env; run: number }) {
  const byFamily = (Object.keys(FAMILIES) as IconFamily[]).map((f) => [
    f,
    ICON_NAMES.filter((n) => familyOf(n) === f),
  ]) as [IconFamily, IconName[]][];
  return (
    <Environment {...env}>
      <div
        // The board is taller than the smallest tile, so it scrolls inside its own block, never the page.
        data-scrollable
        role="region"
        aria-label="The icon family"
        // biome-ignore lint/a11y/noNoninteractiveTabindex: a scrolling region must be reachable from the keyboard
        tabIndex={0}
        style={{ padding: 8, minWidth: 0, height: '100%', overflowY: 'auto', scrollPadding: 8 }}
      >
        <h3 style={{ ...heading, marginTop: 0 }}>Animated, and their still end states</h3>
        <div style={grid}>
          <Demo title="Draw on" motion="draw" name="check" run={run} />
          <Demo title="The seal settling" motion="settle" name="seal" run={run} />
          <Demo title="Play to stop" motion="morph" name="play" to="stop" run={run} />
          <Demo title="The tool cog" motion="turn" name="cog" run={run} loop />
          <Demo title="The thinking crescent" motion="wax" name="growth" run={run} loop />
        </div>
        <p style={{ ...meta, margin: '6px 0 0' }} data-text="meta">
          {ICON_NAMES.length} icons at 12, 16, 20, 24 and 32 px
        </p>
        {byFamily.map(([f, names]) => (
          <section key={f} aria-label={FAMILY_TITLE[f]}>
            <h3 style={heading}>
              {FAMILY_TITLE[f]} ({names.length})
            </h3>
            <div style={grid}>
              {names.map((n) => (
                <Cell key={n} name={n} />
              ))}
            </div>
          </section>
        ))}
      </div>
    </Environment>
  );
}

const board = (env: Env, run = 0) => ({
  render: () => <Board env={env} run={run} />,
});

export default defineStories({
  id: 'aperture.icons',
  title: 'The icon family',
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
    offline: na(`${NA} offline state.`),
    private: na(`${NA} private state: privacy changes the ground, not the glyphs.`),
    noKey: na(`${NA} key to be missing.`),
    overBudget: na(`${NA} budget to go over.`),
    modelUnavailable: na(`${NA} model to be unavailable.`),

    free: board({}),
    pro: board({ pro: 'on' }),
    reduced: board({ motion: 'reduced' }),
  },
});
