/**
 * ------------------------------------------------------------------
 *  Title    |  Settings: Keystone trigger words
 *  Ref      |  K2a · settings registry row accessibility.keystoneTriggers
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Every trigger word, what it opens, and Remove.
 *  How      |  The row's value is the preference `keyboard.triggers`;
 *           |  Remove writes it back through the row's own onChange,
 *           |  so the change is listed and undoable like any setting.
 *           |  A word whose result is gone says so.
 * ------------------------------------------------------------------
 */

import { Button } from '@nvx/aperture';
import { useNotebooks, useThreads } from '../lib/data';
import { settingByKey } from '../palette/settingsIndex';
import { withoutTrigger } from './triggers';
import './triggers.css';

export function TriggersControl({ value, onChange }: { value: unknown; onChange: (v: unknown) => void }) {
  const triggers = (value && typeof value === 'object' ? value : {}) as Record<string, string>;
  const threads = useThreads().data ?? [];
  const notebooks = useNotebooks().data ?? [];
  const nameOf = (key: string): string | null => {
    const [kind, ...rest] = key.split(':');
    const id = rest.join(':');
    if (kind === 'thread') return threads.find((t) => t.id === id)?.title ?? null;
    if (kind === 'notebook') return notebooks.find((n) => n.id === id)?.title ?? null;
    if (kind === 'setting') return settingByKey(id)?.label ?? null;
    if (kind === 'command') return `Command: ${id.replace(/-/g, ' ')}`;
    if (kind === 'model') return `Model: ${id}`;
    return null;
  };
  const words = Object.keys(triggers).sort();
  if (!words.length)
    return (
      <p className="mute keystone-triggers__none">
        None yet. In Keystone, press Tab on a result and choose Give this a trigger word.
      </p>
    );
  return (
    <ul className="keystone-triggers">
      {words.map((w) => {
        const name = nameOf(triggers[w] as string);
        return (
          <li key={w} className="keystone-triggers__row">
            <kbd>{w}</kbd>
            <span className={name ? 'keystone-triggers__what' : 'mute keystone-triggers__what'}>
              {name ?? 'Opens something that is no longer here'}
            </span>
            <Button type="button" size="sm" onClick={() => onChange(withoutTrigger(triggers, w))}>
              Remove {w}
            </Button>
          </li>
        );
      })}
    </ul>
  );
}
