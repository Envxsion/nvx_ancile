/**
 * ------------------------------------------------------------------
 *  Title    |  Confirm
 *  Ref      |  UO1b · packages/aperture/src/dialog.tsx (ConfirmDialog)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  One confirm for every destructive action: it names
 *           |  what will happen and what is lost, and the button says
 *           |  it again.
 *  How      |  The dialogs family's ConfirmDialog, driven by a
 *           |  `pending` value: null is closed. The caller passes the
 *           |  copy and the action; confirming runs it and closes.
 *           |  This wrapper adds the Cockpit's part: the key layer, and
 *           |  the protected layer for a permission decision.
 *  Note     |  Pair it with an undo toast (notify({ undo })) where
 *           |  the data allows the action to be taken back.
 * ------------------------------------------------------------------
 */

import { ConfirmDialog as ApertureConfirm, type ConfirmCopy } from '@nvx/aperture';
import { protectedLayer, useProtect } from '../app/protected';
import { useLayer } from '../keys/dispatch';

export type { ConfirmCopy };

export function ConfirmDialog({
  copy,
  onConfirm,
  onClose,
  protect = false,
}: {
  copy: ConfirmCopy | null;
  onConfirm: () => void;
  onClose: () => void;
  /** A permission decision: shown in the protected layer, custom CSS off meanwhile. */
  protect?: boolean;
}) {
  const open = Boolean(copy);
  useLayer(open);
  useProtect(open && protect);
  return (
    <ApertureConfirm
      copy={copy}
      onConfirm={onConfirm}
      onClose={onClose}
      container={protect ? protectedLayer() : undefined}
    />
  );
}
