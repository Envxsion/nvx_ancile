/**
 * ------------------------------------------------------------------
 *  Title    |  Stories: the Wake now line
 *  Ref      |  CM3 (docs/testing.md, States gallery)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Every state of the line above the composer: asleep,
 *           |  waking, near the cap, over the cap, a failed wake, a
 *           |  machine with no MAC address, a node with no known start
 *           |  time or price, a machine on your network, and a very long
 *           |  node name, so the bounds check walks each at every width
 *           |  and in both worlds.
 *  How      |  Drawn in the composer's measure through WakeLineView with
 *           |  fixed lines, as Core would send them.
 * ------------------------------------------------------------------
 */

import { defineStories, na } from '../../testbed/gallery/define';
import type { StoryCtx } from '../../testbed/gallery/types';
import { WakeLineView } from './WakeNotice';
import type { WakeLine } from './wake';

const line = (over: Partial<WakeLine> = {}): WakeLine => ({
  node_id: 'n1',
  name: 'RunPod A6000',
  local: false,
  state: 'asleep',
  can_wake: true,
  start_s: 118,
  hourly_rate: 0.79,
  idle_minutes: 10,
  estimate_usd: 0.02,
  grace_minutes: 10,
  cap: null,
  failure: null,
  operation_id: null,
  ...over,
});

function show(c: StoryCtx, l: WakeLine, pending = false) {
  const named = c.hard ? { ...l, name: c.str.model + ' on a node with a very long name' } : l;
  return (
    <div className="thread" style={{ padding: 8 }}>
      <div className="thread__measure">
        <WakeLineView line={named} pending={pending} onWake={() => undefined} />
      </div>
    </div>
  );
}

export default defineStories({
  id: 'compute.wake-line',
  title: 'Wake now line',
  minTile: [240, 60],
  maturity: 'draft',
  meta: { layer: 2, intent: 'write', attention: 'medium' },
  states: {
    loading: na('The line is drawn only once Core has answered; until then nothing is shown.'),
    empty: na('With no sleeping node under the thread, no line is drawn.'),
    error: na('A wake that fails shows as the failed state; a failed read shows no line.'),
    partial: (c) => show(c, line({ start_s: null, estimate_usd: null })),
    cancelled: na('A wake is not cancelled from this line; the idle rule or the node card stops it.'),
    offline: na('Offline, Core is not reached and the line is not drawn.'),
    private: (c) => show(c, line({ name: 'Desk 3090', local: true, hourly_rate: 0, estimate_usd: 0 })),
    noKey: na('Waking a node needs no model key.'),
    overBudget: (c) => show(c, line({ cap: { spent_usd: 10, cap_usd: 10, near: true, over: true } })),
    modelUnavailable: (c) => show(c, line({ can_wake: false, local: true, name: 'Desk 3090' })),

    asleep: (c) => show(c, line()),
    waking: (c) => show(c, line({ state: 'waking', operation_id: 'op1' })),
    pending: (c) => show(c, line(), true),
    nearCap: (c) => show(c, line({ cap: { spent_usd: 8.4, cap_usd: 10, near: true, over: false } })),
    failed: (c) =>
      show(
        c,
        line({
          state: 'failed',
          local: true,
          name: 'Desk 3090',
          failure: {
            title: 'Desk 3090 did not wake within 5 min.',
            hint: 'Check its MAC address (3c:7c:3f:1a:2b:4d) and that wake-on-LAN is turned on.',
          },
        }),
      ),
  },
});
