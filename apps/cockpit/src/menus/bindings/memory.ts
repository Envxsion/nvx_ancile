/**
 * ------------------------------------------------------------------
 *  Title    |  The memory item's menu
 *  Ref      |  CX1 §2 (Memory item)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Hand the menu what a remembered line can do, using the
 *           |  entry row's own handlers: edit it, copy it, move it to
 *           |  another file, forget it.
 *  How      |  A pure function of the row's callbacks. Memory is
 *           |  written only through the memory module (the row's
 *           |  handlers call it); this file writes nothing itself.
 *  Note     |  "Forget" is the row's Remove: the same call, the same
 *           |  clash handling, the same Undo.
 * ------------------------------------------------------------------
 */

import { copyText } from '../help';
import type { Bindings, MenuTarget } from '../model';

export interface MemoryMenuCtx {
  id: string;
  text: string;
  editable: boolean;
  edit: () => void;
  pickFile: () => void;
  forget: () => void;
}

export function memoryBindings(c: MemoryMenuCtx): Bindings {
  return {
    // A line that has been replaced by a newer one can be read, copied and forgotten, not changed.
    ...(c.editable && {
      edit: c.edit,
      // After the menu has closed and given focus back, so the list takes it.
      'move-to': () => setTimeout(c.pickFile, 0),
    }),
    copy: () => void copyText(c.text, 'the entry'),
    forget: c.forget,
  };
}

export function memoryTarget(c: MemoryMenuCtx): MenuTarget {
  return {
    kind: 'memory',
    id: c.id,
    facts: c.editable ? ['editable'] : [],
    bindings: memoryBindings(c),
  };
}
