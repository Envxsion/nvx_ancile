/**
 * ------------------------------------------------------------------
 *  Title    |  Stories: the bars family
 *  Ref      |  UO1d · contracts/barsListsTables.ts (aperture.bars)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  A toolbar in every state the contract declares: rest,
 *           |  hover, press, focus, selected, disabled, hard text, the
 *           |  attention and warn tones, and a bar too narrow for its
 *           |  parts, whose last parts sit in the More menu.
 *  How      |  Live bars; hover, press and focus come from the real input.
 * ------------------------------------------------------------------
 */

import { Bar, BarOverflow, BarSegment, BarSeparator, BarSpacer } from '@nvx/aperture';
import { defineStories, na } from '../../testbed/gallery/define';
import type { Step, StoryCtx } from '../../testbed/gallery/types';
import { bars as contract } from '../contracts/barsListsTables';
import { Board, dataStatesNa, Group } from './familyBoard';
import { Icon } from './Icon';

type Mode = 'rest' | 'selected' | 'disabled' | 'hard' | 'attention' | 'overflow';

function BarsBoard({ c, mode }: { c: StoryCtx; mode: Mode }) {
  const none = () => undefined;
  const items = [
    {
      id: 'model',
      label: 'Model',
      node: <BarSegment>{mode === 'hard' ? c.str.label : 'Model'}</BarSegment>,
      onSelect: none,
    },
    { id: 'usage', label: 'Usage', node: <BarSegment>Usage</BarSegment>, onSelect: none },
    { id: 'repo', label: 'Repository', node: <BarSegment>Repository</BarSegment>, onSelect: none },
    { id: 'node', label: 'GPU node', node: <BarSegment>GPU node</BarSegment>, onSelect: none },
  ];
  return (
    <Board label="Bars">
      <Group title="Toolbar" column>
        <div style={{ minWidth: 0, width: '100%' }}>
          <Bar label="Sources toolbar" form="tool">
            <BarSegment selected={mode === 'selected'}>
              <Icon name="file" size={14} />
              <span>All</span>
            </BarSegment>
            <BarSegment tone={mode === 'attention' ? 'attention' : undefined}>
              {mode === 'hard' ? c.str.label : 'Needs review'}
            </BarSegment>
            <BarSeparator />
            <BarSegment static>12 sources</BarSegment>
            <BarSpacer />
            <BarSegment disabled={mode === 'disabled'}>Add source</BarSegment>
          </Bar>
        </div>
      </Group>
      {mode === 'attention' ? (
        <Group title="Notice" column>
          <Bar label="Notices" form="status">
            <BarSegment tone="warn" static>
              Demo data
            </BarSegment>
            <BarSegment tone="attention">2 approvals waiting</BarSegment>
          </Bar>
        </Group>
      ) : null}
      {mode === 'overflow' ? (
        <Group title="A short bar folds its last parts" column>
          <div style={{ minWidth: 0, width: '100%' }}>
            <Bar label="Status" form="status">
              <BarOverflow items={items} limit={2} />
            </Bar>
          </div>
        </Group>
      ) : null}
    </Board>
  );
}

const state = (mode: Mode, play?: Step[]) => ({
  render: (c: StoryCtx) => <BarsBoard c={c} mode={mode} />,
  ...(play ? { play } : {}),
});

export default defineStories({
  id: 'aperture.bars',
  title: 'Bars',
  minTile: [240, 240],
  maturity: 'draft',
  contract,
  meta: { layer: 2, intent: 'inspect', attention: 'none', loaded: 'rest' },
  states: {
    ...dataStatesNa,
    loading: na('A bar is drawn at once; a part that waits shows its own wait.'),
    empty: na('A bar with nothing in it is not drawn.'),
    error: na('A bar cannot fail: a part that can says so in its own words.'),

    rest: state('rest'),
    hover: state('rest', [{ do: 'hover', target: '[role="toolbar"] button:nth-child(2)' }]),
    press: state('rest', [{ do: 'hold', target: '[role="toolbar"] button:nth-child(2)' }]),
    focus: state('rest', [{ do: 'focus', target: '[role="toolbar"] button:nth-child(1)' }]),
    selected: state('selected'),
    disabled: state('disabled'),
    hardText: state('hard'),
    attention: state('attention'),
    overflow: state('overflow'),
  },
});
