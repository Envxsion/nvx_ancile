/**
 * ------------------------------------------------------------------
 *  Title    |  Export and import settings
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Your preferences as a file, for another computer:
 *           |  they belong to Settings as a whole, not to one group.
 *           |  Import shows exactly what would change before it
 *           |  changes anything, and each group can be left out.
 *  How      |  Device-only settings (zoom, widths, Effects, custom
 *           |  CSS, the copy format) stay on this device: they are
 *           |  not written to the file and a file never brings them.
 *           |  An import is recorded as changes from "an imported
 *           |  file", so it can be undone setting by setting.
 * ------------------------------------------------------------------
 */

import { Button } from '@nvx/aperture';
import type { PrefGroup } from '@nvx/contracts';
import { DEFAULT_PREFERENCES, keepDevicePrefs, Preferences, withoutDevicePrefs } from '@nvx/contracts/prefs';
import { type ChangeEvent, type RefObject, useState } from 'react';
import { notify } from '../../state/notify';
import { usePrefs } from '../../state/prefs';
import { Icon } from '../../ui/Icon';

const PREF_GROUP_WORDS: Record<PrefGroup, string> = {
  appearance: 'Look',
  layout: 'Layout and bars',
  reading: 'Reading',
  composer: 'Writing',
  keyboard: 'Keyboard',
  notifications: 'Notifications',
  accessibility: 'Accessibility',
  advanced: 'Effects, hints and CSS',
  lookups: 'Online lookups',
  web: 'Web search',
};

type Diff = { group: PrefGroup; key: string; from: unknown; to: unknown };

function diff(a: Preferences, b: Preferences): Diff[] {
  const out: Diff[] = [];
  for (const g of Object.keys(DEFAULT_PREFERENCES) as (keyof Preferences)[]) {
    if (g === 'version') continue;
    const ga = a[g] as Record<string, unknown>;
    const gb = b[g] as Record<string, unknown>;
    for (const k of Object.keys(gb)) {
      if (JSON.stringify(ga[k]) !== JSON.stringify(gb[k]))
        out.push({ group: g, key: k, from: ga[k], to: gb[k] });
    }
  }
  return out;
}

const show = (v: unknown) => {
  const s = typeof v === 'string' ? v : JSON.stringify(v);
  return s.length > 40 ? `${s.slice(0, 40)}…` : s;
};

export function ImportPreview({ next, onDone }: { next: Preferences; onDone: () => void }) {
  const prefs = usePrefs((s) => s.prefs);
  const replace = usePrefs((s) => s.replace);
  const changes = diff(prefs, next);
  const groups = [...new Set(changes.map((c) => c.group))];
  const [picked, setPicked] = useState<Set<PrefGroup>>(new Set(groups));
  const apply = () => {
    const merged = { ...prefs };
    for (const g of picked) (merged as Record<string, unknown>)[g] = next[g];
    replace(merged, { via: 'import' });
    notify({
      level: 'success',
      title: 'Settings imported',
      body: `${picked.size} ${picked.size === 1 ? 'group' : 'groups'} changed.`,
    });
    onDone();
  };
  return (
    <div className="import-preview m-raised">
      <header>
        <h3>Import settings</h3>
        <p className="mute">
          {changes.length === 0
            ? 'This file matches your settings already.'
            : `${changes.length} ${changes.length === 1 ? 'setting' : 'settings'} would change. Untick a group to leave it as it is.`}
        </p>
      </header>
      {groups.map((g) => (
        <fieldset key={g} className="import-preview__group">
          <label className="import-preview__head">
            <input
              type="checkbox"
              checked={picked.has(g)}
              onChange={(e) =>
                setPicked((s) => {
                  const n = new Set(s);
                  if (e.target.checked) n.add(g);
                  else n.delete(g);
                  return n;
                })
              }
            />
            <span>{PREF_GROUP_WORDS[g] ?? g}</span>
          </label>
          <ul>
            {changes
              .filter((c) => c.group === g)
              .map((c) => (
                <li key={c.key}>
                  <span className="mute">{c.key}</span>
                  <span data-num>{show(c.from)}</span>
                  <Icon name="arrowRight" size={11} />
                  <span data-num>{show(c.to)}</span>
                </li>
              ))}
          </ul>
        </fieldset>
      ))}
      <footer>
        <Button type="button" variant="quiet" size="sm" onClick={onDone}>
          Cancel
        </Button>
        <Button type="button" variant="primary" size="sm" onClick={apply} disabled={picked.size === 0}>
          Apply {picked.size === groups.length ? 'all' : picked.size}
        </Button>
      </footer>
    </div>
  );
}

export function exportSettings(): void {
  // Device-only settings (custom CSS, zoom, panel widths, effects) stay on this device.
  const blob = new Blob([JSON.stringify(withoutDevicePrefs(usePrefs.getState().prefs), null, 2)], {
    type: 'application/json',
  });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'ancile-settings.json';
  a.click();
  URL.revokeObjectURL(a.href);
  notify({
    level: 'success',
    title: 'Settings exported',
    body: 'ancile-settings.json is in your downloads.',
  });
}

export async function readSettingsFile(
  e: ChangeEvent<HTMLInputElement>,
  onParsed: (p: Preferences) => void,
): Promise<void> {
  const f = e.target.files?.[0];
  e.target.value = '';
  if (!f) return;
  try {
    const parsed = Preferences.safeParse(JSON.parse(await f.text()));
    if (!parsed.success) throw new Error(parsed.error.issues[0]?.message ?? 'invalid');
    // A file never brings device-only settings: this device keeps its own.
    onParsed(keepDevicePrefs(parsed.data, usePrefs.getState().prefs));
  } catch {
    notify({
      level: 'error',
      title: 'That file is not an NVX Ancile settings file',
      body: 'Choose a file made with Export settings (ancile-settings.json).',
    });
  }
}

export type FileRef = RefObject<HTMLInputElement | null>;
