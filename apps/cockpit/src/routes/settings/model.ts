/**
 * ------------------------------------------------------------------
 *  Title    |  Settings page model
 *  Ref      |  ST1 §2, §4 (spec ST1)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Turn the registry into what a group page shows:
 *           |  essentials first, then titled sections that start
 *           |  folded, with advanced rows behind "Show advanced".
 *           |  Also how a value is read from the store and said in
 *           |  words.
 *  How      |  Pure functions over the registry and plain values, so
 *           |  the page, search results, the changes sheet and the
 *           |  tests all agree. Nothing here reads the DOM. A row that
 *           |  sits inside another row's panel (`host`) is not an item
 *           |  of its own: it rides on its host's item as `covers`,
 *           |  so the page draws one panel, and search and an address
 *           |  still find each row. An essential row whose panel is
 *           |  large (`glance`) shows a short summary in the
 *           |  essentials and is an item of its section too, as the
 *           |  panel itself (`body`).
 * ------------------------------------------------------------------
 */

import { lookLabel } from '@nvx/contracts/looks';
import {
  addressOf,
  entriesIn,
  entryById,
  REGISTRY,
  type SettingEntry,
  type SettingGroupId,
  sectionAddress,
} from '@nvx/contracts/settings-registry';
import { scheduleWords } from '../../light/plan';
import type { IconName } from '../../ui/Icon';

export const GROUP_ICON: Record<SettingGroupId, IconName> = {
  look: 'paint',
  reading: 'book',
  models: 'model',
  knowledge: 'memory',
  privacy: 'shield',
  extensions: 'command',
  accessibility: 'eye',
  notifications: 'bell',
  computer: 'monitor',
  health: 'pulse',
};

/** One thing a group page draws: a row, or the panel a row stands for. */
export interface PageItem {
  entry: SettingEntry;
  /** Rows that live inside this row's panel. */
  covers: SettingEntry[];
  /** The panel itself, in the section of an essential row that shows only a summary above. */
  body?: boolean;
}

export interface SectionModel {
  name: string;
  address: string;
  /** What is shown now (advanced ones only when asked for). */
  items: PageItem[];
  /** The rows of those items, hosted rows included, for the section's one-line summary. */
  rows: SettingEntry[];
  /** How many advanced rows are still hidden in it. */
  hidden: number;
}

export interface PageModel {
  essentials: PageItem[];
  sections: SectionModel[];
  /** Advanced rows hidden in the whole group. */
  hiddenAdvanced: number;
  /** Rows left out because the person chose Essentials (SK1). */
  hiddenMore: number;
}

/** An essential row that shows a short summary above and its panel in its section. */
export const isGlance = (e: SettingEntry): boolean =>
  e.level === 'essential' && e.control.kind === 'panel' && e.control.glance === true;

/** Rows the desktop app alone has, and rows only a Pro build lists (a Free build never shows them). */
export const forThisApp = (e: SettingEntry, desktop: boolean, proBuild = false): boolean =>
  (desktop || !e.desktopOnly) && (proBuild || !e.proBuildOnly);

/** A section holds Pro options (SE3): a row in it, or in a panel in it, is Pro. */
export const hasPro = (rows: readonly SettingEntry[]): boolean => rows.some((r) => r.tier === 'pro');

/** What a built group shows: its essentials, then each section with the rows that belong to it. */
export function pageModel(
  group: SettingGroupId,
  showAdvanced: boolean,
  desktop = true,
  proBuild = false,
  /** SK1 (ST2): Essentials: only essential rows are drawn; the rest is counted in `hiddenMore`. */
  essentialsOnly = false,
): PageModel {
  const rows = entriesIn(group).filter((e) => forThisApp(e, desktop, proBuild));
  const hosted = new Map<string, SettingEntry[]>();
  for (const r of rows) if (r.host) hosted.set(r.host, [...(hosted.get(r.host) ?? []), r]);
  const item = (entry: SettingEntry, body = false): PageItem => ({
    entry,
    covers: hosted.get(entry.id) ?? [],
    ...(body && { body }),
  });
  const essentials: PageItem[] = [];
  const sections: SectionModel[] = [];
  let hiddenAdvanced = 0;
  let hiddenMore = 0;
  const sectionFor = (name: string) => {
    let s = sections.find((x) => x.name === name);
    if (!s) {
      s = { name, address: sectionAddress(name), items: [], rows: [], hidden: 0 };
      sections.push(s);
    }
    return s;
  };
  for (const r of rows) {
    if (r.host) continue;
    if (r.level === 'essential') {
      essentials.push(item(r));
      if (isGlance(r)) {
        const s = sectionFor(r.section);
        s.items.push(item(r, true));
        s.rows.push(r, ...(hosted.get(r.id) ?? []));
      }
      continue;
    }
    if (essentialsOnly) {
      hiddenMore++;
      continue;
    }
    const s = sectionFor(r.section);
    if (r.level === 'advanced' && !showAdvanced) {
      s.hidden++;
      hiddenAdvanced++;
    } else {
      s.items.push(item(r));
      s.rows.push(r, ...(hosted.get(r.id) ?? []));
    }
  }
  return { essentials, sections: sections.filter((s) => s.items.length > 0), hiddenAdvanced, hiddenMore };
}

/** The row whose element a link to `entry` should land on: its host's, for a row inside a panel. */
export const homeOf = (entry: SettingEntry): SettingEntry =>
  (entry.host ? entryById(entry.host) : undefined) ?? entry;

/** The section a row is in, for opening it when a link or a search lands on the row. */
export const sectionOf = (e: SettingEntry): string => homeOf(e).section;

/** A closed section's one line: the rows in it, or how many have changed. */
export function sectionSummary(rows: SettingEntry[], changed: number): string {
  const names = rows.map((r) => r.label.toLowerCase()).join(', ');
  const text = names.charAt(0).toUpperCase() + names.slice(1);
  return changed > 0 ? `${changed} changed. ${text}` : text;
}

/* ---- values in words -------------------------------------------------------------- */

const pct = (v: number) => `${Math.round(v * 100)}%`;

/** A range value as the row shows it: 110%, 15.5 px, Narrower. */
export function formatRange(unit: string, v: number): string {
  switch (unit) {
    case 'percent':
      return pct(v);
    case 'px':
      return `${v} px`;
    case 'ms':
      return `${v} ms`;
    case 'headingWidth':
      return v === 100 ? 'Normal' : v < 100 ? 'Narrower' : 'Wider';
    default:
      return String(v);
  }
}

/** A value in plain words, for the changes list and the why chain. */
export function formatValue(entry: SettingEntry | undefined, v: unknown): string {
  if (!entry) return String(v ?? '');
  const c = entry.control;
  if (entry.content) return 'changed';
  if (c.kind === 'choice') return c.options.find((o) => o.value === v)?.label ?? String(v);
  if (c.kind === 'toggle') return v ? 'On' : 'Off';
  if (c.kind === 'range' && typeof v === 'number') return formatRange(c.unit, v);
  if (entry.id === 'accessibility.shortcuts' && v && typeof v === 'object')
    return `${Object.keys(v).length} changed`;
  if (entry.id === 'look.schedule' && v && typeof v === 'object')
    return scheduleWords(v as Parameters<typeof scheduleWords>[0]);
  if (entry.id === 'look.themes' && v && typeof v === 'object')
    return `${lookLabel((v as { day: string }).day)} and ${lookLabel((v as { night: string }).night)}`;
  if (entry.id === 'models.defaultModel') return v ? String(v) : 'Chosen for you';
  if (Array.isArray(v)) return `${v.length} ${v.length === 1 ? 'item' : 'items'}`;
  return v === undefined || v === null ? 'none' : String(v);
}

/** Rows that can be changed right here (a control, not a pointer or a panel). */
export const isLive = (e: SettingEntry) =>
  e.control.kind !== 'jump' &&
  e.control.kind !== 'where' &&
  e.control.kind !== 'panel' &&
  (e.control.kind !== 'custom' || e.control.id !== 'proLocked');

export { addressOf, REGISTRY };
