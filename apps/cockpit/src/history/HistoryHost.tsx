/**
 * ------------------------------------------------------------------
 *  Title    |  History side sheet
 *  Ref      |  HI1 section 2 · history/HistoryView.tsx
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Show one object's history beside what the person is
 *           |  doing, from a menu or a history link.
 *  How      |  A dialog on the right edge, loaded on first use. It
 *           |  holds the one HistoryView and nothing else.
 * ------------------------------------------------------------------
 */

import { Button, Dialog } from '@nvx/aperture';
import { HISTORY_KIND_INFO } from '@nvx/contracts';
import { useLayer } from '../keys/dispatch';
import { Icon } from '../ui/Icon';
import { HistoryView } from './HistoryView';
import { useHistorySheet } from './open';

export function HistoryHost() {
  const target = useHistorySheet((s) => s.target);
  const close = useHistorySheet((s) => s.close);
  useLayer(!!target);
  if (!target) return null;
  return (
    <Dialog.Root open onOpenChange={(v) => !v && close()}>
      <Dialog.Portal>
        <Dialog.Overlay />
        <Dialog.Content className="history__sheet" aria-describedby="history-desc">
          <Dialog.Title>History: {HISTORY_KIND_INFO[target.kind].label.toLowerCase()}</Dialog.Title>
          <div id="history-desc" className="ap-dialog__lede">
            Restoring makes a new version, so nothing is lost.
          </div>
          <HistoryView kind={target.kind} objectId={target.id} selected={target.version ?? null} />
          <div className="ap-dialog__actions">
            <Button type="button" onClick={close}>
              <Icon name="close" size={13} />
              Close
            </Button>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
