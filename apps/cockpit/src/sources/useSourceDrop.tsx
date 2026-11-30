/**
 * ------------------------------------------------------------------
 *  Title    |  Drop files and links on a notebook as sources
 *  Ref      |  ROADMAP FP1
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  The notebook page takes a drop anywhere on it: files,
 *           |  folders and links become sources. The zone shows only
 *           |  while you drag and says what will happen. A file the
 *           |  notebook cannot take is named, and the rest still go.
 *  How      |  The shared drop target (ui/filepick) judges the drop;
 *           |  files join the upload queue, links go straight to Core.
 * ------------------------------------------------------------------
 */

import { useMemo } from 'react';
import { addLink } from '../lib/notebooks';
import { notify } from '../state/notify';
import { DropVeil, useDropTarget } from '../ui/filepick/FilePicker';
import { dropWords, type Intake, privateLine, RULES, settle } from '../ui/filepick/intake';
import { useUploads } from './uploads';

/** What a drop on a notebook does, said and done. Exported for tests. */
export function takeSourceDrop(
  notebookId: string,
  i: Intake,
  add: (notebookId: string, files: File[]) => void,
  have: string[] = [],
): void {
  const s = settle(i, RULES.sources, have);
  if (s.files.length) add(notebookId, s.files);
  for (const u of s.links) void addLink(notebookId, u);
  if (s.refused.length)
    notify({
      level: 'warn',
      title: s.refused.length === 1 ? '1 item was left out' : `${s.refused.length} items were left out`,
      body: s.refused
        .slice(0, 3)
        .map((r) => r.words)
        .join(' '),
    });
}

export function useSourceDrop(notebookId: string, privateNotebook: boolean, enabled = true) {
  const add = useUploads((s) => s.add);
  const items = useUploads((s) => s.items);
  const queued = useMemo(
    () => items.filter((u) => u.notebookId === notebookId).map((u) => u.name),
    [items, notebookId],
  );
  const drag = useDropTarget({
    enabled,
    rules: RULES.sources,
    onIntake: (i) => takeSourceDrop(notebookId, i, add, queued),
  });
  return {
    dragging: drag.dragging,
    veil: (
      <DropVeil
        show={drag.dragging}
        words={dropWords(RULES.sources, { files: drag.files, links: drag.link && !drag.files ? 1 : 0 })}
        note={privateNotebook ? privateLine : undefined}
      />
    ),
  };
}
