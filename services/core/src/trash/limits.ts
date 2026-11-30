/**
 * ------------------------------------------------------------------
 *  Title    |  The saved storage limits
 *  Ref      |  packages/contracts/src/storage.ts · trash/storage.ts
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Read the limits the person chose (Settings → Storage),
 *           |  falling back to 2 GB each. Recently deleted reads them
 *           |  to say "kept for 30 days or until it passes N GB".
 *  How      |  A value that is not a number or null is ignored, so a
 *           |  hand-edited setting can never turn a limit into zero.
 * ------------------------------------------------------------------
 */

import { DEFAULT_STORAGE_LIMITS, type StorageLimits } from '@nvx/contracts';
import { SETTING, type SettingsStore } from '../settings';

export async function readLimits(settings: Pick<SettingsStore, 'get'>): Promise<StorageLimits> {
  const saved = await settings.get<Partial<Record<keyof StorageLimits, unknown>>>(SETTING.storageLimits);
  const pick = (k: keyof StorageLimits): number | null => {
    const v = saved?.[k];
    if (v === null) return null;
    return typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : DEFAULT_STORAGE_LIMITS[k];
  };
  return {
    recently_deleted_gb: pick('recently_deleted_gb'),
    earlier_versions_gb: pick('earlier_versions_gb'),
  };
}
