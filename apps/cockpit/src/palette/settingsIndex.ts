/**
 * ------------------------------------------------------------------
 *  Title    |  Settings the palette can change in place
 *  Ref      |  ROADMAP KP1 · SK1 · ST1 §3
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Every settings result in the palette, and for the on
 *           |  or off and the pick-one settings, what it takes to
 *           |  change them right there: Enter flips or steps to the
 *           |  next choice, and the action panel (Tab) lists every
 *           |  choice with a live preview while you move over them.
 *  How      |  A view of the settings registry, not a list of its own
 *           |  (SK1: this was a second, hand-written list of 37). A
 *           |  plain on or off or pick-one preference becomes an
 *           |  in-place result; every other row, panels and held
 *           |  values included, opens its address in Settings. The
 *           |  names the old list used (`grain`, `theme`, ...) stay
 *           |  as each result's key, so what the palette learned
 *           |  about you and Keystone's trigger words still point at
 *           |  the same setting.
 *  Note     |  The Settings page stays the source of truth: both
 *           |  write through usePrefs.set, so they never disagree.
 *           |  A row with privacy or safety risk, a Pro row and a
 *           |  value Core holds always open Settings, so nothing
 *           |  that matters is changed from a search result.
 * ------------------------------------------------------------------
 */

import type { Preferences, PrefGroup } from '@nvx/contracts';
import {
  addressOf,
  groupById,
  LEGACY_SETTING_KEYS,
  REGISTRY,
  type SettingEntry,
  type SettingGroupId,
} from '@nvx/contracts/settings-registry';
import { type SettingsAt, settingsAt } from '../lib/settingsAt';

export interface Choice {
  value: string;
  label: string;
}

interface Base {
  /** Stable id, also the palette item's value: the name this setting always had, else its registry id. */
  key: string;
  label: string;
  /** The Settings group it lives in. */
  group: string;
  /** The group's name, for the line under the result. */
  groupLabel: string;
  words: string;
}

export interface Toggle extends Base {
  kind: 'toggle';
  prefGroup: PrefGroup;
  /** The preference key inside its group. */
  pref: string;
  /** The words for each state, shown beside the row. */
  on?: string;
  off?: string;
}

export interface Pick extends Base {
  kind: 'choice';
  prefGroup: PrefGroup;
  pref: string;
  options: Choice[];
}

export interface Opens extends Base {
  kind: 'opens';
  /** A row inside the group to bring into view and focus when it opens. */
  row?: 'embedder';
  /** The row of `group` it opens on (its address in Settings, lib/settingsAt.ts). */
  address: string;
}

export type SettingDef = Toggle | Pick | Opens;

/** Registry row id to the key the palette used for it before it read the registry. */
const OLD_KEY = new Map(Object.entries(LEGACY_SETTING_KEYS).map(([key, id]) => [id, key]));

const isText = (v: unknown): v is string => typeof v === 'string';

/** The palette's view of one registry row. */
export function defOf(e: SettingEntry): SettingDef {
  const base = {
    key: OLD_KEY.get(e.id) ?? e.id,
    label: e.label,
    group: e.group,
    groupLabel: groupById(e.group)?.label ?? e.group,
    words: [e.line, ...e.phrases].join(' '),
  };
  const parts = e.pref ? e.pref.split('.') : [];
  const inPlace = e.risk === 'normal' && e.tier === 'free' && !e.held && !e.host && parts.length === 2;
  const prefGroup = parts[0] as PrefGroup;
  const pref = parts[1] as string;
  if (inPlace && e.control.kind === 'toggle') return { ...base, kind: 'toggle', prefGroup, pref };
  if (inPlace && e.control.kind === 'choice' && e.control.options.every((o) => isText(o.value)))
    return {
      ...base,
      kind: 'choice',
      prefGroup,
      pref,
      options: e.control.options.map((o) => ({ value: o.value as string, label: o.label })),
    };
  return {
    ...base,
    kind: 'opens',
    address: addressOf(e),
    ...(e.id === 'knowledge.embedding' && { row: 'embedder' as const }),
  };
}

/** Every setting there is, as the palette lists it: one result per registry row. */
export const SETTINGS_INDEX: SettingDef[] = REGISTRY.filter((e) => !e.desktopOnly && !e.proBuildOnly).map(
  defOf,
);

/** Where a setting that opens a page goes. */
export function opensAt(def: SettingDef): SettingsAt | null {
  return def.kind === 'opens' ? settingsAt(def.group as SettingGroupId, def.address) : null;
}

const read = (prefs: Preferences, def: Toggle | Pick): unknown =>
  (prefs[def.prefGroup] as unknown as Record<string, unknown>)[def.pref];

/** The current value of a toggle or a choice. */
export const currentOf = (prefs: Preferences, def: Toggle | Pick): unknown => read(prefs, def);

/** The state in words, for the chip beside the row: "On", "Off", "Dark". */
export function stateWords(prefs: Preferences, def: SettingDef): string | null {
  if (def.kind === 'opens') return null;
  const v = read(prefs, def);
  if (def.kind === 'toggle') return v ? (def.on ?? 'On') : (def.off ?? 'Off');
  return def.options.find((o) => o.value === v)?.label ?? String(v);
}

/** What Enter does: flip a toggle, or step to the next choice (after the last, the first). */
export function nextState(
  prefs: Preferences,
  def: Toggle | Pick,
): { group: PrefGroup; patch: Record<string, unknown> } {
  const v = read(prefs, def);
  if (def.kind === 'toggle') return { group: def.prefGroup, patch: { [def.pref]: !v } };
  const i = def.options.findIndex((o) => o.value === v);
  const next = def.options[(i + 1) % def.options.length] as Choice;
  return { group: def.prefGroup, patch: { [def.pref]: next.value } };
}

/** A sentence for a screen reader after a change: "Film grain on." */
export function announceChange(def: Toggle | Pick, prefs: Preferences): string {
  return `${def.label}: ${stateWords(prefs, def)?.toLowerCase()}.`;
}

export const settingByKey = (key: string): SettingDef | undefined =>
  SETTINGS_INDEX.find((s) => s.key === key);
