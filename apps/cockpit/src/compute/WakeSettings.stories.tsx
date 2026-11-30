/**
 * ------------------------------------------------------------------
 *  Title    |  Stories: a machine's wake and stop fields
 *  Ref      |  CM2 (docs/testing.md, States gallery)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  The fields for a machine on your network: empty, filled
 *           |  with a stop command and a saved key, a wrong MAC address,
 *           |  and a machine on another network, so the bounds check
 *           |  walks each at every width and in both worlds.
 *  How      |  WakeFields drawn in the dialog's width with a fixed view.
 * ------------------------------------------------------------------
 */

import { defineStories, na } from '../../testbed/gallery/define';
import { WakeFields } from './WakeSettings';
import type { WakeSettingsView } from './wake';

const view = (over: Partial<WakeSettingsView> = {}): WakeSettingsView => ({
  mac: null,
  broadcast: null,
  ssh: null,
  ssh_key_loaded: false,
  subnet: 'same',
  host: '192.168.1.20',
  key_saved: false,
  ...over,
});

const frame = (v: WakeSettingsView, name = 'Desk 3090', busy = false) => (
  <div className="wake-frame">
    <WakeFields nodeName={name} view={v} busy={busy} onSave={() => undefined} onCancel={() => undefined} />
  </div>
);

export default defineStories({
  id: 'compute.wake-fields',
  title: 'Wake and stop fields',
  minTile: [240, 1000],
  maturity: 'draft',
  meta: { layer: 2, intent: 'write', attention: 'low' },
  states: {
    loading: na(
      'The dialog shows a skeleton while the saved view loads; the fields are drawn only once it is here.',
    ),
    empty: () => frame(view()),
    error: () => frame(view({ mac: '3c:7c' })),
    partial: () =>
      frame(
        view({
          mac: '3c:7c:3f:1a:2b:4d',
          ssh: { host: '192.168.1.20', port: 22, user: 'priya', command: 'sudo systemctl suspend' },
          key_saved: true,
          ssh_key_loaded: true,
        }),
      ),
    cancelled: na('Cancel closes the dialog without saving; there is nothing to draw.'),
    offline: na('Saving needs Core; a failed save shows a toast, not a different form.'),
    private: na('Local machines are allowed in a private notebook; the fields look the same.'),
    noKey: () =>
      frame(
        view({
          mac: '3c:7c:3f:1a:2b:4d',
          ssh: { host: '192.168.1.20', port: 22, user: 'priya', command: 'sudo systemctl suspend' },
        }),
      ),
    overBudget: na('A machine on your network costs nothing.'),
    modelUnavailable: na('The fields do not depend on a model.'),

    otherNetwork: () => frame(view({ subnet: 'other', mac: '3c:7c:3f:1a:2b:4d', host: '10.4.0.7' })),
    saving: () => frame(view({ mac: '3c:7c:3f:1a:2b:4d' }), 'Desk 3090', true),
    longName: (c) =>
      frame(view({ mac: '3c:7c:3f:1a:2b:4d' }), c.hard ? `${c.str.model} ${c.str.unbroken}` : 'Desk 3090'),
  },
});
