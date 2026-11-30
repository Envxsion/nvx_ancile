/**
 * ------------------------------------------------------------------
 *  Title    |  A link to a place in Settings
 *  Ref      |  ST1 §3, §5.6 (spec ST1)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Every place that used to say "open Admin → Models" or
 *           |  "go to Settings → API keys" now names the group and the
 *           |  row, in one spelling, so a link can be built without
 *           |  the registry (which loads with Settings, not with the
 *           |  first download) and a test can check every one lands
 *           |  on a row.
 *  How      |  settingsAt('models', 'nodes') is the props of a router
 *           |  link or a navigate call: to, params, hash and, when
 *           |  given, the filters the row's panel reads (?tab=logs).
 *           |  The address is the row's address in its group
 *           |  (addressOf in the registry): its id after the group,
 *           |  dots as hyphens. test/settingsAt.test.ts scans the
 *           |  source for every call and resolves each one.
 * ------------------------------------------------------------------
 */

import type { SettingGroupId } from '@nvx/contracts/settings-registry';

export interface SettingsAt {
  to: '/settings/$group';
  params: { group: SettingGroupId };
  hash: string;
  search?: Record<string, string>;
}

/** Props for a router `<Link>` or `navigate()` that opens a group, a section or a row of Settings. */
export function settingsAt(group: SettingGroupId, address = '', search?: Record<string, string>): SettingsAt {
  return {
    to: '/settings/$group',
    params: { group },
    hash: address,
    ...(search && Object.keys(search).length ? { search } : {}),
  };
}

/** The same place as a path, for a place that takes a string (a notice's action, a tour step). */
export function settingsPath(group: SettingGroupId, address = '', search?: Record<string, string>): string {
  const qs = search && Object.keys(search).length ? `?${new URLSearchParams(search).toString()}` : '';
  return `/settings/${group}${qs}${address ? `#${address}` : ''}`;
}
