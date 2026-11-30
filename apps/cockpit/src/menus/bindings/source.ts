/**
 * ------------------------------------------------------------------
 *  Title    |  The source's menu
 *  Ref      |  CX1 §2 (Source)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Hand the menu what a source can do, using the handlers
 *           |  the source card already had: open, open the page or
 *           |  the original, fetch again, replace the file, versions,
 *           |  try again, rename, edit details, copy the title, remove
 *           |  it from the notebook, delete it.
 *  How      |  A pure function of the source and the card's own
 *           |  callbacks (rename, edit and delete are states the card
 *           |  owns). A source that is being read, or could not be
 *           |  read, shows "Open" disabled with the reason.
 * ------------------------------------------------------------------
 */

import { openHistory } from '../../history/open';
import { refetchSource, removeSource, retrySource } from '../../lib/notebooks';
import type { SourceView } from '../../lib/types';
import { pickAndReplace } from '../../lib/versions';
import { useUi } from '../../state/ui';
import { copyText } from '../help';
import type { Bindings, MenuTarget } from '../model';

const WORKING = new Set(['queued', 'extracting', 'enriching', 'embedding']);

export interface SourceMenuCtx {
  notebookId: string;
  rename: () => void;
  editDetails: () => void;
  /** S2: marked "Always include" in this notebook, and the switch. */
  always?: boolean;
  toggleAlways?: () => void;
}

export function sourceBindings(s: SourceView, c: SourceMenuCtx): Bindings {
  const replacing = s.replacing === true && WORKING.has(s.status);
  const busy = WORKING.has(s.status) && !replacing;
  const failed = s.status === 'failed';
  const open = useUi.getState().openViewer;
  return {
    open: {
      run: () => open({ sourceId: s.id }),
      ...(busy
        ? { disabled: 'It is still being read.' }
        : failed
          ? { disabled: 'It could not be read. Try again first.' }
          : {}),
    },
    'open-page': () => window.open(s.uri ?? '', '_blank', 'noopener'),
    'open-original': () => window.open(`/api/v1/sources/${s.id}/file`, '_blank', 'noopener'),
    'fetch-again': () => void refetchSource(c.notebookId, s.id),
    'replace-file': () => pickAndReplace(s),
    versions: () => open({ sourceId: s.id, view: 'versions' }),
    'thread-history': () => openHistory({ kind: 'source', id: s.id }),
    'try-again': () => void retrySource(c.notebookId, s.id),
    rename: c.rename,
    'edit-details': c.editDetails,
    'always-include': () => c.toggleAlways?.(),
    'copy-title': () => void copyText(s.title, 'the title'),
    'remove-from-notebook': () => void removeSource(c.notebookId, s),
    // Undo first: gone at once, a ten-second Undo, then the delete runs (lib/undoDelete.ts).
    'delete-source': () => void import('../../lib/notebookDelete').then((m) => m.deleteSourceWithUndo(s)),
  };
}

export function sourceTarget(s: SourceView, c: SourceMenuCtx): MenuTarget {
  const busy = WORKING.has(s.status) && !(s.replacing === true);
  return {
    kind: 'source',
    id: s.id,
    facts: [
      busy ? 'busy' : 'idle',
      ...(s.status === 'failed' ? (['failed'] as const) : []),
      ...(s.kind === 'url' && s.uri ? (['urlSource'] as const) : []),
      ...(s.kind === 'file' ? (['fileSource'] as const) : []),
      ...((s.versions ?? 0) >= 2 ? (['hasVersions'] as const) : []),
      ...(c.always ? (['alwaysIncluded'] as const) : []),
    ],
    bindings: sourceBindings(s, c),
  };
}
