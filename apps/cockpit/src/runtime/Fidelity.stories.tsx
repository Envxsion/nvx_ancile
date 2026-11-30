/**
 * ------------------------------------------------------------------
 *  Title    |  Stories: the Effects row and the three modes
 *  Ref      |  FG1 · DX3 (variants) · LI1
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  The one Effects row (Auto, Performance, Balanced,
 *           |  Beautiful) with its live caption, in the states it can
 *           |  be in: Auto on a fast desktop, Auto on battery, Auto
 *           |  eased down by the governor, and a fixed choice. Under
 *           |  it, a small rich board (air and raised slabs, live and
 *           |  moving) that shows what each mode keeps and drops.
 *  How      |  A tile. `meta.variants` runs every state again in
 *           |  Performance and Beautiful; the gallery's own run is
 *           |  Balanced, so all three modes are seen, in both worlds.
 *           |  The caption's inputs are set straight on the stores the
 *           |  row reads, so no machine is needed.
 *  Note     |  The layout is the same in all three modes: the bounds
 *           |  check at three widths is what proves it.
 * ------------------------------------------------------------------
 */

import { Slab } from '@nvx/aperture';
import { DEFAULT_PREFERENCES, Preferences } from '@nvx/contracts/prefs';
import { entryById } from '@nvx/contracts/settings-registry';
import type { CSSProperties } from 'react';
import { quietCore } from '../../testbed/gallery/core';
import { defineStories, na } from '../../testbed/gallery/define';
import type { StoryCtx } from '../../testbed/gallery/types';
import { SettingRow } from '../routes/settings/SettingRow';
import { useChangeLog } from '../settings/changeLog';
import { usePrefs } from '../state/prefs';
import { type Facts, setFacts } from './fidelity';

const FAST: Facts = {
  gpus: ['NVIDIA GeForce RTX 4070'],
  renderer: 'NVIDIA GeForce RTX 4070',
  memoryGb: 16,
  cores: 16,
  refreshHz: 60,
  dpr: 1,
  battery: { charging: true, level: 0.9 },
  reducedTransparency: false,
  reducedMotion: false,
  remote: false,
  compositing: true,
};

function seed(
  c: StoryCtx,
  opts: { choice?: Preferences['advanced']['performance']; facts?: Partial<Facts>; eased?: number } = {},
) {
  quietCore(c);
  setFacts({ ...FAST, ...opts.facts });
  useChangeLog.setState({ entries: [] });
  usePrefs.setState({
    prefs: Preferences.parse({
      ...DEFAULT_PREFERENCES,
      advanced: { ...DEFAULT_PREFERENCES.advanced, performance: opts.choice ?? 'auto' },
    }),
    eased: opts.eased ?? 0,
  });
}

const stripes: CSSProperties = {
  padding: 12,
  background: 'repeating-linear-gradient(135deg, rgb(var(--ink-rgb) / 0.16) 0 10px, transparent 10px 20px)',
};
const grid: CSSProperties = {
  display: 'grid',
  gridTemplateColumns: 'repeat(auto-fill, minmax(96px, 1fr))',
  gap: 14,
  minWidth: 0,
};
const cell: CSSProperties = { padding: 10, fontSize: 'var(--t-small)', fontWeight: 650, minWidth: 0 };

function Tile({ c }: { c: StoryCtx }) {
  const entry = entryById('look.effects');
  if (!entry) throw new Error('No setting called look.effects');
  const shown = c.hard ? { ...entry, label: c.str.german, line: c.str.paragraph } : entry;
  return (
    <div className="st-tile" style={{ minWidth: 0 }}>
      <div className="st-rows">
        <SettingRow entry={shown} away={false} privateOpen={false} />
      </div>
      <div style={{ ...stripes, marginTop: 12 }}>
        <div style={grid}>
          <Slab material="air" layer={3} faceProps={{ role: 'group', 'aria-label': 'Frosted' }}>
            <div style={cell}>Frosted</div>
          </Slab>
          <Slab material="raise" faceProps={{ role: 'group', 'aria-label': 'Raised' }}>
            <div style={cell}>Raised</div>
          </Slab>
          <Slab live faceProps={{ role: 'group', 'aria-label': 'Live' }}>
            <div style={cell}>Live</div>
          </Slab>
        </div>
      </div>
    </div>
  );
}

const state = (opts?: Parameters<typeof seed>[1]) => (c: StoryCtx) => {
  seed(c, opts);
  return <Tile c={c} />;
};

export default defineStories({
  id: 'runtime.fidelity',
  title: 'Effects and fidelity',
  minTile: [260, 440],
  maturity: 'draft',
  meta: { layer: 2, intent: 'write', attention: 'low', variants: ['performance', 'beautiful'] },
  states: {
    loading: na('The row draws at once from the saved preferences and the machine reading; nothing waits.'),
    empty: na('There is always a choice: Auto until a person picks another.'),
    error: na('Reading the machine cannot fail loudly: if it fails, Auto stays on Balanced.'),
    partial: state({ facts: { gpus: [], renderer: undefined, memoryGb: undefined, cores: undefined } }),
    cancelled: na('A change applies at once and Undo puts it back; there is nothing in flight to cancel.'),
    offline: na('Effects are this device alone; they never wait for Core.'),
    private: na('A mode is drawing only; it holds nothing of a private notebook.'),
    noKey: na('The Effects row does not use a provider key.'),
    overBudget: na('The Effects row does not spend anything.'),
    modelUnavailable: na('The Effects row does not call a model.'),

    rest: state(),
    onBattery: state({ facts: { battery: { charging: false, level: 0.6 } } }),
    easedDown: state({ eased: 1 }),
    weakComputer: state({
      facts: { memoryGb: 2, cores: 2, gpus: ['Intel(R) UHD Graphics'], renderer: 'Intel(R) UHD Graphics' },
    }),
    fixedChoice: state({ choice: 'beautiful' }),
  },
});
