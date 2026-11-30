/**
 * ------------------------------------------------------------------
 *  Title    |  The key row for touch
 *  Ref      |  UR1 (inputs)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  A touch keyboard has no Esc, Tab, Ctrl or arrows. This
 *           |  row sits above it, 44 px tall, with those and nothing
 *           |  else.
 *  How      |  Esc, Tab, Ctrl (held for the next key, and shown held),
 *           |  and the four arrows. Each key takes its size from the
 *           |  hit tokens, never under 44 px on touch. Pressing a key
 *           |  does not take focus from the screen, so the keyboard
 *           |  stays up.
 *  Note     |  Shown only for touch input, and only on a shell the
 *           |  person can type in (never an agent's tab).
 * ------------------------------------------------------------------
 */

import { Bar } from '@nvx/aperture';
import { Icon } from '../ui/Icon';
import type { NamedKey } from './XtermView';

const KEYS: readonly { key: NamedKey; label: string }[] = [
  { key: 'esc', label: 'Esc' },
  { key: 'tab', label: 'Tab' },
];
const ARROWS: readonly { key: NamedKey; label: string; rotate: number }[] = [
  { key: 'left', label: 'Left arrow', rotate: 270 },
  { key: 'up', label: 'Up arrow', rotate: 0 },
  { key: 'down', label: 'Down arrow', rotate: 180 },
  { key: 'right', label: 'Right arrow', rotate: 90 },
];

export function KeyRow({
  ctrl,
  onCtrl,
  onKey,
}: {
  ctrl: boolean;
  onCtrl: (on: boolean) => void;
  onKey: (k: NamedKey) => void;
}) {
  // A press must not move focus off the screen, or the touch keyboard would close.
  const keep = (e: { preventDefault(): void }) => e.preventDefault();
  return (
    <Bar label="Keys for the terminal" className="term-keys">
      {KEYS.map((k) => (
        <button
          key={k.key}
          type="button"
          className="term-key"
          onPointerDown={keep}
          onMouseDown={keep}
          onClick={() => onKey(k.key)}
        >
          {k.label}
        </button>
      ))}
      <button
        type="button"
        className="term-key"
        aria-pressed={ctrl}
        onPointerDown={keep}
        onMouseDown={keep}
        onClick={() => onCtrl(!ctrl)}
      >
        Ctrl
      </button>
      <span className="term-keys__gap" aria-hidden="true" />
      {ARROWS.map((k) => (
        <button
          key={k.key}
          type="button"
          className="term-key term-key--arrow"
          aria-label={k.label}
          onPointerDown={keep}
          onMouseDown={keep}
          onClick={() => onKey(k.key)}
        >
          <span style={{ display: 'inline-grid', transform: `rotate(${k.rotate}deg)` }}>
            <Icon name="arrowUp" size={16} />
          </span>
        </button>
      ))}
    </Bar>
  );
}
