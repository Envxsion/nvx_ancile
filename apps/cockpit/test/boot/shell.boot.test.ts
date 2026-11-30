/**
 * Boot suite for the Cockpit (DESIGN.md §14). Fast, no network: the brand
 * tokens are intact in both themes, the keymap has no conflicts, every
 * route resolves, every old admin section lands on a real group and row of
 * Settings, and the inlined theme script matches the one in @nvx/aperture.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { BOOT_SCRIPT } from '@nvx/aperture';
import { groupById, resolveAddress } from '@nvx/contracts/settings-registry';
import { describe, expect, it } from 'vitest';
import { BINDINGS, findConflicts } from '../../src/keys/registry';
import { PRO_SURFACES } from '../../src/pro/slot';
// Imported with the file, not inside the test: loading every screen is the
// slow part, and under a full parallel run it overran the 5 s test budget
// although the routes themselves resolve at once.
import { router } from '../../src/router';
import { ADMIN_REDIRECTS, adminTarget } from '../../src/settings/legacyGroups';

const read = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8');

describe('boot: brand tokens', () => {
  const dark = read('../../../../packages/aperture/src/tokens/world-night.css');
  const light = read('../../../../packages/aperture/src/tokens/world-day.css');
  const legacy = read('../../../../packages/aperture/src/tokens/legacy.css');
  const identity = read('../../../../packages/aperture/src/ancile.css');

  it.each(['--ground', '--surface', '--surface-2', '--ink', '--ink-3', '--hair', '--ok', '--warn', '--fail'])(
    'defines %s in dark and light',
    (name) => {
      expect(dark).toContain(`${name}:`);
      expect(light).toContain(`${name}:`);
    },
  );

  it.each(['--void', '--lift', '--lift-2', '--fg', '--mute', '--edge'])(
    'keeps the older name %s as an alias, in dark and light',
    (name) => {
      expect(legacy.match(new RegExp(`${name}:`, 'g'))?.length ?? 0).toBeGreaterThanOrEqual(2);
    },
  );

  it.each(['--signal', '--signal-rgb', '--signal-fill'])('each world defines %s', (name) => {
    expect(dark).toContain(`${name}:`);
    expect(light).toContain(`${name}:`);
  });

  it.each(['--signal-ink', '--on-signal'])('identity defines %s for both themes', (name) => {
    expect(identity.match(new RegExp(`${name}:`, 'g'))?.length ?? 0).toBeGreaterThanOrEqual(2);
  });
});

describe('boot: keymap', () => {
  it('has no conflicting bindings', () => {
    expect(findConflicts()).toEqual([]);
  });
  it('has unique ids', () => {
    const ids = BINDINGS.map((b) => b.id);
    expect(new Set(ids).size).toBe(ids.length);
  });
});

describe('boot: routes', () => {
  it('resolves every route', () => {
    const ids = Object.keys(router.routesById);
    for (const id of ['/', '/t/$threadId', '/n/$notebookId', '/setup', '/admin', '/admin/$section']) {
      expect(ids).toContain(id);
    }
  });
  it('sends every old admin section to a real group and row of Settings', () => {
    const required = [
      'health',
      'compute',
      'permissions',
      'decisions',
      'memory',
      'logs',
      'traces',
      'models',
      'routing',
      'plugins',
      'automations',
      'diagnostics',
      'license',
      // Pro features: their screen with Pro, a card explaining them without.
      ...PRO_SURFACES.filter((s) => s.place === 'admin').map((s) => s.id),
    ];
    for (const id of required) expect(Object.keys(ADMIN_REDIRECTS), id).toContain(id);
    // Admin is gone, so an address that still names a section must land on a page that exists.
    for (const id of Object.keys(ADMIN_REDIRECTS)) {
      const t = adminTarget(id);
      expect(groupById(t.group), `/admin/${id}: group ${t.group}`).toBeDefined();
      if (t.hash) expect(resolveAddress(t.group, t.hash), `/admin/${id}: #${t.hash}`).not.toBeNull();
    }
  });
});

describe('boot: theme before first paint', () => {
  it('index.html inlines the exact BOOT_SCRIPT', () => {
    expect(read('../../index.html')).toContain(BOOT_SCRIPT);
  });
});
