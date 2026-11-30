/**
 * ------------------------------------------------------------------
 *  Title    |  No glyph means two actions
 *  Ref      |  D13 · CX1 (the action registry) · test/iconTwins.ts
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Fails when two different actions on one surface wear
 *           |  the same glyph. Surfaces read here: each kind of
 *           |  object's menu (the registry's actions, live ones only),
 *           |  its quick row, and the surfaces whose controls are
 *           |  listed in the source by name (the composer, the
 *           |  message actions, the palette's panel).
 *  How      |  Twins are found by test/iconTwins.ts. A test of the
 *           |  test plants a twin and expects it found.
 * ------------------------------------------------------------------
 */

import { actionById, actionsFor, isLive, LIVE_KINDS, MENU_KINDS } from '@nvx/contracts';
import { describe, expect, it } from 'vitest';
import { RAIL_PLACES } from '../src/shell/Rail';
import { MESSAGE_ACTIONS } from '../src/thread/MessageActions';
import { COMPOSER_ICONS, RAIL_ICONS, SURFACE_ICONS, TITLEBAR_ICONS } from '../src/ui/icons/surfaces';
import { type IconControl, twinFaults } from './iconTwins';
import { read } from './tokenCss';

const menuControls = (): IconControl[] =>
  LIVE_KINDS.flatMap((kind) =>
    actionsFor(kind).map((x) => ({ surface: `${kind} menu`, action: x.id, icon: x.icon })),
  );

const quickControls = (): IconControl[] =>
  LIVE_KINDS.flatMap((kind) =>
    MENU_KINDS[kind].quick.flatMap((id) => {
      const x = actionById(id);
      return x && isLive(x) ? [{ surface: `${kind} quick row`, action: x.id, icon: x.icon }] : [];
    }),
  );

describe('no glyph means two actions on one surface', () => {
  it('finds a planted twin, and none where the same action is drawn twice', () => {
    const planted: IconControl[] = [
      { surface: 'composer', action: 'effort', icon: 'sparkle' },
      { surface: 'composer', action: 'draft', icon: 'sparkle' },
      { surface: 'composer', action: 'send', icon: 'send' },
      { surface: 'composer', action: 'send', icon: 'send' },
      { surface: 'other', action: 'draft', icon: 'sparkle' },
    ];
    expect(twinFaults(planted)).toEqual(['composer: sparkle (draft, effort)']);
    expect(twinFaults(planted.filter((c) => c.surface !== 'composer'))).toEqual([]);
  });

  it("every kind's menu gives each action its own glyph", () => {
    expect(twinFaults(menuControls())).toEqual([]);
  });

  it("every kind's quick row gives each action its own glyph", () => {
    expect(twinFaults(quickControls())).toEqual([]);
  });

  it('the composer, the rail and the title bar give each control its own glyph', () => {
    const controls = Object.entries(SURFACE_ICONS).flatMap(([surface, table]) =>
      Object.entries(table).map(([action, icon]) => ({ surface, action, icon })),
    );
    expect(controls.length).toBeGreaterThan(15);
    expect(twinFaults(controls)).toEqual([]);
  });

  it('a message has one glyph for each of its actions', () => {
    const controls = MESSAGE_ACTIONS.map((a) => ({ surface: 'a message', action: a.id, icon: a.icon }));
    expect(twinFaults(controls)).toEqual([]);
  });

  it('the rail draws its places with the glyphs the table names', () => {
    expect(RAIL_PLACES.map((p) => p.icon)).toEqual([RAIL_ICONS.flows, RAIL_ICONS.automations]);
  });

  it('the components read the table, so it cannot drift from what is drawn', () => {
    const src = (f: string) => read(`../src/${f}`);
    const pairs: [string, string, Record<string, string>][] = [
      ['thread/Composer.tsx', 'COMPOSER_ICONS', COMPOSER_ICONS],
      ['thread/EffortChip.tsx', 'COMPOSER_ICONS', COMPOSER_ICONS],
      ['thread/ThinkingChip.tsx', 'COMPOSER_ICONS', COMPOSER_ICONS],
      ['shell/Rail.tsx', 'RAIL_ICONS', RAIL_ICONS],
      ['shell/RailDisplay.tsx', 'RAIL_ICONS', RAIL_ICONS],
      ['shell/Titlebar.tsx', 'TITLEBAR_ICONS', TITLEBAR_ICONS],
    ];
    const used = new Set<string>();
    for (const [file, table] of pairs)
      for (const m of src(file).matchAll(new RegExp(`${table}\\.(\\w+)`, 'g'))) used.add(`${table}.${m[1]}`);
    for (const [table, icons] of [
      ['COMPOSER_ICONS', COMPOSER_ICONS],
      ['RAIL_ICONS', RAIL_ICONS],
      ['TITLEBAR_ICONS', TITLEBAR_ICONS],
    ] as const)
      for (const key of Object.keys(icons))
        expect(used.has(`${table}.${key}`), `${table}.${key} is read`).toBe(true);
  });

  it('the composer no longer draws the sparkle twice, and the sparkle is not one of its glyphs', () => {
    expect(Object.values(COMPOSER_ICONS)).not.toContain('sparkle');
    expect(COMPOSER_ICONS.effort).not.toBe(COMPOSER_ICONS.thinking);
  });
});
