/**
 * ------------------------------------------------------------------
 *  Title    |  Keymap presets, export and import
 *  Ref      |  KB1 (Free part; spec SB4)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Above the list of shortcuts: choose a keymap to start
 *           |  from, save yours to a file, bring one in.
 *  How      |  A preset replaces your custom keys with its own and
 *           |  offers Undo. Importing reads the file (keys/keymaps.ts),
 *           |  refuses one that would give two actions the same key
 *           |  and names the pairs, and otherwise says how many keys it
 *           |  will set before it replaces yours. Both write the same
 *           |  `keyboard.overrides` that Change does.
 * ------------------------------------------------------------------
 */

import { Button, Segmented } from '@nvx/aperture';
import { type ChangeEvent, useRef, useState } from 'react';
import { detectBrowser, keptBy } from '../../keys/browser';
import { exportKeymap, PRESETS, parseKeymap, presetById, presetOf, tidy } from '../../keys/keymaps';
import { normalise } from '../../keys/registry';
import { notify } from '../../state/notify';
import { usePrefs } from '../../state/prefs';
import { type ConfirmCopy, ConfirmDialog } from '../../ui/Confirm';
import { useSet } from './rows';

export function KeymapTools() {
  const overrides = usePrefs((s) => s.prefs.keyboard.overrides);
  const set = useSet('keyboard');
  const file = useRef<HTMLInputElement>(null);
  const [confirm, setConfirm] = useState<{ copy: ConfirmCopy; apply: () => void } | null>(null);
  const current = presetOf(overrides)?.id ?? 'custom';

  /** Replace the custom keys, and offer the old ones back. */
  const replace = (next: Record<string, string>, title: string, body?: string) => {
    const before = overrides;
    set({ overrides: next });
    notify({
      level: 'success',
      title,
      ...(body && { body }),
      undo: () => set({ overrides: before }),
    });
  };

  const choose = (id: string) => {
    const p = presetById(id);
    if (!p) return;
    replace(tidy(p.overrides), `${p.name} keys are on`, p.line);
  };

  const onFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    e.target.value = '';
    if (!f) return;
    const text = await f.text().catch(() => '');
    const r = parseKeymap(text);
    if (!r.ok) {
      notify({
        level: 'error',
        title: 'That keymap could not be used',
        body: `${r.problems.slice(0, 3).join(' ')} Nothing was changed.`,
      });
      return;
    }
    const n = Object.keys(r.overrides).length;
    const kept = keptBy(detectBrowser());
    const lost = Object.entries(r.overrides)
      .filter(([, keys]) => kept.has(normalise(keys).split(' ')[0] ?? ''))
      .map(([id]) => id);
    setConfirm({
      copy: {
        title: r.name ? `Use the keymap "${r.name}"?` : 'Use this keymap?',
        body: (
          <>
            <span>
              It sets {n} {n === 1 ? 'shortcut' : 'shortcuts'} and replaces the custom keys you have now. You
              can undo it afterwards.
            </span>
            {lost.length ? (
              <span className="mute">
                {' '}
                {lost.length} of them {lost.length === 1 ? 'uses a key' : 'use keys'} this browser keeps for
                itself, so {lost.length === 1 ? 'it' : 'they'} will not work here.
              </span>
            ) : null}
            {r.notes.length ? <span className="mute"> {r.notes.slice(0, 2).join(' ')}</span> : null}
          </>
        ),
        action: 'Use this keymap',
        tone: 'primary',
      },
      apply: () => replace(r.overrides, 'Keymap imported', `${n} ${n === 1 ? 'shortcut' : 'shortcuts'} set.`),
    });
  };

  const save = () => {
    const blob = new Blob([exportKeymap(overrides)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'ancile-keymap.json';
    a.click();
    URL.revokeObjectURL(a.href);
    notify({ level: 'success', title: 'Keymap exported', body: 'ancile-keymap.json is in your downloads.' });
  };

  return (
    <div className="keymap-tools">
      <Segmented
        label="Keymap"
        size="sm"
        value={current}
        onChange={(v) => v !== 'custom' && choose(v)}
        options={[
          ...PRESETS.map((p) => ({ value: p.id as string, label: p.name })),
          ...(current === 'custom' ? [{ value: 'custom', label: 'Your own' }] : []),
        ]}
      />
      <span className="keymap-tools__acts">
        <Button type="button" variant="link-quiet" onClick={save}>
          Export keymap
        </Button>
        <Button type="button" variant="link-quiet" onClick={() => file.current?.click()}>
          Import keymap
        </Button>
        <input
          ref={file}
          type="file"
          accept="application/json,.json"
          className="sr-only"
          tabIndex={-1}
          aria-label="Choose a keymap file"
          onChange={(e) => void onFile(e)}
        />
      </span>
      <ConfirmDialog
        copy={confirm?.copy ?? null}
        onConfirm={() => confirm?.apply()}
        onClose={() => setConfirm(null)}
      />
    </div>
  );
}
