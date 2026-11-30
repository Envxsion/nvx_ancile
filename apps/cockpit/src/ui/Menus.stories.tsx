/**
 * ------------------------------------------------------------------
 *  Title    |  Stories: the menus family
 *  Ref      |  UO1b · contracts/layers.ts (aperture.menus)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Every state the menus contract declares: open at rest,
 *           |  an item under the pointer, pressed, reached by the
 *           |  keyboard, disabled, ticked and chosen, a danger item, a
 *           |  submenu open, long words, and the frame it closes from.
 *  How      |  A real click on the trigger opens the menu (Radix opens
 *           |  on the press); hover, hold and the arrow keys come from
 *           |  the real input. The menu is portalled, so it is a stage.
 * ------------------------------------------------------------------
 */

import { Button, DropdownMenu as DM } from '@nvx/aperture';
import { useState } from 'react';
import { defineStories, na } from '../../testbed/gallery/define';
import type { Step, StoryCtx } from '../../testbed/gallery/types';
import { menus } from '../contracts/layers';
import { dataStatesNa } from './familyBoard';
import { Icon } from './Icon';
import { Kbd } from './primitives';

const none = () => undefined;
const stage = { width: 200, at: ['tl', 'centre'] } as const;

function Demo({ c, closing = false }: { c: StoryCtx; closing?: boolean }) {
  const [sort, setSort] = useState('date');
  const [pinned, setPinned] = useState(true);
  return (
    <DM.Root modal={false}>
      <DM.Trigger asChild>
        <Button menu data-demo="trigger">
          Notebook
        </Button>
      </DM.Trigger>
      <DM.Portal>
        <DM.Content align="start" {...(closing ? { style: { animation: 'none', opacity: 0.6 } } : {})}>
          <DM.Label>{c.hard ? c.str.label : 'This notebook'}</DM.Label>
          <DM.Item onSelect={none} data-demo="first">
            <Icon name="copy" size={14} />
            <DM.Text>{c.hard ? c.str.title : 'Copy link'}</DM.Text>
            <DM.Shortcut>
              <Kbd keys="mod+shift+c" />
            </DM.Shortcut>
          </DM.Item>
          <DM.Item onSelect={none}>
            <Icon name="branch" size={14} />
            <DM.Text>Branch from here</DM.Text>
            <DM.Detail>{c.hard ? c.str.german : 'main'}</DM.Detail>
          </DM.Item>
          <DM.Item onSelect={none} disabled data-demo="disabled">
            <Icon name="link" size={14} />
            <DM.Text>Share (needs sync)</DM.Text>
          </DM.Item>
          <DM.Separator />
          <DM.CheckboxItem checked={pinned} onCheckedChange={(v) => setPinned(v === true)} data-demo="check">
            <DM.Text>Pin to the rail</DM.Text>
          </DM.CheckboxItem>
          <DM.RadioGroup value={sort} onValueChange={setSort}>
            <DM.RadioItem value="date">
              <DM.Text>Sort by date</DM.Text>
            </DM.RadioItem>
            <DM.RadioItem value="name">
              <DM.Text>Sort by name</DM.Text>
            </DM.RadioItem>
          </DM.RadioGroup>
          <DM.Separator />
          <DM.Sub>
            <DM.SubTrigger data-demo="sub">
              <Icon name="folder" size={14} />
              <DM.Text>Move to</DM.Text>
            </DM.SubTrigger>
            <DM.Portal>
              <DM.SubContent>
                <DM.Item onSelect={none}>
                  <DM.Text>Research</DM.Text>
                </DM.Item>
                <DM.Item onSelect={none}>
                  <DM.Text>{c.hard ? c.str.german : 'Archive'}</DM.Text>
                </DM.Item>
              </DM.SubContent>
            </DM.Portal>
          </DM.Sub>
          <DM.Item danger onSelect={none} data-demo="danger">
            <Icon name="trash" size={14} />
            <DM.Text>Delete notebook</DM.Text>
          </DM.Item>
        </DM.Content>
      </DM.Portal>
    </DM.Root>
  );
}

const open: Step[] = [{ do: 'click', target: '[data-demo="trigger"]' }];
const state = (play: Step[] = [], closing = false) => ({
  render: (c: StoryCtx) => <Demo c={c} closing={closing} />,
  play: [...open, ...play],
  stage,
});

export default defineStories({
  id: 'aperture.menus',
  title: 'Menus',
  minTile: [240, 80],
  maturity: 'draft',
  contract: menus,
  meta: { layer: 4, intent: 'write', attention: 'low', loaded: 'rest' },
  states: {
    ...dataStatesNa,
    loading: na('A menu opens with what it shows already known; the screen inside draws any wait.'),
    empty: na('A menu always has at least one item; one that cannot run is disabled with its reason.'),
    error: na('A menu cannot fail on its own: the screen inside says what went wrong.'),

    rest: state(),
    hover: state([{ do: 'hover', target: '[data-demo="first"]', page: true }]),
    press: state([{ do: 'hold', target: '[data-demo="first"]', page: true }]),
    focus: state([{ do: 'press', key: 'ArrowDown', page: true }]),
    disabled: state([{ do: 'hover', target: '[data-demo="disabled"]', page: true }]),
    selected: state([{ do: 'hover', target: '[data-demo="check"]', page: true }]),
    hardText: state(),
    danger: state([{ do: 'hover', target: '[data-demo="danger"]', page: true }]),
    submenu: state([
      { do: 'hover', target: '[data-demo="sub"]', page: true },
      { do: 'wait', ms: 300 },
    ]),
    closing: state([], true),
  },
});
