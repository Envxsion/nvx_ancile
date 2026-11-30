/**
 * ------------------------------------------------------------------
 *  Title    |  Menus for runs, files, citations, images, artifacts,
 *           |  bars and empty space
 *  Ref      |  CX1 §2
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  The smaller objects: a row in the Activity panel (a
 *           |  run), a file a tool step names, a citation chip, an
 *           |  image in a thread, an artifact card, the title bar and
 *           |  status bar, and the empty workspace.
 *  How      |  Each is a pure function of what its screen already
 *           |  does when you press its button, so a menu item does
 *           |  nothing the button does not. "Answer the approval" on
 *           |  a run opens the card; it answers nothing.
 * ------------------------------------------------------------------
 */

import type { ActivityItem } from '@nvx/contracts';
import { retryAfterReview, stopRun, waitOnRun } from '../../lib/runs';
import { notify } from '../../state/notify';
import { useUi } from '../../state/ui';
import { approvalIn, copyText } from '../help';
import type { Bindings, MenuTarget } from '../model';

/** From a menu there is no room for the check's lines: if it needs a look, say where to read it. */
async function retryFromMenu(runId: string) {
  const r = await retryAfterReview(runId);
  if (r && !r.resumed)
    notify({
      level: 'info',
      title: 'This run needs a look first',
      body: 'Open the thread and read the lines above the message box, then retry from there.',
    });
}

/** A row of the Activity panel. */
export function runTarget(i: ActivityItem, c: { go: () => void }): MenuTarget {
  const runId = i.kind === 'run' ? i.id.replace(/^run:/, '') : null;
  const waiting = i.state === 'waiting';
  const interrupted = i.state === 'interrupted';
  const stalled = i.stalled === true;
  const live = i.state === 'running' || waiting || interrupted;
  const bindings: Bindings = {
    ...(i.thread_id && { open: c.go }),
    ...(i.thread_id &&
      waiting && {
        'answer-approval': () => {
          const a = approvalIn(i.thread_id as string);
          if (a) useUi.getState().setApproval(true, a.id);
          else c.go();
        },
      }),
    ...(runId && { 'copy-run-id': () => void copyText(runId, 'the run id') }),
    ...(runId && { 'stop-run': () => void stopRun(runId) }),
    ...(runId && { 'retry-after-review': () => void retryFromMenu(runId) }),
    ...(runId && { 'wait-on-run': () => void waitOnRun(runId) }),
  };
  return {
    kind: 'run',
    id: i.id,
    facts: [
      ...(waiting ? (['waiting'] as const) : []),
      ...(interrupted ? (['interrupted'] as const) : []),
      ...(stalled ? (['stalled'] as const) : []),
      ...(live ? (['live'] as const) : []),
      ...(runId ? (['hasRunId'] as const) : []),
    ],
    bindings,
  };
}

/** A file a tool step names. */
export function fileTarget(c: { path: string; open: () => void }): MenuTarget {
  return {
    kind: 'file',
    id: c.path,
    facts: [],
    bindings: { open: c.open, 'copy-path': () => void copyText(c.path, 'the path') },
  };
}

/** A citation chip. */
export function citationTarget(c: {
  n: number;
  live: boolean;
  changed: boolean;
  kept: boolean;
  open: () => void;
  openCurrent: () => void;
  seeChanges: () => void;
}): MenuTarget | null {
  // A citation that points at nothing has nothing to offer.
  if (!c.live) return null;
  return {
    kind: 'citation',
    id: `cite-${c.n}`,
    facts: [...(c.changed ? (['changed'] as const) : []), ...(c.kept ? (['versionKept'] as const) : [])],
    bindings: {
      open: c.open,
      'open-current-version': c.openCurrent,
      'see-changes': c.seeChanges,
    },
  };
}

/** An image in a thread, opened, copied or saved the way its lightbox does. */
export function imageTarget(c: {
  src: string;
  open: () => void;
  copy: () => void;
  save: () => void;
}): MenuTarget {
  return {
    kind: 'image',
    id: c.src.slice(0, 60),
    facts: [],
    bindings: { open: c.open, 'copy-image': c.copy, 'save-as': c.save },
  };
}

/** An artifact card, opened in the panel, copied or saved the way the panel does. */
export function artifactTarget(c: {
  key: string;
  open: () => void;
  copy: () => void;
  save: () => void;
}): MenuTarget {
  return {
    kind: 'artifact',
    id: c.key,
    facts: [],
    bindings: { open: c.open, copy: c.copy, 'save-as': c.save },
  };
}

/** The quick settings panel hangs from the title bar; its code loads when it first opens (chips/). */
const openQuickSettings = () => useUi.getState().setQuick(true);

/** The title bar and the status bar. */
export function barTarget(c: { openSettings: () => void }): MenuTarget {
  return {
    kind: 'bar',
    id: 'bar',
    facts: [],
    bindings: { 'open-settings': c.openSettings, 'quick-settings': openQuickSettings },
  };
}

/** The empty part of the workspace. */
export function spaceTarget(c: { newThread: () => void; openSettings: () => void }): MenuTarget {
  return {
    kind: 'space',
    id: 'space',
    facts: [],
    bindings: {
      'new-thread': c.newThread,
      'open-settings': c.openSettings,
      'quick-settings': openQuickSettings,
    },
  };
}
