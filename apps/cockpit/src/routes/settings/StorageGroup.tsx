/**
 * ------------------------------------------------------------------
 *  Title    |  Settings: Storage and history
 *  Ref      |  NB2 · HI1 section 4 · docs/storage.md · contracts storage.ts, history.ts
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Show what uses space on this computer, and keep all of
 *           |  history (Recently deleted, earlier source versions,
 *           |  memory and settings changes, flows, thread branches)
 *           |  inside one limit.
 *  How      |  GET /storage reads the parts that are not history
 *           |  (threads, sources, logs, backups). Everything history
 *           |  holds is one bar and one limit (HistoryStorage.tsx),
 *           |  with the tidy-up plan shown before anything is removed.
 *  Note     |  Live and archived threads are only counted here, never
 *           |  removed by a limit. With the knowledge service down,
 *           |  the source sizes read "Not available", never zero.
 * ------------------------------------------------------------------
 */

import { useContext } from 'react';
import { bytesLabel } from '../../lib/format';
import { SECTION_WORDS, useStorage } from '../../lib/storage';
import { LoadFailed } from '../../ui/LoadFailed';
import { Skeleton } from '../../ui/primitives';
import { UndoStorageRow } from '../../undo/UndoStorage';
import { BackupsBlock } from './BackupsBlock';
import { HistoryStorage } from './HistoryStorage';
import { PortabilityBlock } from './PortabilityBlock';
import { Block, matches, SearchContext } from './rows';

const KEYWORDS =
  'storage history disk space limit gb recently deleted earlier versions tidy up sources logs backups backup restore tested threads size export import portability take out markdown json mbox open formats lock-in';

export function StorageGroup() {
  const q = useContext(SearchContext);
  const st = useStorage();
  const data = st.data;

  if (!matches(q, 'Storage and history', KEYWORDS)) return null;

  return (
    <>
      <Block title="What uses space" lede="Sizes as stored on this computer.">
        {st.isError && !data ? (
          <div className="setting" data-stack>
            <LoadFailed error={st.error} what="Storage" onRetry={() => st.refetch()} compact />
          </div>
        ) : !data ? (
          <div className="setting" data-stack>
            <Skeleton lines={4} label="Loading storage" />
          </div>
        ) : (
          <>
            {/* History's own parts are in the History block below: one place says what history uses. */}
            {data.sections
              .filter((s) => s.id !== 'earlier_versions' && s.id !== 'recently_deleted')
              .map((s) => (
                <div className="setting" key={s.id}>
                  <div className="setting__words">
                    <div className="setting__label">
                      <span>{SECTION_WORDS[s.id].label}</span>
                    </div>
                    <p className="setting__desc">{SECTION_WORDS[s.id].note}</p>
                  </div>
                  <div className="setting__control">
                    <span className="mute" data-mono>
                      {s.bytes === null ? 'Not available' : bytesLabel(s.bytes)}
                    </span>
                  </div>
                </div>
              ))}
            {/* LB5: Undo's checkpoints, one more line of the same list (they are not history's own kinds). */}
            <UndoStorageRow />
          </>
        )}
      </Block>

      <Block
        title="Backups"
        lede="A backup is only as good as its restore. NVX Ancile restores the latest one into a scratch copy each week to prove it works."
      >
        <BackupsBlock />
      </Block>

      <Block
        title="Export and import"
        lede="Your data is yours: take it out in plain files, or bring an export back. Nothing is held behind a plan."
      >
        <PortabilityBlock />
      </Block>

      <Block
        title="History"
        lede="Earlier versions of what you keep, and what you delete, in one place and inside one limit. Restoring never destroys anything."
      >
        <HistoryStorage />
      </Block>
    </>
  );
}
