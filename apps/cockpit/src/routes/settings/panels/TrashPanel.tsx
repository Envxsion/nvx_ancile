/**
 * ------------------------------------------------------------------
 *  Title    |  Recently deleted, with its tidy-up
 *  Ref      |  ST1 §3 (spec ST1) · ROADMAP TC4 · NB2
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  The one page for what was deleted: the list (restore
 *           |  or delete for good), next to the limits it is kept
 *           |  within and the tidy-up that gives back the space. It
 *           |  was a list in the sidebar, a button in Settings, a
 *           |  limit in Storage and a job in Automations.
 *  How      |  The list is the sidebar's own RecentlyDeleted; the
 *           |  sidebar entry and the palette open this page.
 * ------------------------------------------------------------------
 */

import { TidySchedule } from '../../../ops/TidySchedule';
import { TidyStorage } from '../../../ops/TidyStorage';
import { lazyChunk } from '../../../ui/lazyHost';

const RecentlyDeleted = lazyChunk(() => import('../../../shell/RecentlyDeleted'), 'RecentlyDeleted');

export function TrashPanel() {
  return (
    <div className="st-trash">
      <RecentlyDeleted />
      <TidyStorage />
      <TidySchedule />
    </div>
  );
}
