/**
 * ------------------------------------------------------------------
 *  Title    |  Lamps beside the clock
 *  Ref      |  PX1 · DESIGN §13.14 · QU1
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Show what is happening right now: an agent running, a
 *           |  cloud model in use, the network in use, the microphone
 *           |  or camera in use, a private notebook held. In the
 *           |  status bar each carries its one word (CC1), so no
 *           |  glyph there has to be guessed at.
 *  How      |  lampsOf (lampState.ts) decides which are lit; only those are
 *           |  drawn, each a small glyph with a lit point, a tooltip
 *           |  and a screen-reader label. The group is a polite status
 *           |  so a microphone coming on is said once. Same layout and
 *           |  meaning at every graphics level; Performance draws the
 *           |  lit point without its arrival.
 *  Note     |  Colour is never the only sign: every lamp has its own
 *           |  shape. Violet is the live agent only; gold is a private
 *           |  notebook held (kept); the microphone and camera use the
 *           |  warning tone. They claim nothing from the arbiter: they
 *           |  are state, not a bold move.
 * ------------------------------------------------------------------
 */

import type { ReactNode } from 'react';
import { useActivity } from '../activity/api';
import { useCurrentModel, useThreadIdFromRoute } from '../lib/models';
import { useDeviceUse } from '../runtime/deviceUse';
import { usePrivateOpen } from '../settings/privateOpen';
import { Icon } from '../ui/Icon';
import { Tip } from '../ui/primitives';
import { isCloudModel, LAMP_WORD, type Lamp, type LampId, type LampInput, lampsOf } from './lampState';
import '../styles/px.css';

const stroke = {
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 1.4,
  strokeLinecap: 'round',
  strokeLinejoin: 'round',
} as const;

function Glyph({ id }: { id: LampId }): ReactNode {
  if (id === 'agent') return <Icon name="pulse" size={14} />;
  if (id === 'private') return <Icon name="lock" size={14} />;
  const d: Record<'cloud' | 'network' | 'microphone' | 'camera', string> = {
    cloud: 'M4.5 12h6.5a2.5 2.5 0 0 0 .4-4.97A3.5 3.5 0 0 0 4.7 6.6 2.7 2.7 0 0 0 4.5 12Z',
    network: 'M2 6.5a8 8 0 0 1 12 0M4.2 8.9a5 5 0 0 1 7.6 0M6.4 11.2a2 2 0 0 1 3.2 0',
    microphone: 'M6.5 2.5h3v6h-3zM4.5 7.5a3.5 3.5 0 0 0 7 0M8 11v2.5M6 13.5h4',
    camera: 'M2.5 5.5h7v5h-7zM9.5 7.5l4-2v5l-4-2',
  };
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true" {...stroke}>
      <path d={d[id]} />
    </svg>
  );
}

/**
 * The strip, from what is lit. The status bar and the gallery draw this. With `words` each lamp
 * names itself ("Network", "Microphone") beside its glyph; the word is the first thing to go when
 * the window is narrow (calm.css), leaving the glyph and its tooltip as before.
 */
export function LampStrip({ lamps, words = false }: { lamps: readonly Lamp[]; words?: boolean }) {
  if (!lamps.length) return null;
  return (
    <span className="px-lamps" role="status" aria-label="In use now" data-words={words || undefined}>
      {lamps.map((l) => (
        <Tip key={l.id} label={l.tip}>
          {/* biome-ignore lint/a11y/noNoninteractiveTabindex: a tooltip needs a keyboard stop to be read */}
          <span className="px-lamp" data-lamp={l.id} data-lit role="img" aria-label={l.label} tabIndex={0}>
            <Glyph id={l.id} />
            <span className="px-lamp__point" aria-hidden="true" />
            {words ? (
              <span className="px-lamp__word" aria-hidden="true" data-text="meta">
                {LAMP_WORD[l.id]}
              </span>
            ) : null}
          </span>
        </Tip>
      ))}
    </span>
  );
}

/** What is happening now, read from the feeds the bar already has. */
export function useLampInput(): LampInput {
  const items = useActivity().data?.items;
  const model = useCurrentModel(useThreadIdFromRoute());
  const counts = useDeviceUse((s) => s.counts);
  const privateHeld = usePrivateOpen((s) => s.open);
  const running = (items ?? []).filter((i) => i.state === 'running' && i.kind !== 'shell');
  // A plain chat turn is not an agent; everything else that runs is.
  const agents = running.filter((i) => !(i.kind === 'run' && i.run_kind === 'chat_turn')).length;
  const cloud = running.length > 0 && isCloudModel(model);
  return {
    agentsRunning: agents,
    cloudModel: cloud ? (model?.name ?? 'a cloud model') : null,
    network: counts.network,
    microphone: counts.microphone,
    camera: counts.camera,
    privateHeld,
  };
}

export function Lamps({ words = false }: { words?: boolean }) {
  return <LampStrip lamps={lampsOf(useLampInput())} words={words} />;
}
