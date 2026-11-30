/**
 * ------------------------------------------------------------------
 *  Title    |  Settings: commands Keystone asks more of
 *  Ref      |  K4a · settings registry row accessibility.keystoneFriction
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Every command you marked, what it asks (hold Enter, or
 *           |  type its name), and the way to change or remove it.
 *  How      |  The row's value is the preference `keyboard.friction`;
 *           |  a change goes back through the row's own onChange, so
 *           |  it is listed and undoable like any setting. A mark on
 *           |  a command that no longer exists says so.
 * ------------------------------------------------------------------
 */

import { Button } from '@nvx/aperture';
import type { KeystoneFriction } from '@nvx/contracts';
import { FRICTION_WORDS, withFriction } from './friction';
import './triggers.css';

const NAMES: Readonly<Record<string, string>> = {
  archive: 'Archive this thread',
  delete: 'Delete this thread',
  pin: 'Pin this thread',
  export: 'Export this thread',
  'stop-everything': 'Stop everything',
};

const nameOf = (id: string): string | null =>
  NAMES[id] ?? (/^[a-z][a-z0-9-]*$/.test(id) ? id.replace(/-/g, ' ') : null);

export function FrictionControl({ value, onChange }: { value: unknown; onChange: (v: unknown) => void }) {
  const marks = (value && typeof value === 'object' ? value : {}) as Record<string, KeystoneFriction>;
  const ids = Object.keys(marks).sort();
  if (!ids.length)
    return (
      <p className="mute keystone-triggers__none">
        None yet. In Keystone, press Tab on a command and choose Ask me to hold Enter first.
      </p>
    );
  return (
    <ul className="keystone-triggers">
      {ids.map((id) => {
        const name = nameOf(id) ?? id;
        const way = marks[id] as KeystoneFriction;
        return (
          <li key={id} className="keystone-triggers__row">
            <span className="keystone-triggers__what">{name}</span>
            <span className="mute">{FRICTION_WORDS[way]}</span>
            <Button
              type="button"
              size="sm"
              onClick={() => onChange(withFriction(marks, id, way === 'hold' ? 'type' : 'hold'))}
            >
              {way === 'hold' ? 'Ask for its name instead' : 'Ask for a hold instead'}
            </Button>
            <Button type="button" size="sm" onClick={() => onChange(withFriction(marks, id, null))}>
              Remove {name}
            </Button>
          </li>
        );
      })}
    </ul>
  );
}
