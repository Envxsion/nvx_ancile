/**
 * ------------------------------------------------------------------
 *  Title    |  The model chip's right-click menu
 *  Ref      |  CX1 §3 (spec CX1) · CX1b
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Right-click the chip that says who answers: why this
 *           |  model, back to "chosen for you", and the row in
 *           |  Settings. The chip itself opens the palette's model
 *           |  list and is unchanged.
 *  How      |  WhoAnswers wraps its chip in this, loaded as its own
 *           |  chunk (lazyHost), so the composer's first download
 *           |  does not carry the chip menus. Until it arrives the
 *           |  chip is drawn as it is.
 * ------------------------------------------------------------------
 */

import type { ReactNode } from 'react';
import { useUi } from '../state/ui';
import { ContextMenu } from '../ui/ContextMenu';
import { useChipMenus } from './useChipMenus';

export function ModelChipMenu({ children, name }: { children: ReactNode; name: string }) {
  const chosen = useUi((s) => s.live.modelId);
  const menus = useChipMenus('model', {
    value: chosen || null,
    valueWords: name,
    defaultWords: 'Chosen for you',
    reset: () => useUi.getState().setModel(''),
    // The model you chose is the default for new threads already (Settings › Models), so there is nothing to make.
    noMakeDefault: true,
    notebookReason: 'Pro',
  });
  return <ContextMenu items={menus.context}>{children}</ContextMenu>;
}
