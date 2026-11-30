/**
 * ------------------------------------------------------------------
 *  Title    |  Keymaps: presets, export and import
 *  Ref      |  KB1 (Free part; spec SB4) · DESIGN.md §13.2
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Start from a keymap that suits you (Default, Vim-style,
 *           |  Mac-style), take your own to another computer, and bring
 *           |  one in, without a bad file ever leaving a key doing two
 *           |  things.
 *  How      |  A keymap is only what differs from the defaults: a map
 *           |  of keymap id to keys, the same shape as the saved
 *           |  `keyboard.overrides`. exportKeymap() writes it as a
 *           |  small JSON file; parseKeymap() reads one back, checks
 *           |  every id and every key, and runs the same conflict
 *           |  check as pressing Change on one row (findConflicts):
 *           |  a file that would give two actions one key is refused,
 *           |  with the pairs named. Ids this version does not have
 *           |  are left out and said, so a keymap from a newer
 *           |  version still brings in what it can.
 *  Note     |  Keymap sync and a team keymap are Pro and not here. A
 *           |  key the current browser keeps for itself is allowed and
 *           |  noted, as pressing Change does not stop it either.
 * ------------------------------------------------------------------
 */

import { BINDINGS, displayKeys, findConflicts, normalise } from './registry';

export const KEYMAP_FORMAT = 'nvx-ancile-keymap';
const MAX_BYTES = 100_000;

export interface KeymapFile {
  format: typeof KEYMAP_FORMAT;
  version: 1;
  name?: string;
  /** Only what differs from the defaults. */
  bindings: Record<string, string>;
}

export interface Preset {
  id: 'default' | 'vim' | 'mac';
  name: string;
  /** One line: what it changes. */
  line: string;
  overrides: Record<string, string>;
}

export const PRESETS: readonly Preset[] = [
  { id: 'default', name: 'Default', line: 'The keys NVX Ancile comes with.', overrides: {} },
  {
    id: 'vim',
    name: 'Vim-style',
    line: 'J and K between questions, H and L between versions, Ctrl+O and Ctrl+I for back and forward.',
    overrides: {
      'question.prev': 'k',
      'question.next': 'j',
      'sibling.prev': 'h',
      'sibling.next': 'l',
      'history.back': 'mod+o',
      'history.forward': 'mod+i',
    },
  },
  {
    id: 'mac',
    name: 'Mac-style',
    line: 'The sidebar on Cmd+Option+S and the side panel on Cmd+Option+I, as in Finder and Safari.',
    overrides: {
      'rail.toggle': 'mod+alt+s',
      'drawer.toggle': 'mod+alt+i',
    },
  },
];

export const presetById = (id: string): Preset | undefined => PRESETS.find((p) => p.id === id);

/** The preset these overrides are exactly, or null (a keymap of your own). */
export function presetOf(overrides: Readonly<Record<string, string>>): Preset | null {
  const mine = tidy(overrides);
  return (
    PRESETS.find((p) => {
      const theirs = tidy(p.overrides);
      const ids = Object.keys(theirs);
      return ids.length === Object.keys(mine).length && ids.every((id) => mine[id] === theirs[id]);
    }) ?? null
  );
}

const defaultKeys = (id: string): string | undefined => {
  const k = BINDINGS.find((b) => b.id === id)?.keys;
  return k ? normalise(k) : undefined;
};

/** Normalised, with entries that only repeat the default left out, and ids that do not exist dropped. */
export function tidy(overrides: Readonly<Record<string, string>>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [id, keys] of Object.entries(overrides)) {
    const base = defaultKeys(id);
    if (base === undefined || !keys.trim()) continue;
    const n = normalise(keys);
    if (n !== base) out[id] = n;
  }
  return out;
}

export function exportKeymap(overrides: Readonly<Record<string, string>>, name?: string): string {
  const file: KeymapFile = {
    format: KEYMAP_FORMAT,
    version: 1,
    ...(name && { name }),
    bindings: tidy(overrides),
  };
  return `${JSON.stringify(file, null, 2)}\n`;
}

const NAMED = new Set([
  'enter',
  'escape',
  'tab',
  'space',
  'backspace',
  'delete',
  'home',
  'end',
  'pageup',
  'pagedown',
  'arrowup',
  'arrowdown',
  'arrowleft',
  'arrowright',
]);
const MODS = new Set(['mod', 'alt', 'shift']);

/** Whether one chord reads as keys: modifiers, then one key (a character, a named key or F1 to F24). */
export function validChord(chord: string): boolean {
  const parts = chord.split('+');
  const key = parts.pop() ?? '';
  if (!key || parts.some((m) => !MODS.has(m)) || new Set(parts).size !== parts.length) return false;
  return key.length === 1 || NAMED.has(key) || /^f([1-9]|1\d|2[0-4])$/.test(key);
}

/** Whether `keys` is one chord, or two in a row ("g n"). */
export const validKeys = (keys: string): boolean => {
  const chords = normalise(keys).split(' ');
  return chords.length >= 1 && chords.length <= 2 && chords.every(validChord);
};

export type ImportResult =
  | { ok: true; overrides: Record<string, string>; name: string | null; notes: string[] }
  | { ok: false; problems: string[] };

const label = (id: string) => BINDINGS.find((b) => b.id === id)?.label ?? id;

/** Read a keymap file. Nothing is applied here: the caller shows the result and asks. */
export function parseKeymap(text: string): ImportResult {
  if (text.length > MAX_BYTES) return { ok: false, problems: ['That file is too large to be a keymap.'] };
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return { ok: false, problems: ['That file is not a keymap. Choose one exported from NVX Ancile.'] };
  }
  const file = raw as Partial<KeymapFile> | null;
  if (!file || typeof file !== 'object' || file.format !== KEYMAP_FORMAT)
    return { ok: false, problems: ['That file is not an NVX Ancile keymap.'] };
  if (file.version !== 1)
    return {
      ok: false,
      problems: ['That keymap is from a newer version. Update NVX Ancile, then try again.'],
    };
  const bindings = file.bindings;
  if (!bindings || typeof bindings !== 'object' || Array.isArray(bindings))
    return { ok: false, problems: ['That keymap has no shortcuts in it.'] };

  const notes: string[] = [];
  const problems: string[] = [];
  const picked: Record<string, string> = {};
  for (const [id, keys] of Object.entries(bindings as Record<string, unknown>)) {
    if (!BINDINGS.some((b) => b.id === id)) {
      notes.push(`Left out "${id}": this version has no such shortcut.`);
      continue;
    }
    if (typeof keys !== 'string' || !validKeys(keys)) {
      problems.push(`"${label(id)}" has keys that cannot be read: ${JSON.stringify(keys)}.`);
      continue;
    }
    picked[id] = normalise(keys);
  }
  if (problems.length) return { ok: false, problems };

  const overrides = tidy(picked);
  // The same check as pressing Change on a row, over the whole result.
  const effective = BINDINGS.map((b) => ({ ...b, keys: overrides[b.id] ?? b.keys }));
  const changed = new Set(Object.keys(overrides));
  const clashes = findConflicts(effective).filter((c) => changed.has(c.a) || changed.has(c.b));
  if (clashes.length)
    return {
      ok: false,
      problems: clashes.slice(0, 5).map(
        (c) =>
          `"${label(c.a)}" and "${label(c.b)}" would both use ${displayKeys(c.keys)
            .map((chord) => chord.join('+'))
            .join(' then ')}.`,
      ),
    };
  return { ok: true, overrides, name: typeof file.name === 'string' ? file.name.slice(0, 60) : null, notes };
}
