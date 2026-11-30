/**
 * ------------------------------------------------------------------
 *  Title    |  Links into Settings land on a row
 *  Ref      |  ST1 §3, §10 (spec ST1)
 *  ID       |  cockpit/test
 * ------------------------------------------------------------------
 *  Purpose  |  Admin is gone and Settings has nine groups and Health.
 *           |  Every link the app makes into it, and every old address
 *           |  that is sent there, must name a group and a row that
 *           |  exist, or the link opens a page and scrolls to nothing.
 *  How      |  Reads the source for each settingsAt('group', 'row') and
 *           |  settingsPath(...) call and resolves it in the registry;
 *           |  checks the small tables the router uses (legacyGroups.ts,
 *           |  kept apart so the first download does not carry the
 *           |  registry) against the registry's own.
 * ------------------------------------------------------------------
 */

import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import {
  ADMIN_HOMES,
  groupById,
  LEGACY_GROUPS,
  resolveAddress,
  SETTING_GROUP_IDS,
} from '@nvx/contracts/settings-registry';
import { describe, expect, it } from 'vitest';
import { settingsAt, settingsPath } from '../src/lib/settingsAt';
import { SETTINGS_INDEX } from '../src/palette/settingsIndex';
import { ADMIN_REDIRECTS, adminTarget, LEGACY_GROUP_REDIRECTS } from '../src/settings/legacyGroups';

const SRC = resolve(__dirname, '../src');

function sourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) out.push(...sourceFiles(path));
    else if (/\.(ts|tsx)$/.test(name)) out.push(path);
  }
  return out;
}

/** settingsAt('models', 'nodes') and settingsPath('health', 'logs', ...): the group, and the row if one is named. */
const CALL = /\bsettings(?:At|Path)\(\s*'([a-z]+)'(?:\s*,\s*'([A-Za-z0-9-]*)')?/g;

describe('the helper', () => {
  it('gives the props of a router link, with filters only when there are some', () => {
    expect(settingsAt('models', 'nodes')).toEqual({
      to: '/settings/$group',
      params: { group: 'models' },
      hash: 'nodes',
    });
    expect(settingsAt('health', 'logs', { tab: 'logs' })).toEqual({
      to: '/settings/$group',
      params: { group: 'health' },
      hash: 'logs',
      search: { tab: 'logs' },
    });
    expect(settingsAt('look')).toEqual({ to: '/settings/$group', params: { group: 'look' }, hash: '' });
    expect(settingsAt('look', '', {})).not.toHaveProperty('search');
  });

  it('gives the same place as a path', () => {
    expect(settingsPath('models', 'nodes')).toBe('/settings/models#nodes');
    expect(settingsPath('health', 'traces', { tab: 'traces', trace: 'abc' })).toBe(
      '/settings/health?tab=traces&trace=abc#traces',
    );
    expect(settingsPath('look')).toBe('/settings/look');
  });
});

describe('every link the app makes into Settings', () => {
  const calls: { where: string; group: string; address: string }[] = [];
  for (const file of sourceFiles(SRC)) {
    const text = readFileSync(file, 'utf8');
    for (const m of text.matchAll(CALL))
      calls.push({ where: relative(SRC, file), group: m[1] as string, address: m[2] ?? '' });
  }

  it('finds the calls it checks', () => {
    // A rename of the helper, or a regex that stopped matching, must not turn this into a pass.
    expect(calls.length).toBeGreaterThan(40);
    expect(new Set(calls.map((c) => c.group)).size).toBeGreaterThan(5);
  });

  it('names a group of Settings and, when it names one, a row or section of that group', () => {
    for (const c of calls) {
      expect(SETTING_GROUP_IDS as readonly string[], `${c.where}: group ${c.group}`).toContain(c.group);
      if (c.address)
        expect(
          resolveAddress(c.group, c.address),
          `${c.where}: settingsAt('${c.group}', '${c.address}')`,
        ).not.toBeNull();
    }
  });

  it('is also true of the palette entries that open a row', () => {
    const opening = SETTINGS_INDEX.filter((d) => d.kind === 'opens' && d.address);
    expect(opening.length).toBeGreaterThan(0);
    for (const d of opening) {
      if (d.kind !== 'opens') continue;
      expect(groupById(d.group), `${d.key}: group ${d.group}`).toBeDefined();
      expect(resolveAddress(d.group, d.address ?? ''), `${d.key}: #${d.address}`).not.toBeNull();
    }
  });
});

describe('old Admin addresses', () => {
  it('has a home for every section the contracts name, and no others', () => {
    expect(Object.keys(ADMIN_REDIRECTS).sort()).toEqual(Object.keys(ADMIN_HOMES).sort());
  });

  it.each(Object.keys(ADMIN_HOMES))(
    '/admin/%s lands where the contracts say, on a row that exists',
    (section) => {
      const home = ADMIN_HOMES[section];
      const t = adminTarget(section);
      expect(t.group).toBe(home?.group);
      expect(t.hash).toBe(home?.hash ?? '');
      expect(t.search).toEqual(home?.search ?? {});
      if (t.hash) expect(resolveAddress(t.group, t.hash), `#${t.hash}`).not.toBeNull();
    },
  );

  it('calls the text filter of Logs and Traces find, since q is the search box of Settings', () => {
    expect(adminTarget('logs', { q: 'timeout', level: 'error' }).search).toEqual({
      find: 'timeout',
      level: 'error',
      tab: 'logs',
    });
    expect(adminTarget('traces', { q: 'model' }).search).toEqual({ find: 'model', tab: 'traces' });
    // Elsewhere q stays q.
    expect(adminTarget('models', { q: 'haiku' }).search).toEqual({ q: 'haiku' });
  });

  it('keeps the file, tab and trace an address carried', () => {
    expect(adminTarget('memory', { file: 'USER.md', tab: 'inbox' }).search).toEqual({
      file: 'USER.md',
      tab: 'inbox',
    });
    expect(adminTarget('traces', { trace: 'abc123' }).search).toEqual({ trace: 'abc123', tab: 'traces' });
    expect(adminTarget('logs', { trace: 'abc123' }).search).toEqual({ trace: 'abc123', tab: 'logs' });
  });

  it('opens Logs on its tab unless the address named another view', () => {
    expect(adminTarget('logs').search.tab).toBe('logs');
    expect(adminTarget('logs', { tab: 'traces' }).search.tab).toBe('traces');
    expect(adminTarget('decisions').search.tab).toBe('approvals');
  });

  it('lets a row named in the address win over the default one', () => {
    expect(adminTarget('logs', {}, '#diagnostics').hash).toBe('diagnostics');
    expect(adminTarget('logs', {}, '').hash).toBe('logs');
  });

  it('drops filters that are not text, and empty ones', () => {
    expect(adminTarget('logs', { q: { a: 1 }, level: '', since: ['x'] }).search).toEqual({ tab: 'logs' });
    expect(adminTarget('logs', { follow: 1, level: true }).search).toEqual({
      follow: '1',
      level: 'true',
      tab: 'logs',
    });
  });

  it('lands an unknown section on Health, the old front page, never on nothing', () => {
    for (const section of [undefined, '', 'banana', 'constructor', '__proto__', 'toString'])
      expect(adminTarget(section), String(section)).toEqual({ group: 'health', hash: '', search: {} });
  });
});

describe('old Settings pages', () => {
  it('is the same table as the contracts', () => {
    expect(Object.keys(LEGACY_GROUP_REDIRECTS).sort()).toEqual(Object.keys(LEGACY_GROUPS).sort());
    for (const [page, home] of Object.entries(LEGACY_GROUPS))
      expect(LEGACY_GROUP_REDIRECTS[page], page).toEqual(home);
  });

  it.each(Object.entries(LEGACY_GROUPS))(
    '/settings/%s lands on a group, and a row if it names one',
    (_page, home) => {
      expect(groupById(home.group)).toBeDefined();
      if (home.hash) expect(resolveAddress(home.group, home.hash), `#${home.hash}`).not.toBeNull();
    },
  );
});
