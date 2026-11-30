/**
 * ------------------------------------------------------------------
 *  Title    |  The lab's format-on-edit switch
 *  Ref      |  ROADMAP LB3 · ST1 §5.2 (held settings)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  One place that reads and writes the switch, so the route
 *           |  (PUT /lab/settings) and the held-settings adapter that
 *           |  puts an old value back do exactly the same thing.
 *  How      |  core.settings key lab.format: true when on, absent when
 *           |  off. Off is a cleared key, not a stored false.
 * ------------------------------------------------------------------
 */

import { SETTING, type SettingsStore } from '../settings';

export async function readLabFormat(settings: Pick<SettingsStore, 'get'> | undefined): Promise<boolean> {
  return (await settings?.get<boolean>(SETTING.labFormat)) === true;
}

export async function writeLabFormat(
  settings: Pick<SettingsStore, 'set'> | undefined,
  on: boolean,
): Promise<void> {
  await settings?.set(SETTING.labFormat, on ? true : null);
}
