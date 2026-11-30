/**
 * ------------------------------------------------------------------
 *  Title    |  Stories: the toggles family
 *  Ref      |  UO1a · contracts/families.ts (aperture.toggles)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Switch, checkbox, radio group, segmented choice and a
 *           |  bare native checkbox and radio, in every state the
 *           |  contract declares: rest, hover, press, focus, disabled,
 *           |  selected (on), mixed and hard text.
 *  How      |  Each board holds live components (a click changes
 *           |  them); hover, press and focus come from the real input.
 * ------------------------------------------------------------------
 */

import { Checkbox, RadioGroup, Segmented, Switch } from '@nvx/aperture';
import { type CSSProperties, useState } from 'react';
import { defineStories, na } from '../../testbed/gallery/define';
import type { Step, StoryCtx } from '../../testbed/gallery/types';
import { toggles } from '../contracts/families';
import { Board, dataStatesNa, Group } from './familyBoard';
import { Icon } from './Icon';

type Mode = 'rest' | 'disabled' | 'on' | 'mixed' | 'hard';

const line: CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  gap: 10,
  minWidth: 0,
  fontSize: 'var(--t-ui)',
  color: 'var(--ink)',
};

function Toggles({ c, mode }: { c: StoryCtx; mode: Mode }) {
  const on = mode === 'on';
  const off = mode === 'disabled';
  const [sync, setSync] = useState(on);
  const [keep, setKeep] = useState<boolean | 'mixed'>(mode === 'mixed' ? 'mixed' : on);
  const [scope, setScope] = useState<'once' | 'thread' | 'notebook'>(on ? 'notebook' : 'once');
  const [world, setWorld] = useState<'day' | 'night' | 'auto'>(on ? 'night' : 'day');
  const hard = mode === 'hard';
  return (
    <Board label="Switches and choices">
      <Group title="Switch">
        <span style={line}>
          <Switch checked={sync} onChange={setSync} label="Sync settings" disabled={off} data-demo="switch" />
          <span>{hard ? c.str.label : 'Sync settings'}</span>
        </span>
        <span style={line}>
          <Switch checked={!sync} onChange={(v) => setSync(!v)} label="Share stats" disabled={off} />
          <span>Share stats</span>
        </span>
      </Group>
      <Group title="Checkbox">
        <Checkbox checked={keep} onChange={setKeep} disabled={off} data-demo="check">
          {hard ? c.str.title : 'Every source'}
        </Checkbox>
        <Checkbox checked={keep === true} onChange={(v) => setKeep(v)} label="Select row" disabled={off} />
        <label style={line}>
          <input type="checkbox" defaultChecked={on} disabled={off} />
          <span>Stop over SSH</span>
        </label>
      </Group>
      <Group title="One of a few" column>
        <RadioGroup
          label="Remember"
          value={scope}
          onChange={setScope}
          disabled={off}
          options={[
            { value: 'once', label: 'Just this once' },
            {
              value: 'thread',
              label: 'For this thread',
              hint: hard ? c.str.paragraph : 'Until you close it',
            },
            { value: 'notebook', label: 'For this notebook' },
          ]}
        />
        <label style={line}>
          <input type="radio" name="native-demo" defaultChecked={!on} disabled={off} />
          <span>Keep mine</span>
        </label>
        <label style={line}>
          <input type="radio" name="native-demo" defaultChecked={on} disabled={off} />
          <span>Keep theirs</span>
        </label>
      </Group>
      <Group title="Segmented">
        <Segmented
          label="World"
          value={world}
          onChange={setWorld}
          disabled={off}
          options={[
            { value: 'day', label: 'Day', icon: <Icon name="sun" size={13} /> },
            { value: 'night', label: hard ? c.str.label : 'Night', icon: <Icon name="moon" size={13} /> },
            { value: 'auto', label: 'Match this computer' },
          ]}
        />
        <Segmented
          size="sm"
          label="Density"
          value="comfy"
          onChange={() => {}}
          options={[
            { value: 'compact', label: 'Compact' },
            { value: 'comfy', label: 'Comfortable' },
          ]}
        />
      </Group>
    </Board>
  );
}

const state = (mode: Mode, play?: Step[]) => ({
  render: (c: StoryCtx) => <Toggles c={c} mode={mode} />,
  ...(play ? { play } : {}),
});

export default defineStories({
  id: 'aperture.toggles',
  title: 'Switches and choices',
  minTile: [240, 240],
  maturity: 'draft',
  contract: toggles,
  meta: { layer: 2, intent: 'write', attention: 'none', loaded: 'rest' },
  states: {
    ...dataStatesNa,
    loading: na('A toggle changes at once; the screen that saves it shows any wait.'),
    empty: na('A switch is always on or off and a group always has its options.'),
    error: na('A toggle cannot be wrong on its own: the screen says what failed to save.'),

    rest: state('rest'),
    hover: state('rest', [{ do: 'hover', target: '[data-demo="switch"]' }]),
    press: state('rest', [{ do: 'hold', target: '[data-demo="check"]' }]),
    focus: state('rest', [{ do: 'focus', target: '[data-demo="check"]' }]),
    disabled: state('disabled'),
    selected: state('on'),
    mixed: state('mixed'),
    hardText: state('hard'),
  },
});
