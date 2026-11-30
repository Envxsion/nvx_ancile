/**
 * ------------------------------------------------------------------
 *  Title    |  Stories: menus
 *  Ref      |  LI1 · docs/testing.md (States gallery)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  The drop menu behind every "more" button and the
 *           |  context menu on a right click (ui/Menu.tsx), opened at
 *           |  each corner and the centre of the window: it must flip
 *           |  and keep 8 px from every edge, and a long one must
 *           |  scroll rather than run off the screen.
 *  How      |  Stages. A real click (or right click) opens each menu;
 *           |  the check then measures the menu as a layer.
 * ------------------------------------------------------------------
 */

import { Button } from '@nvx/aperture';
import { defineStories, na } from '../../testbed/gallery/define';
import type { StoryCtx } from '../../testbed/gallery/types';
import { ContextMenu } from './ContextMenu';
import { DropMenu, type MenuEntry } from './Menu';

const trigger = (
  <Button type="button" variant="quiet" aria-label="More">
    More
  </Button>
);

const none = () => undefined;

const items = (c: StoryCtx, n: number): MenuEntry[] =>
  c.list(n, (i) => ({
    label: i === 1 ? c.str.title : i === 2 ? c.str.german : `Action number ${i + 1}`,
    icon: 'copy' as const,
    keys: i % 4 === 0 ? 'mod+shift+k' : undefined,
    disabled: i % 5 === 3,
    danger: i === n - 1,
    onSelect: none,
  }));

const sub = (c: StoryCtx): MenuEntry[] => [
  { label: 'Copy', icon: 'copy', keys: 'mod+c', onSelect: none },
  { kind: 'label', label: c.str.label },
  { kind: 'sub', label: c.str.title, icon: 'branch', items: items(c, 5) },
  { kind: 'separator' },
  { label: 'Delete', icon: 'trash', danger: true, onSelect: none },
];

const drop = (list: MenuEntry[]) => <DropMenu trigger={trigger} items={list} />;
const open = [{ do: 'click' as const, target: 'button' }];
const everywhere = { width: 120, at: ['tl', 'tr', 'bl', 'br', 'centre'] as const };

export default defineStories({
  id: 'ui.menu',
  title: 'Menus',
  minTile: [240, 80],
  maturity: 'draft',
  meta: { layer: 4, intent: 'write', attention: 'low' },
  states: {
    loading: na(
      'A menu opens with its items already known; an item that needs data starts disabled instead.',
    ),
    empty: {
      render: () => drop([{ label: 'Nothing to do here', disabled: true, onSelect: none }]),
      play: open,
      stage: everywhere,
    },
    error: na('A menu cannot fail: what it cannot do is a disabled item with a reason (partial).'),
    partial: {
      render: (c) => drop(items(c, 6)),
      play: open,
      stage: everywhere,
    },
    cancelled: na('Escape closes a menu and changes nothing; there is no state to draw.'),
    offline: na(
      'A menu is built from what the Cockpit knows; the items that need Core are disabled by their owner.',
    ),
    private: na('A menu holds actions, not notebook content.'),
    noKey: na('A menu holds actions, not provider keys.'),
    overBudget: na('A menu does not spend anything.'),
    modelUnavailable: na('A menu does not call a model.'),

    long: { render: (c) => drop(items(c, 60)), play: open, stage: everywhere },
    withSubmenu: {
      render: (c) => drop(sub(c)),
      play: [...open, { do: 'hover' as const, target: 'button' }],
      stage: everywhere,
    },
    context: {
      render: (c) => (
        <ContextMenu items={sub(c)}>
          <div
            className="card"
            style={{ padding: 16, minHeight: 60, overflowWrap: 'anywhere' }}
            data-testid="target"
          >
            {c.str.title}
          </div>
        </ContextMenu>
      ),
      play: [{ do: 'click' as const, target: '[data-testid=target]', button: 'right' as const }],
      stage: { ...everywhere, width: 200 },
    },
  },
});
