/**
 * ------------------------------------------------------------------
 *  Title    |  Stories: controls you can read
 *  Ref      |  Clarity pass (25 Nov) · design note: clarity pass
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  The three Aperture parts the clarity pass added or
 *           |  changed, side by side: IconButton (labelled, with its
 *           |  tooltip and shortcut, never under 32 px), Segmented
 *           |  (the chosen option unmistakable in both worlds) and
 *           |  Section (a titled, captioned, hairlined block, open and
 *           |  folded).
 *  How      |  Live components on one board. `tip` hovers an icon
 *           |  button so the tooltip is drawn; `hardText` puts the
 *           |  gallery's hardest words in every part.
 * ------------------------------------------------------------------
 */

import { IconButton, Section, Sections, Segmented } from '@nvx/aperture';
import { useState } from 'react';
import { defineStories, na } from '../../testbed/gallery/define';
import type { Step, StoryCtx } from '../../testbed/gallery/types';
import { Board, dataStatesNa, Group } from './familyBoard';
import { Icon } from './Icon';

type Mode = 'rest' | 'hard' | 'folded';

function Clarity({ c, mode }: { c: StoryCtx; mode: Mode }) {
  const hard = mode === 'hard';
  const [world, setWorld] = useState<'day' | 'night' | 'schedule'>('night');
  const [effects, setEffects] = useState<'auto' | 'performance' | 'balanced' | 'beautiful'>('balanced');
  const [open, setOpen] = useState(mode === 'folded');
  return (
    <Board label="Controls you can read">
      <Group title="Icon buttons: a name, a tooltip, never under 32 px">
        <IconButton label="Search" shortcut="Ctrl K" data-demo="tip">
          <Icon name="search" size={16} />
        </IconButton>
        <IconButton label={hard ? c.str.label : 'Filters'} size="sm">
          <Icon name="filter" size={14} />
        </IconButton>
        <IconButton label="Close" size="xs">
          <Icon name="close" size={12} />
        </IconButton>
        <IconButton label="Settings" shortcut="Ctrl ," disabled>
          <Icon name="settings" size={16} />
        </IconButton>
      </Group>
      <Group title="The chosen option, at a glance" column>
        <Segmented
          label="World"
          value={world}
          onChange={setWorld}
          options={[
            { value: 'day', label: 'Day' },
            { value: 'night', label: hard ? c.str.label : 'Night' },
            { value: 'schedule', label: 'Day and night' },
          ]}
        />
        <Segmented
          size="sm"
          label="Effects"
          value={effects}
          onChange={setEffects}
          options={[
            { value: 'auto', label: 'Auto' },
            { value: 'performance', label: 'Performance' },
            { value: 'balanced', label: 'Balanced' },
            { value: 'beautiful', label: 'Beautiful' },
          ]}
        />
      </Group>
      <Group title="Sections" column>
        <Sections>
          <Section
            title="Effects"
            caption={hard ? c.str.paragraph : 'How richly blur, light and motion are drawn.'}
          >
            <p style={{ margin: 0, fontSize: 'var(--t-small)', color: 'var(--ink-2)' }}>
              Auto uses Balanced on this computer.
            </p>
          </Section>
          <Section
            title="Type"
            collapsible
            open={open}
            onToggle={() => setOpen((o) => !o)}
            summary="Interface font, heading width, data font"
          >
            <p style={{ margin: 0, padding: 16, fontSize: 'var(--t-small)' }}>Fonts and widths.</p>
          </Section>
        </Sections>
      </Group>
    </Board>
  );
}

const state = (mode: Mode, play?: Step[]) => ({
  render: (c: StoryCtx) => <Clarity c={c} mode={mode} />,
  ...(play ? { play } : {}),
});

export default defineStories({
  id: 'aperture.clarity',
  title: 'Controls you can read',
  minTile: [240, 240],
  maturity: 'draft',
  meta: { layer: 2, intent: 'write', attention: 'none', loaded: 'rest' },
  states: {
    ...dataStatesNa,
    loading: na('These parts hold no data: a screen that loads shows its own skeleton.'),
    empty: na('A control or a section is never empty: it always names itself.'),
    error: na('These parts hold no data: what failed is said by the screen that holds them.'),

    rest: state('rest'),
    tip: state('rest', [{ do: 'hover', target: '[data-demo="tip"]' }]),
    folded: state('folded'),
    hardText: state('hard'),
  },
});
