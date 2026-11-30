/**
 * SK1: the palette's settings are a view of the registry. Every row is there once, under the name the old
 * hand-written list gave it where it had one, and a row that carries risk, a Pro lock or a value Core holds
 * opens Settings instead of changing in the palette.
 */
import { DEFAULT_PREFERENCES } from '@nvx/contracts/prefs';
import { entryById, LEGACY_SETTING_KEYS, REGISTRY } from '@nvx/contracts/settings-registry';
import { describe, expect, it } from 'vitest';
import { defOf, SETTINGS_INDEX, settingByKey } from '../src/palette/settingsIndex';

/** The 37 names the hand-written list used before it read the registry. */
const OLD_KEYS = [
  'theme',
  'accent',
  'tint',
  'contrast',
  'material',
  'statusbar',
  'grain',
  'gilt',
  'corners',
  'font',
  'zoom',
  'density',
  'presentation',
  'widths',
  'status',
  'text-size',
  'line-height',
  'reading-width',
  'citations',
  'send',
  'snippets',
  'shortcut',
  'toasts',
  'motion',
  'large-targets',
  'underline-links',
  'readable-font',
  'letter-spacing',
  'colour-vision',
  'hints',
  'developer',
  'css',
  'claude-code',
  'claude-code-import',
  'effects',
  'ocr',
  'meaning-search',
];

/** The key a row has in the palette: the name the old list gave it, else its id. */
const keyOf = (id: string) => Object.entries(LEGACY_SETTING_KEYS).find(([, v]) => v === id)?.[0] ?? id;

describe('the palette’s settings', () => {
  it('has one result for every row of the registry that this build shows, and no others', () => {
    const shown = REGISTRY.filter((e) => !e.desktopOnly && !e.proBuildOnly);
    expect(SETTINGS_INDEX).toHaveLength(shown.length);
    const keys = SETTINGS_INDEX.map((d) => d.key);
    expect(new Set(keys).size, 'two results share a key').toBe(keys.length);
  });

  it('keeps every name the old list used, each on the row that took it', () => {
    expect(OLD_KEYS).toHaveLength(37);
    for (const k of OLD_KEYS) {
      const def = settingByKey(k);
      expect(def, k).toBeDefined();
      const id = LEGACY_SETTING_KEYS[k];
      expect(id, `${k} has an old name in the registry`).toBeDefined();
      expect(entryById(id as string), k).toBeDefined();
      expect(def?.group, k).toBe(entryById(id as string)?.group);
    }
  });

  it('changes a plain on-or-off and pick-one preference in place, and opens everything else', () => {
    expect(settingByKey('grain')?.kind).toBe('toggle');
    expect(settingByKey('theme')?.kind).toBe('choice');
    expect(settingByKey('effects')?.kind).toBe('choice');
    // A range, a panel, a value Core holds, a row that lives on a notebook: all open Settings.
    for (const id of ['look.size', 'models.routing', 'knowledge.memoryLearns', 'knowledge.instructions'])
      expect(settingByKey(keyOf(id))?.kind, id).toBe('opens');
    for (const k of ['models.job.factcheck', 'models.job.web'])
      expect(settingByKey(k)?.kind, k).toBe('opens');
  });

  it('never changes a privacy or safety row, a Pro row or a held row from a search result', () => {
    for (const e of REGISTRY) {
      if (e.risk === 'normal' && e.tier === 'free' && !e.held && !e.host) continue;
      expect(defOf(e).kind, e.id).toBe('opens');
    }
  });

  it('names a preference that exists, with the value it has now among its options, for every in-place result', () => {
    for (const d of SETTINGS_INDEX) {
      if (d.kind === 'opens') continue;
      const group = DEFAULT_PREFERENCES[d.prefGroup] as unknown as Record<string, unknown>;
      expect(d.pref in group, `${d.key} -> ${d.prefGroup}.${d.pref}`).toBe(true);
      if (d.kind === 'choice')
        expect(
          d.options.map((o) => o.value),
          d.key,
        ).toContain(group[d.pref]);
    }
  });

  it('opens each row at its own address, and finds a moved row by the words it was found by before', () => {
    const jobs = settingByKey('models.job.factcheck');
    expect(jobs).toMatchObject({ kind: 'opens', group: 'models', address: 'job-factcheck' });
    expect(`${jobs?.label} ${jobs?.words}`.toLowerCase()).toContain('which model checks facts');
    // A row folded into another section is still the same row.
    expect(settingByKey('reading.copyFormat')).toMatchObject({ group: 'reading' });
  });
});
