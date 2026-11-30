/**
 * ------------------------------------------------------------------
 *  Title    |  Stories: the tile tab strip
 *  Ref      |  UO1e · contracts/tiletabs.ts (aperture.tiletabs)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  A tile head with its tabs in every state the contract
 *           |  declares: rest, hover, press, focus, active, dirty,
 *           |  closing, overflow (the menu of every tab) and hard text.
 *  How      |  Real TileTabs inside a real Tile head; hover, press and
 *           |  focus come from the real input.
 * ------------------------------------------------------------------
 */

import { IconButton, Tile, TileTab, TileTabs } from '@nvx/aperture';
import { useState } from 'react';
import { defineStories, na } from '../../testbed/gallery/define';
import type { Step, StoryCtx } from '../../testbed/gallery/types';
import { tileTabs as contract } from '../contracts/tiletabs';
import { dataStatesNa } from './familyBoard';
import { Icon } from './Icon';

type Mode = 'rest' | 'dirty' | 'closing' | 'overflow' | 'hard';

const NAMES = ['Thread', 'Sources', 'Notes', 'Evidence'];

function Strip({ c, mode }: { c: StoryCtx; mode: Mode }) {
  const [on, setOn] = useState(0);
  const names =
    mode === 'hard' ? [c.str.title, 'Sources'] : mode === 'overflow' ? [...NAMES, ...NAMES] : NAMES;
  return (
    <Tile
      intent="read"
      minSize={{ w: 160, h: 120 }}
      focused={mode === 'rest'}
      className="ws-pane"
      style={{ position: 'relative', minHeight: 96, margin: 12 }}
      headProps={{ className: 'ws-head', style: { height: 'max(32px, var(--ctl, 24px))' } }}
      head={
        <>
          <TileTabs
            label="Pane tabs"
            forceOverflow={mode === 'overflow'}
            more={
              <IconButton type="button" size="sm" label="All tabs">
                <Icon name="chevronDown" size={14} />
              </IconButton>
            }
          >
            {names.map((n, i) => (
              <TileTab
                // biome-ignore lint/suspicious/noArrayIndexKey: names repeat in the overflow demo
                key={`${n}-${i}`}
                active={i === on}
                label={n}
                icon={<Icon name="thread" size={14} />}
                title={n}
                dirty={mode === 'dirty' && i === 1}
                closing={mode === 'closing' && i === 1}
                onSelect={() => setOn(i)}
                onClose={() => {}}
                closeLabel={`Close ${n}`}
                buttonProps={{ 'data-demo': i === 0 ? 'first' : i === 1 ? 'second' : undefined }}
              />
            ))}
          </TileTabs>
          <span className="ws-head__grip" aria-hidden="true" />
        </>
      }
    >
      <p style={{ margin: 0, padding: 12 }}>The tab strip draws in the tile’s head.</p>
    </Tile>
  );
}

const state = (mode: Mode, play?: Step[]) => ({
  render: (c: StoryCtx) => <Strip c={c} mode={mode} />,
  ...(play ? { play } : {}),
});

export default defineStories({
  id: 'aperture.tiletabs',
  title: 'Tile tabs',
  minTile: [240, 160],
  maturity: 'draft',
  contract,
  meta: {
    layer: 2,
    intent: 'read',
    attention: 'none',
    loaded: 'rest',
    variants: ['performance', 'beautiful'],
  },
  states: {
    ...dataStatesNa,
    loading: na('Tabs draw at once; the surface under them shows its own loading.'),
    empty: na('A strip with no tabs is not drawn.'),
    error: na('A strip cannot fail on its own; the surface says what went wrong.'),

    rest: state('rest'),
    hover: state('rest', [{ do: 'hover', target: '[data-demo="second"]' }]),
    press: state('rest', [{ do: 'hold', target: '[data-demo="second"]' }]),
    focus: state('rest', [{ do: 'focus', target: '[data-demo="first"]' }]),
    hardText: state('hard'),
    active: state('rest'),
    dirty: state('dirty'),
    closing: state('closing'),
    overflow: state('overflow'),
  },
});
