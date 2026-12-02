/**
 * ------------------------------------------------------------------
 *  Title    |  Settings registry tests
 *  Ref      |  ST1 §5.1, §11 (spec ST1)
 *  ID       |  contracts
 * ------------------------------------------------------------------
 *  Purpose  |  The registry is the only place a setting is declared:
 *           |  every row has one home, every preference has one row,
 *           |  no default is written anywhere else, every choice and
 *           |  range the registry offers is one the schema accepts,
 *           |  and the inventory of today's Cockpit is accounted for.
 * ------------------------------------------------------------------
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_PREFERENCES,
  DEVICE_PREFS,
  diffPrefs,
  Preferences,
  prefLeaves,
  withPrefLeaf,
} from '../src/prefs';
import { canChange } from '../src/settings-changes';
import {
  addressOf,
  entryById,
  entryForPref,
  hrefOf,
  LEGACY_GROUPS,
  LEGACY_SETTING_KEYS,
  MAX_ESSENTIALS,
  PANEL_IDS,
  PREF_DEFAULTS,
  REGISTRY,
  resolveAddress,
  SETTING_GROUP_IDS,
  SETTING_GROUPS,
} from '../src/settings-registry';

// Every group is built: ST1a built four, ST1b the other five and Health.
const BUILT = SETTING_GROUPS.map((g) => g.id);

describe('the registry', () => {
  it('gives every row one id, in a group that exists, prefixed by that group', () => {
    const ids = REGISTRY.map((e) => e.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const e of REGISTRY) {
      expect(SETTING_GROUP_IDS).toContain(e.group);
      expect(e.id.startsWith(`${e.group}.`)).toBe(true);
    }
  });

  it('gives every row an address that is unique inside its group', () => {
    const seen = new Set<string>();
    for (const e of REGISTRY) {
      const key = `${e.group}#${addressOf(e)}`;
      expect(seen.has(key), key).toBe(false);
      seen.add(key);
    }
  });

  it('shows at most five essentials per group', () => {
    for (const g of SETTING_GROUPS) {
      const essentials = REGISTRY.filter((e) => e.group === g.id && e.level === 'essential');
      expect(essentials.length, g.id).toBeLessThanOrEqual(MAX_ESSENTIALS);
    }
    for (const id of BUILT)
      expect(REGISTRY.some((e) => e.group === id && e.level === 'essential')).toBe(true);
  });

  it('marks a row complex when it is more or advanced, risky, or flagged, and explains it in two lines', () => {
    for (const e of REGISTRY) {
      if (e.level !== 'essential' || e.risk !== 'normal') expect(e.complex, e.id).toBe(true);
      if (BUILT.includes(e.group) && e.complex) {
        expect(e.help, `${e.id} has no help text`).toBeTruthy();
        expect((e.help ?? '').length, `${e.id} help is longer than two lines`).toBeLessThanOrEqual(200);
        expect(e.guide, e.id).toMatch(/^[a-z-]+#[a-z0-9-]+$/);
      }
    }
  });

  it('writes its words as the product does: sentence case, British, no em dashes, no hype', () => {
    for (const e of REGISTRY) {
      for (const text of [e.label, e.line, e.help ?? '']) {
        expect(text, e.id).not.toMatch(/[\u2014–]/);
        expect(text, e.id).not.toMatch(/\b(colors?|behaviors?|customi[zs]e|gray)\b/i);
        expect(text, e.id).not.toMatch(/!/);
      }
      expect(e.line.length, `${e.id} line`).toBeLessThanOrEqual(130);
      expect(e.line.endsWith('.'), `${e.id} line ends in a full stop`).toBe(true);
    }
  });

  it('gives every row a live control and a place to live, with nothing left pointing at an old page', () => {
    for (const e of REGISTRY) {
      expect(JSON.stringify(e), e.id).not.toMatch(
        /legacy|\/admin\/|\/settings\/(keys|decisions|usage|sources)/,
      );
      const c = e.control;
      if (c.kind === 'panel') expect(PANEL_IDS, e.id).toContain(c.id);
      // A row is one of: a preference, a device value, a value Core holds, a panel, a pointer to a
      // notebook or a thread, a button the Cockpit draws, or something found inside another row's panel.
      const homes = [
        !!e.pref,
        !!e.local,
        e.held,
        c.kind === 'panel',
        c.kind === 'where',
        c.kind === 'custom',
        !!e.host,
      ].filter(Boolean);
      expect(homes.length, `${e.id} has no home`).toBeGreaterThan(0);
    }
  });

  it('draws each panel once, in one row, and keeps a hosted row in its host’s group', () => {
    const seen = new Map<string, string>();
    for (const e of REGISTRY) {
      if (e.control.kind === 'panel') {
        expect(
          seen.get(e.control.id),
          `${e.control.id} in ${e.id} and ${seen.get(e.control.id)}`,
        ).toBeUndefined();
        seen.set(e.control.id, e.id);
      }
      if (e.host) {
        const host = entryById(e.host);
        expect(host, `${e.id} -> ${e.host}`).toBeDefined();
        expect(host?.group, e.id).toBe(e.group);
        expect(host?.control.kind, `${e.id} is hosted by a row that is not a panel`).toBe('panel');
        expect(host?.host, `${e.id} is hosted by a hosted row`).toBeNull();
        expect(e.level, `${e.id} is hosted and essential`).not.toBe('essential');
      }
      if (e.control.kind === 'jump') expect(e.host, `${e.id} jumps nowhere`).toBeTruthy();
    }
    for (const id of PANEL_IDS) expect(seen.has(id), `panel ${id} has no row`).toBe(true);
  });

  it('holds a value in Core only as a plain choice, switch or range with a default the choices include', () => {
    const held = REGISTRY.filter((e) => e.held);
    expect(held.length).toBeGreaterThanOrEqual(20);
    for (const e of held) {
      expect(e.pref, e.id).toBeNull();
      expect(e.local, e.id).toBeNull();
      expect(e.default, `${e.id} has no default`).not.toBeUndefined();
      // SK1: a background job's model is held as one short string, drawn by the Cockpit (jobModel).
      const jobModel = e.control.kind === 'custom' && e.control.id === 'jobModel';
      if (jobModel) expect(typeof e.default, e.id).toBe('string');
      else expect(['choice', 'toggle', 'range'], e.id).toContain(e.control.kind);
      if (e.control.kind === 'choice')
        expect(
          e.control.options.some((o) => o.value === e.default),
          `${e.id} default is a choice`,
        ).toBe(true);
      if (e.control.kind === 'toggle') expect(typeof e.default, e.id).toBe('boolean');
    }
  });

  it('never holds a value whose undo would delete data or create a grant without asking first', () => {
    // These keep their own Save or confirm step; putting an old value back from a list would skip it.
    for (const id of [
      'computer.storageLimit',
      'computer.versionLimit',
      'models.claudeExcluded',
      'privacy.grants',
      'knowledge.embedding',
      'models.routing',
    ])
      expect(entryById(id)?.held, id).toBe(false);
  });

  it('shows a Pro row as locked, never as a broken control', () => {
    const pro = REGISTRY.filter((e) => e.tier === 'pro');
    expect(pro.length).toBeGreaterThanOrEqual(10);
    for (const e of pro) {
      const c = e.control;
      const locked =
        (c.kind === 'custom' && c.id === 'proLocked') ||
        (c.kind === 'panel' && /^pro[A-Z]|^proLocked$/.test(c.id));
      // A Pro panel is a Pro screen (SE3): it draws its own locked state when the licence lacks the feature.
      expect(locked || c.kind === 'panel', e.id).toBe(true);
    }
  });

  it('keeps every privacy or safety row the paired browser’s alone', () => {
    const risky = REGISTRY.filter((e) => e.risk !== 'normal');
    expect(risky.length).toBeGreaterThanOrEqual(30);
    for (const e of risky) {
      for (const kind of ['agent', 'extension', 'automatic', 'device'] as const)
        expect(canChange(e, { kind }, true), `${e.id} by ${kind}`).toBe(false);
      expect(canChange(e, { kind: 'you' }, false), `${e.id} without the browser`).toBe(false);
      expect(canChange(e, { kind: 'you' }, true), `${e.id} by you`).toBe(true);
    }
    expect(entryById('look.customCss')?.content).toBe(true);
    // The backing routes of these are session-only (localAuth SESSION_WRITES), so their rows must be too.
    for (const id of [
      'models.apiKeys',
      'models.claudeInstall',
      'models.claudeAutoImport',
      'models.claudeJudges',
      'models.claudeExcluded',
      'models.modelsList',
      'models.routing',
      'models.creditFirst',
      'privacy.preset',
      'privacy.grants',
      'computer.licence',
      'computer.storage',
      'computer.pairedBrowsers',
      'extensions.automations',
      'extensions.mcpServers',
      'extensions.codingLab',
    ])
      expect(entryById(id)?.risk, id).not.toBe('normal');
  });

  it('lets the device-only preferences be exactly the device-scope rows that are preferences', () => {
    const device = Object.entries(DEVICE_PREFS).flatMap(([g, keys]) =>
      (keys as readonly string[]).map((k) => `${g}.${k}`),
    );
    const rows = REGISTRY.filter((e) => e.pref && e.scope === 'device').map((e) => e.pref);
    expect(rows.sort()).toEqual(device.sort());
  });
});

describe('preferences and the registry', () => {
  const leaves = prefLeaves(DEFAULT_PREFERENCES);

  it('has exactly one row for every preference, and a preference for every row', () => {
    for (const path of Object.keys(leaves)) {
      expect(REGISTRY.filter((e) => e.pref === path).length, path).toBe(1);
    }
    for (const e of REGISTRY.filter((x) => x.pref)) expect(leaves, e.id).toHaveProperty(e.pref as string);
  });

  it('takes every default from the registry', () => {
    for (const [path, value] of Object.entries(leaves)) {
      expect(entryForPref(path)?.default, path).toEqual(value);
    }
  });

  it('declares no default outside the registry', () => {
    const src = readFileSync(resolve(__dirname, '../src/prefs.ts'), 'utf8');
    // Everything before HelpProgress is the preference schema; the help progress is not a setting.
    const schema = src.slice(0, src.indexOf('export const HelpProgress'));
    const calls = [...schema.matchAll(/\.(default|catch)\(([^\n]*)\),?\s*$/gm)].map((m) => m[2] as string);
    const allowed =
      /^(D\.[A-Za-z.]+|\{ \.\.\.D\.[A-Za-z.]+ \}|\[\.\.\.D\.[A-Za-z.]+\]|[A-Za-z]+Prefs\.parse\(\{\}\)|1)\)?$/;
    for (const arg of calls) {
      if (arg.startsWith('(') || arg.startsWith('/')) continue; // prose in a comment
      expect(arg.replace(/\)+$/, ''), `a default written in prefs.ts: ${arg}`).toMatch(
        /^(D\.[A-Za-z.]+|\{ \.\.\.D\.[A-Za-z.]+ \}|\[\.\.\.D\.[A-Za-z.]+\]|[A-Za-z]+Prefs\.parse\(\{\}|1)/,
      );
    }
    expect(allowed.test('D.appearance.zoom')).toBe(true);
    expect(calls.length).toBeGreaterThan(40);
    // And the table itself is the registry's: a row's default is read from it.
    expect(entryById('look.size')?.default).toBe(PREF_DEFAULTS.appearance.zoom);
  });

  it('parses an old file that lacks the newer preferences, and drops the dead rail key', () => {
    const old = {
      layout: { rail: 'hidden', density: 'compact' },
      reading: { size: 17 },
      notifications: { position: 'top-right' },
    };
    const p = Preferences.parse(old);
    expect(p.layout.density).toBe('compact');
    expect(p.reading.size).toBe(17);
    expect(p.reading.copyFormat).toBe('markdown');
    expect(p.reading.teamwork).toBe('flow');
    expect(p.notifications.dnd).toBe(false);
    expect('rail' in p.layout).toBe(false);
  });

  it('offers only choices the schema accepts, and ranges it accepts at both ends', () => {
    for (const e of REGISTRY.filter((x) => x.pref)) {
      const c = e.control;
      if (c.kind === 'choice') {
        for (const o of c.options) {
          const next = withPrefLeaf(DEFAULT_PREFERENCES, e.pref as string, o.value);
          const parsed = Preferences.safeParse(next);
          expect(parsed.success, `${e.id}: ${String(o.value)}`).toBe(true);
          // A choice the schema would quietly change to another is a lie.
          if (parsed.success)
            expect(prefLeaves(parsed.data)[e.pref as string], `${e.id}: ${String(o.value)}`).toEqual(o.value);
        }
        expect(
          c.options.some((o) => o.value === e.default),
          `${e.id} default is a choice`,
        ).toBe(true);
      }
      if (c.kind === 'range') {
        for (const v of [c.min, c.max]) {
          const parsed = Preferences.safeParse(withPrefLeaf(DEFAULT_PREFERENCES, e.pref as string, v));
          expect(parsed.success, `${e.id}: ${v}`).toBe(true);
        }
        expect(e.default as number).toBeGreaterThanOrEqual(c.min);
        expect(e.default as number).toBeLessThanOrEqual(c.max);
      }
      if (c.kind === 'toggle') expect(typeof e.default, e.id).toBe('boolean');
    }
  });

  it('tells the leaves that changed', () => {
    const next = withPrefLeaf(
      withPrefLeaf(DEFAULT_PREFERENCES, 'layout.status.clock', true),
      'appearance.zoom',
      1.2,
    );
    expect(diffPrefs(DEFAULT_PREFERENCES, next)).toEqual([
      { path: 'appearance.zoom', from: 1, to: 1.2 },
      { path: 'layout.status.clock', from: false, to: true },
    ]);
    expect(diffPrefs(next, next)).toEqual([]);
  });
});

describe('the inventory of today’s Cockpit', () => {
  type Inventory = {
    items: { ref: string; name: string; rows: string[] }[];
    excluded: { name: string; reason: string }[];
    added: { row: string; reason: string }[];
  };
  const inv = JSON.parse(
    readFileSync(resolve(__dirname, 'fixtures/settings-inventory.json'), 'utf8'),
  ) as Inventory;

  it('gives every inventory item a home that exists', () => {
    for (const item of inv.items) {
      expect(item.rows.length, item.name).toBeGreaterThan(0);
      for (const id of item.rows) expect(entryById(id), `${item.name} -> ${id}`).toBeDefined();
    }
  });

  it('claims every registry row once or says why it was added', () => {
    const claimed = new Set(inv.items.flatMap((i) => i.rows));
    const added = new Set(inv.added.map((a) => a.row));
    for (const a of inv.added) {
      expect(entryById(a.row), a.row).toBeDefined();
      expect(claimed.has(a.row), `${a.row} is added and also claimed`).toBe(false);
      expect(a.reason.length).toBeGreaterThan(20);
    }
    for (const e of REGISTRY)
      expect(claimed.has(e.id) || added.has(e.id), `${e.id} has no inventory item`).toBe(true);
  });

  it('never gives one row two homes', () => {
    // A row may be named by two items (one setting seen from two sides), but never in two groups.
    const homes = new Map<string, string>();
    for (const e of REGISTRY) homes.set(e.id, e.group);
    for (const item of inv.items)
      for (const id of item.rows) expect(homes.get(id)).toBe(entryById(id)?.group);
    expect(new Set(REGISTRY.map((e) => e.id)).size).toBe(REGISTRY.length);
  });

  it('says why anything was left out', () => {
    for (const x of inv.excluded) expect(x.reason.length, x.name).toBeGreaterThan(15);
  });
});

describe('addresses and old links', () => {
  it('builds the address of a row and finds it again', () => {
    const e = entryById('look.lamp.usage');
    expect(e && addressOf(e)).toBe('lamp-usage');
    expect(e && hrefOf(e)).toBe('/settings/look#lamp-usage');
    expect(resolveAddress('look', '#effects')?.entry?.id).toBe('look.effects');
    expect(resolveAddress('look', 'look.effects')?.entry?.id).toBe('look.effects');
    expect(resolveAddress('look', '#layout-and-bars')?.section).toBe('Layout and bars');
    expect(resolveAddress('look', '#nothing-here')).toBeNull();
  });

  it('sends every old group and palette key to a row or group that exists', () => {
    for (const [old, to] of Object.entries(LEGACY_GROUPS)) {
      expect(SETTING_GROUP_IDS, old).toContain(to.group);
      if (to.hash) expect(resolveAddress(to.group, to.hash), `${old} -> ${to.hash}`).not.toBeNull();
    }
    for (const [key, id] of Object.entries(LEGACY_SETTING_KEYS)) expect(entryById(id), key).toBeDefined();
  });
});
