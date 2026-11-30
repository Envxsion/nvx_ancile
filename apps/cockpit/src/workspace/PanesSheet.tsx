/**
 * ------------------------------------------------------------------
 *  Title    |  The Panes sheet (small screens)
 *  Ref      |  WS1 (small screens fall back to sheets) · UR1 (tablet: one main tile and a slide-over)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Under 1100 px, and on a tablet, the workspace keeps one
 *           |  pane. The panes that are not on screen open here: one
 *           |  at a time, over the screen, from the side, with a tab
 *           |  for each.
 *  How      |  A chunk of its own; a Radix dialog (focus stays in it,
 *           |  Esc and the scrim close it). The body is a tile-sized
 *           |  container, so the pane's content sizes to the sheet.
 *           |  It arrives from the side on the raised layer's timing
 *           |  and withdraws the way it came (Reduced motion: a fade).
 * ------------------------------------------------------------------
 */

import { buttonClass, Dialog, Tabs, useIntentTransition } from '@nvx/aperture';
import { m as motion } from 'motion/react';
import { type ReactNode, useState } from 'react';
import { Icon } from '../ui/Icon';
import { sheetCandidates, sheetSurfaces } from './BarCards';
import { useLayoutDialog } from './dialogs';
import { useWorkspace } from './store';
import { iconOf } from './surfaces';

export function PanesSheet({
  render,
  label,
}: {
  render: (s: string) => ReactNode;
  label: (s: string) => string;
}) {
  const layout = useWorkspace((s) => s.layout);
  const list = sheetSurfaces(sheetCandidates(layout));
  const [current, setCurrent] = useState(list[0]);
  const shown = current && list.includes(current) ? current : list[0];
  const arrive = useIntentTransition('arrive', { layer: 4 });
  const close = () => useLayoutDialog.setState({ sheet: false });
  return (
    <Dialog.Root open onOpenChange={(o) => (o ? undefined : close())}>
      <Dialog.Portal>
        <Dialog.Overlay bare className="sheet-scrim" />
        <Dialog.Content bare className="ws-sheet m-glass-thick" aria-describedby={undefined} asChild>
          <motion.div initial={{ x: 24, opacity: 0 }} animate={{ x: 0, opacity: 1 }} transition={arrive}>
            <div className="ws-sheet__head">
              <Dialog.Title bare className="ws-sheet__title">
                Panes
              </Dialog.Title>
              <Dialog.Close
                className={buttonClass({ variant: 'bar', size: 'sm', icon: true })}
                aria-label="Close"
              >
                <Icon name="close" size={14} />
              </Dialog.Close>
            </div>
            <Tabs
              className="ws-sheet__tabs"
              label="Panes"
              value={shown ?? ''}
              onChange={setCurrent}
              tabs={list.map((s) => ({
                id: s,
                label: label(s),
                title: label(s),
                icon: <Icon name={iconOf(s)} size={14} />,
              }))}
            />
            <div className="ws-sheet__body">{shown ? render(shown) : null}</div>
          </motion.div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
