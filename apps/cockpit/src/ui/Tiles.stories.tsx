/**
 * ------------------------------------------------------------------
 *  Title    |  Stories: the tile family
 *  Ref      |  UO1c · contracts/tiles.ts (aperture.tiles)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Two tiles side by side, as the workspace draws them,
 *           |  in every state the contract declares: rest, hover
 *           |  (dock marks), press (the dip), focus (the line along
 *           |  the top), held, hard text, private, Pro and live.
 *  How      |  Real Tiles with a head of plain tabs and an action;
 *           |  hover, press and focus come from the real input.
 * ------------------------------------------------------------------
 */

import { IconButton, Tile, type TileProps, TileTab, TileTabs } from '@nvx/aperture';
import { defineStories, na } from '../../testbed/gallery/define';
import type { Step, StoryCtx } from '../../testbed/gallery/types';
import { tiles as contract } from '../contracts/tiles';
import { dataStatesNa } from './familyBoard';
import { Icon } from './Icon';

type Mode = 'rest' | 'focus' | 'held' | 'hard' | 'private' | 'pro' | 'live';

function Head({ name, demo }: { name: string; demo?: string }) {
  return (
    <>
      {/* The workspace's own head: a strip of tabs that scrolls inside itself, the grip, the pane menu. */}
      <TileTabs label={`${name}: tabs`}>
        <TileTab
          active
          label={name}
          icon={<Icon name="thread" size={14} />}
          title={name}
          onSelect={() => {}}
          buttonProps={{ 'data-demo': demo }}
        />
      </TileTabs>
      <span className="ws-head__grip" aria-hidden="true" />
      <IconButton
        type="button"
        size="sm"
        className="ws-head__more"
        label={`${name}: pane menu`}
        tip={false}
        title="Pane menu"
      >
        <Icon name="more" size={14} />
      </IconButton>
    </>
  );
}

function Pair({ c, mode }: { c: StoryCtx; mode: Mode }) {
  const hard = mode === 'hard';
  const common = (focused: boolean): Partial<TileProps> => ({
    privacy: mode === 'private' ? 'private' : 'public',
    edition: mode === 'pro' ? 'pro' : 'free',
    live: mode === 'live' && focused,
    focused: (mode === 'focus' || mode === 'live' || mode === 'held') && focused,
  });
  return (
    <div
      style={{
        display: 'grid',
        gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))',
        gap: 6,
        padding: 12,
        height: '100%',
        minWidth: 0,
        boxSizing: 'border-box',
      }}
    >
      <Tile
        intent="read"
        minSize={{ w: 360, h: 280 }}
        {...common(true)}
        held={mode === 'held'}
        headProps={{ className: 'ws-head', style: { height: 'max(32px, var(--ctl, 24px))' } }}
        head={<Head name={hard ? c.str.title : 'Calibration drift after rain'} demo="first" />}
        className="ws-pane"
        style={{ position: 'relative', minHeight: 140 }}
      >
        <p style={{ margin: 0, padding: 12, overflowWrap: 'anywhere' }}>
          {hard ? c.str.paragraph : 'The gauge read 4 mm high after each storm.'}
        </p>
      </Tile>
      <Tile
        intent="inspect"
        minSize={{ w: 240, h: 200 }}
        {...common(false)}
        headProps={{ className: 'ws-head', style: { height: 'max(32px, var(--ctl, 24px))' } }}
        head={<Head name="Sources" />}
        className="ws-pane"
        style={{ position: 'relative', minHeight: 140 }}
      >
        <p style={{ margin: 0, padding: 12 }}>3 sources</p>
      </Tile>
    </div>
  );
}

const state = (mode: Mode, play?: Step[]) => ({
  render: (c: StoryCtx) => <Pair c={c} mode={mode} />,
  ...(play ? { play } : {}),
});

export default defineStories({
  id: 'aperture.tiles',
  title: 'Tiles',
  minTile: [240, 240],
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
    private: state('private'),
    loading: na('A tile draws at once; the surface inside shows its own loading.'),
    empty: na('A tile always holds a surface; an empty one is the surface’s own state.'),
    error: na('A tile cannot fail on its own: the surface inside says what went wrong.'),

    rest: state('rest'),
    hover: state('rest', [{ do: 'hover', target: '[data-demo="first"]' }]),
    press: state('rest', [{ do: 'hold', target: '[data-demo="first"]' }]),
    focus: state('focus', [{ do: 'focus', target: '[data-demo="first"]' }]),
    dragging: state('held'),
    hardText: state('hard'),
    pro: state('pro'),
    live: state('live'),
  },
});
