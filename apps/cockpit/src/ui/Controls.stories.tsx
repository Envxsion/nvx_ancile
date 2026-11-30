/**
 * ------------------------------------------------------------------
 *  Title    |  Stories: the controls family
 *  Ref      |  UO1a · contracts/families.ts (aperture.controls)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Every button form in every state the contract
 *           |  declares: rest, hover, press, focus, disabled, busy
 *           |  (loading), hard text, every form and size, and the
 *           |  pressed and open looks of a toggle and a menu button.
 *  How      |  One board per state; hover, press and focus come from
 *           |  the real input on one control (play steps).
 * ------------------------------------------------------------------
 */

import { Button, buttonClass, IconButton } from '@nvx/aperture';
import { defineStories, na } from '../../testbed/gallery/define';
import type { Step, StoryCtx } from '../../testbed/gallery/types';
import { controls } from '../contracts/families';
import { Board, dataStatesNa, Group } from './familyBoard';
import { Icon } from './Icon';

type Mode = 'rest' | 'disabled' | 'busy' | 'hard' | 'forms' | 'pressed';

function Controls({ c, mode }: { c: StoryCtx; mode: Mode }) {
  const off = mode === 'disabled';
  const busy = mode === 'busy';
  const label = mode === 'hard' ? c.str.title : 'Start node';
  return (
    <Board label="Buttons">
      <Group title="Forms">
        <Button variant="primary" data-demo="primary" disabled={off} busy={busy}>
          {label}
        </Button>
        <Button data-demo="secondary" disabled={off} busy={busy}>
          {mode === 'hard' ? c.str.label : 'Add a source'}
        </Button>
        <Button variant="quiet" disabled={off} busy={busy}>
          Skip for now
        </Button>
        <Button variant="danger" disabled={off} busy={busy}>
          Delete notebook
        </Button>
      </Group>
      <Group title="Words and icons">
        <Button variant="link" disabled={off}>
          Show all
        </Button>
        <Button variant="link-quiet" disabled={off}>
          Not now
        </Button>
        <Button variant="link-danger" disabled={off}>
          Remove key
        </Button>
        <IconButton label="Copy" disabled={off}>
          <Icon name="copy" size={15} />
        </IconButton>
        <IconButton label="More" variant="secondary" disabled={off}>
          <Icon name="more" size={15} />
        </IconButton>
        <Button menu disabled={off}>
          Sort by date
        </Button>
      </Group>
      {mode === 'forms' || mode === 'pressed' ? (
        <>
          <Group title="Sizes">
            <Button size="xs">Extra small</Button>
            <Button size="sm">Small</Button>
            <Button>Medium</Button>
            <Button size="lg" variant="primary">
              Large
            </Button>
            <IconButton label="Close" size="xs">
              <Icon name="close" size={12} />
            </IconButton>
            <IconButton label="Close" size="sm">
              <Icon name="close" size={13} />
            </IconButton>
            <a className={buttonClass({ size: 'sm' })} href="#controls">
              Open settings
            </a>
          </Group>
          <Group title="Toolbar">
            <IconButton label="Bold" aria-pressed={mode === 'pressed'}>
              <Icon name="text" size={15} />
            </IconButton>
            <Button variant="bar" aria-pressed={mode === 'pressed'}>
              Pin
            </Button>
            <Button menu aria-expanded={mode === 'pressed'}>
              Group by
            </Button>
            <Button aria-pressed={mode === 'pressed'}>Follow</Button>
          </Group>
          <Group title="Full width" column>
            <Button block variant="primary">
              Continue
            </Button>
          </Group>
        </>
      ) : null}
    </Board>
  );
}

const state = (mode: Mode, play?: Step[]) => ({
  render: (c: StoryCtx) => <Controls c={c} mode={mode} />,
  ...(play ? { play } : {}),
});

export default defineStories({
  id: 'aperture.controls',
  title: 'Buttons',
  minTile: [240, 240],
  maturity: 'draft',
  contract: controls,
  meta: { layer: 2, intent: 'write', attention: 'none', loaded: 'rest' },
  states: {
    ...dataStatesNa,
    loading: state('busy'),
    empty: na('A button always has a label or an icon with a name: it is never empty.'),
    error: na('A button holds no data: what failed is said by the screen that pressed it.'),

    rest: state('rest'),
    hover: state('rest', [{ do: 'hover', target: '[data-demo="secondary"]' }]),
    press: state('rest', [{ do: 'hold', target: '[data-demo="primary"]' }]),
    focus: state('rest', [{ do: 'focus', target: '[data-demo="secondary"]' }]),
    disabled: state('disabled'),
    hardText: state('hard'),
    forms: state('forms'),
    pressed: state('pressed'),
  },
});
