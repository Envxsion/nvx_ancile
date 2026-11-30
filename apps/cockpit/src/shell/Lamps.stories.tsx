/**
 * ------------------------------------------------------------------
 *  Title    |  Stories: lamps beside the clock
 *  Ref      |  PX1 · UR3 (contracts/pxDetails.ts)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Every lamp lit alone, several together, and none lit
 *           |  (nothing drawn), in the bar's own footer beside the
 *           |  sky dial and the clock.
 *  How      |  The real LampStrip, from lampsOf() for the state each
 *           |  story names, in a bar shaped like the real one.
 * ------------------------------------------------------------------
 */

import { Bar as ApBar, segmentClass } from '@nvx/aperture';
import { defineStories, na } from '../../testbed/gallery/define';
import type { StoryCtx } from '../../testbed/gallery/types';
import { lamps as contract } from '../contracts/pxDetails';
import { LampStrip } from './Lamps';
import { type LampInput, lampsOf } from './lampState';

const quiet: LampInput = {
  agentsRunning: 0,
  cloudModel: null,
  network: 0,
  microphone: 0,
  camera: 0,
  privateHeld: false,
};

function Bar({ on }: { x?: StoryCtx; on: Partial<LampInput> }) {
  return (
    <ApBar as="footer" form="status" label="Status" className="statusbar" style={{ position: 'relative' }}>
      <span className="ap-bar__spacer" />
      <LampStrip words lamps={lampsOf({ ...quiet, ...on })} />
      <span className={segmentClass({ static: true })} data-num>
        1:42 pm
      </span>
    </ApBar>
  );
}

export default defineStories({
  id: 'shell.lamps',
  contract,
  title: 'Lamps beside the clock',
  minTile: [320, 48],
  maturity: 'draft',
  meta: { layer: 3, intent: 'monitor', attention: 'low', variants: ['performance'] },
  states: {
    loading: na(
      'A lamp reads what is already known (the activity list the bar loads); until it loads, none is lit.',
    ),
    empty: (x) => <Bar x={x} on={{}} />,
    error: na('A lamp that cannot be read stays dark; the health segment says that Core is away.'),
    partial: na('A lamp is lit or dark; there is no half-lit lamp.'),
    cancelled: na('A lamp goes dark when its thing stops; there is nothing to cancel.'),
    offline: (x) => <Bar x={x} on={{ cloudModel: 'Claude Sonnet 5.5' }} />,
    private: (x) => <Bar x={x} on={{ privateHeld: true }} />,
    noKey: na('Lamps use no model and no key.'),
    overBudget: na('Lamps spend nothing, so there is no limit for them to be over.'),
    modelUnavailable: na('A lamp is dark when no model is answering.'),

    rest: (x) => <Bar x={x} on={{ agentsRunning: 1 }} />,
    focus: {
      render: (x) => <Bar x={x} on={{ agentsRunning: 1 }} />,
      play: [{ do: 'focus', target: '.px-lamp' }],
    },
    agent: (x) => <Bar x={x} on={{ agentsRunning: 2 }} />,
    cloudModel: (x) => <Bar x={x} on={{ cloudModel: 'Claude Sonnet 5.5' }} />,
    network: (x) => <Bar x={x} on={{ network: 1 }} />,
    microphone: (x) => <Bar x={x} on={{ microphone: 1 }} />,
    camera: (x) => <Bar x={x} on={{ camera: 1 }} />,
    privateHeld: (x) => <Bar x={x} on={{ privateHeld: true }} />,
    several: (x) => (
      <Bar
        x={x}
        on={{
          agentsRunning: 3,
          cloudModel: 'Claude Sonnet 5.5',
          network: 1,
          microphone: 1,
          camera: 1,
          privateHeld: true,
        }}
      />
    ),
  },
});
