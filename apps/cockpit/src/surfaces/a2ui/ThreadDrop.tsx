/**
 * ------------------------------------------------------------------
 *  Title    |  Drop an A2UI file on the thread
 *  Ref      |  roadmap XP7 · apps/cockpit/src/ui/filepick (the message box's own drop)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  A `.json` or `.jsonl` file dropped on the thread opens
 *           |  as the A2UI it holds, in that thread.
 *  How      |  Two listeners on the document, bubbling: a drag over
 *           |  the thread (`.thread`) with files in it is allowed, and
 *           |  a drop on it is taken when the message box did not take
 *           |  it first (its own drop attaches the file, as always, and
 *           |  marks the event handled). Nothing is drawn while
 *           |  dragging: the browser's own copy cursor is the cue.
 *           |  Renders nothing.
 * ------------------------------------------------------------------
 */

import { useEffect } from 'react';
import { openA2uiFromDrop } from './openFile';

const inThread = (e: Event) => (e.target as Element | null)?.closest?.('.thread') != null;
const hasFiles = (e: DragEvent) => Array.from(e.dataTransfer?.types ?? []).includes('Files');

export function ThreadDrop({ threadId }: { threadId: string }) {
  useEffect(() => {
    const over = (e: Event) => {
      const d = e as DragEvent;
      if (d.defaultPrevented || !inThread(d) || !hasFiles(d)) return;
      // The message box and the window's own drop zones prevent default themselves; this only keeps the browser from opening the file.
      d.preventDefault();
    };
    const drop = (e: Event) => {
      const d = e as DragEvent;
      if (d.defaultPrevented || !inThread(d) || !d.dataTransfer?.files?.length) return;
      if (openA2uiFromDrop(threadId, Array.from(d.dataTransfer.files))) d.preventDefault();
    };
    document.addEventListener('dragover', over);
    document.addEventListener('drop', drop);
    return () => {
      document.removeEventListener('dragover', over);
      document.removeEventListener('drop', drop);
    };
  }, [threadId]);
  return null;
}
