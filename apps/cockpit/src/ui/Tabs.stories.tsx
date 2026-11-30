/**
 * ------------------------------------------------------------------
 *  Title    |  Stories: the tabs family
 *  Ref      |  UO1a · contracts/families.ts (aperture.tabs)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Top tabs, side tabs and the pill group used as tabs,
 *           |  in every state the contract declares: rest, hover,
 *           |  press, focus, disabled, selected, hard text, the three
 *           |  forms, and a row too long for its tile.
 *  How      |  Live tab rows (a click or an arrow key moves the
 *           |  choice); hover, press and focus come from the real input.
 * ------------------------------------------------------------------
 */

import { type TabItem, Tabs, type TabsForm } from '@nvx/aperture';
import { useState } from 'react';
import { defineStories, na } from '../../testbed/gallery/define';
import type { Step, StoryCtx } from '../../testbed/gallery/types';
import { tabs as contract } from '../contracts/families';
import { Board, dataStatesNa, Group } from './familyBoard';
import { Icon } from './Icon';

type Mode = 'rest' | 'second' | 'disabled' | 'hard' | 'forms' | 'overflow';

function Row({
  form,
  items,
  start,
  label,
  demo,
}: {
  form?: TabsForm;
  items: TabItem<string>[];
  start: string;
  label: string;
  demo?: boolean;
}) {
  const [v, setV] = useState(start);
  return (
    <div data-demo={demo ? 'tabs' : undefined} style={{ minWidth: 0, width: '100%' }}>
      <Tabs form={form} label={label} value={v} onChange={setV} tabs={items} />
    </div>
  );
}

function TabsBoard({ c, mode }: { c: StoryCtx; mode: Mode }) {
  const hard = mode === 'hard';
  const items: TabItem<string>[] = [
    { id: 'files', label: 'Files', icon: <Icon name="file" size={14} /> },
    { id: 'inbox', label: hard ? c.str.label : 'Inbox', icon: <Icon name="memory" size={14} />, count: 3 },
    { id: 'history', label: 'History', icon: <Icon name="clock" size={14} />, disabled: mode === 'disabled' },
  ];
  const start = mode === 'second' ? 'inbox' : 'files';
  const many = Array.from({ length: 9 }, (_, i) => ({
    id: `t${i}`,
    label: i === 4 ? c.str.title : `Source ${i + 1}`,
  }));
  return (
    <Board label="Tabs">
      <Group title="Top" column>
        <Row items={items} start={start} label="Memory" demo />
      </Group>
      {mode === 'forms' || mode === 'disabled' || mode === 'second' ? (
        <>
          <Group title="Pills" column>
            <Row
              form="pills"
              start={mode === 'second' ? 'edit' : 'read'}
              label="View"
              items={[
                { id: 'read', label: 'Entries' },
                { id: 'edit', label: 'Edit', disabled: mode === 'disabled' },
                { id: 'history', label: 'History' },
              ]}
            />
          </Group>
          <Group title="Side" column>
            <div style={{ maxWidth: 220 }}>
              <Row
                form="side"
                start={mode === 'second' ? 'models' : 'look'}
                label="Settings"
                items={[
                  { id: 'look', label: 'Look' },
                  { id: 'models', label: 'Models and spending' },
                  { id: 'privacy', label: 'Privacy', disabled: mode === 'disabled' },
                ]}
              />
            </div>
          </Group>
        </>
      ) : null}
      {mode === 'overflow' || hard ? (
        <Group title="A long row scrolls inside itself" column>
          <Row items={many} start="t0" label="Sources" />
        </Group>
      ) : null}
    </Board>
  );
}

const state = (mode: Mode, play?: Step[]) => ({
  render: (c: StoryCtx) => <TabsBoard c={c} mode={mode} />,
  ...(play ? { play } : {}),
});

export default defineStories({
  id: 'aperture.tabs',
  title: 'Tabs',
  minTile: [240, 240],
  maturity: 'draft',
  contract,
  meta: { layer: 2, intent: 'inspect', attention: 'none', loaded: 'rest' },
  states: {
    ...dataStatesNa,
    loading: na('A tab row is drawn at once; the panel under it shows its own loading.'),
    empty: na('A tab row always has at least one tab, or it is not drawn.'),
    error: na('A tab cannot fail: the panel it opens says what went wrong.'),

    rest: state('rest'),
    hover: state('rest', [{ do: 'hover', target: '[data-demo="tabs"] [role="tab"]:nth-child(2)' }]),
    press: state('rest', [{ do: 'hold', target: '[data-demo="tabs"] [role="tab"]:nth-child(3)' }]),
    focus: state('rest', [{ do: 'focus', target: '[data-demo="tabs"] [role="tab"][aria-selected="true"]' }]),
    disabled: state('disabled'),
    selected: state('second'),
    hardText: state('hard'),
    forms: state('forms'),
    overflow: state('overflow'),
  },
});
