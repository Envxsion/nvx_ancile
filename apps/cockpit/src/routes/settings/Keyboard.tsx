/**
 * ------------------------------------------------------------------
 *  Title    |  Every shortcut
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Every shortcut, changeable. Press Change, press the new
 *           |  key (or two keys in a row for a sequence), and see at
 *           |  once if something else already uses it.
 *  How      |  Recording listens in the capture phase so nothing else
 *           |  reacts while you choose. Overrides live in preferences
 *           |  and reach the dispatcher through setOverrides().
 * ------------------------------------------------------------------
 */

import { Button } from '@nvx/aperture';
import { useEffect, useRef, useState } from 'react';
import { chordOf } from '../../keys/dispatch';
import {
  BINDINGS,
  type BindingDef,
  baseKeys,
  findConflicts,
  type Group,
  normalise,
} from '../../keys/registry';
import { usePrefs } from '../../state/prefs';
import { Kbd } from '../../ui/primitives';
import { KeymapTools } from './KeymapTools';
import { useSet } from './rows';

const GROUPS: Group[] = [
  'Everywhere',
  'Go to',
  'View',
  'Thread',
  'Lists',
  'Branch tree',
  'Flow editor',
  'Memory',
  'Notifications',
];

function Recorder({ onKeys, onCancel }: { onKeys: (keys: string) => void; onCancel: () => void }) {
  const [first, setFirst] = useState<string | null>(null);
  // The callbacks are new on every render of the row; read them through refs
  // so the listener (and the timer below) is not torn down when they change.
  const done = useRef(onKeys);
  const cancel = useRef(onCancel);
  done.current = onKeys;
  cancel.current = onCancel;

  // A single key with no modifier may start a sequence: wait a moment for a
  // second one, then take the single key. The timer lives in its own effect:
  // it used to be cleared by the re-render that showed "then…", so a single
  // key (F9, a letter) could never be recorded.
  useEffect(() => {
    if (!first) return;
    const timer = setTimeout(() => done.current(first), 700);
    return () => clearTimeout(timer);
  }, [first]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (['Shift', 'Control', 'Meta', 'Alt'].includes(e.key)) return;
      e.preventDefault();
      e.stopPropagation();
      const chord = chordOf(e);
      if (chord === 'escape' && !first) return cancel.current();
      if (first) return done.current(`${first} ${chord}`);
      if (!chord.includes('+')) setFirst(chord);
      else done.current(chord);
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [first]);
  return (
    <span className="key-rec" aria-live="polite">
      {first ? (
        <>
          <Kbd keys={first} /> then…
        </>
      ) : (
        'Press the new key'
      )}
    </span>
  );
}

function BindingRow({ b }: { b: BindingDef }) {
  const overrides = usePrefs((s) => s.prefs.keyboard.overrides);
  const set = useSet('keyboard');
  const [recording, setRecording] = useState(false);
  const [candidate, setCandidate] = useState<string | null>(null);
  // The default here is the browser-safe key when that set is on.
  const base = baseKeys(b.id) ?? b.keys;
  const current = overrides[b.id] ?? base;
  const changed = !!overrides[b.id] && normalise(overrides[b.id] ?? '') !== normalise(base);

  const conflicts = candidate
    ? findConflicts(
        BINDINGS.map((x) =>
          x.id === b.id
            ? { ...x, keys: candidate }
            : { ...x, keys: overrides[x.id] ?? baseKeys(x.id) ?? x.keys },
        ),
      ).filter((c) => c.a === b.id || c.b === b.id)
    : [];
  const clash = conflicts[0]
    ? BINDINGS.find((x) => x.id === (conflicts[0]?.a === b.id ? conflicts[0]?.b : conflicts[0]?.a))
    : undefined;

  const save = (keys: string) => {
    const next = { ...overrides };
    if (normalise(keys) === normalise(base)) delete next[b.id];
    else next[b.id] = keys;
    set({ overrides: next });
    setCandidate(null);
  };

  return (
    <div className="keyrow" data-changed={changed || undefined}>
      <span className="keyrow__label">
        {b.label}
        {changed ? <span className="setting__dot" title="Changed from the default" /> : null}
      </span>
      <span className="keyrow__keys">
        {recording ? (
          <Recorder
            onCancel={() => setRecording(false)}
            onKeys={(k) => {
              setRecording(false);
              setCandidate(k);
            }}
          />
        ) : candidate ? (
          <>
            <Kbd keys={candidate} />
            {clash ? <span className="keyrow__clash">Also {clash.label.toLowerCase()}</span> : null}
            <Button type="button" variant="primary" size="sm" onClick={() => save(candidate)}>
              {clash ? 'Use anyway' : 'Save'}
            </Button>
            <Button type="button" variant="link-quiet" onClick={() => setCandidate(null)}>
              Cancel
            </Button>
          </>
        ) : (
          <>
            <Kbd keys={current} binding={b.id} />
            <Button type="button" variant="link" onClick={() => setRecording(true)}>
              Change
            </Button>
            {changed ? (
              <Button type="button" variant="link-quiet" onClick={() => save(base)}>
                Reset
              </Button>
            ) : null}
          </>
        )}
      </span>
    </div>
  );
}

/** Every shortcut, in groups, each with Change and Reset; the reset-all button when any differs. */
export function ShortcutsList() {
  const overrides = usePrefs((s) => s.prefs.keyboard.overrides);
  const set = useSet('keyboard');
  return (
    <div className="st-shortcuts">
      <KeymapTools />
      {GROUPS.map((g) => {
        const rows = BINDINGS.filter((b) => b.group === g);
        if (!rows.length) return null;
        return (
          <section key={g} className="st-shortcuts__group" aria-label={g}>
            <h3 className="st-shortcuts__title" data-text="meta">
              {g}
            </h3>
            {rows.map((b) => (
              <BindingRow key={b.id} b={b} />
            ))}
          </section>
        );
      })}
      {Object.keys(overrides).length > 0 ? (
        <Button
          type="button"
          size="sm"
          className="settings__reset-keys"
          onClick={() => set({ overrides: {} })}
        >
          Put every key back
        </Button>
      ) : null}
    </div>
  );
}
