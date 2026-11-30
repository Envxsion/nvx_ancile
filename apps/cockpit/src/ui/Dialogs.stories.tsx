/**
 * ------------------------------------------------------------------
 *  Title    |  Stories: the dialogs family
 *  Ref      |  UO1b · contracts/layers.ts (aperture.dialogs)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Every state the dialogs contract declares: open at rest,
 *           |  an answer under the pointer, pressed and focused, a long
 *           |  title, the sizes, the sheet, the destructive confirm
 *           |  that names what is lost, and the frame it closes from.
 *  How      |  Dialogs are portalled, so each is drawn in the window
 *           |  (a stage), open; hover, press and focus come from the
 *           |  real input (play steps).
 * ------------------------------------------------------------------
 */

import { Button, ConfirmDialog, Dialog, type DialogSize } from '@nvx/aperture';
import type { ReactNode } from 'react';
import { defineStories, na } from '../../testbed/gallery/define';
import type { Step, StoryCtx } from '../../testbed/gallery/types';
import { dialogs } from '../contracts/layers';
import { dataStatesNa } from './familyBoard';

const noop = () => undefined;
const stage = { fill: true, at: ['tl'] } as const;

function Box({ c, size = 'md', hard = false }: { c: StoryCtx; size?: DialogSize; hard?: boolean }) {
  return (
    <Dialog
      open
      onOpenChange={noop}
      size={size}
      title={hard ? c.str.title : 'Rename notebook'}
      description={hard ? c.str.paragraph : 'The new name shows in the rail and in every link to it.'}
      footer={
        <>
          <Button data-demo="secondary">Cancel</Button>
          <Button variant="primary" data-demo="primary">
            {hard ? c.str.label : 'Rename notebook'}
          </Button>
        </>
      }
    >
      <p style={{ margin: 0, overflowWrap: 'anywhere' }}>
        {hard ? c.str.sentence : 'Research notes, autumn'}
      </p>
    </Dialog>
  );
}

const state = (render: (c: StoryCtx) => ReactNode, play?: Step[]) => ({
  render,
  stage,
  ...(play ? { play } : {}),
});

/** The closing frame: the face as Radix leaves it while it withdraws, drawn at a moment part way out. */
function Closing({ c }: { c: StoryCtx }) {
  return (
    <>
      <div className="ap-scrim" style={{ animation: 'none', opacity: 0.6 }} />
      <div className="ap-dialog-frame" data-size="md">
        <div
          role="dialog"
          aria-label="Rename notebook"
          className="ap-dialog"
          data-size="md"
          data-state="closed"
          style={{ animation: 'none', opacity: 0.6, transform: 'translateY(2px) scale(0.995)' }}
        >
          <div className="ap-dialog__head">
            <h2 className="ap-dialog__title">Rename notebook</h2>
          </div>
          <div className="ap-dialog__lede">{c.hard ? c.str.sentence : 'Closing: it fades and settles.'}</div>
        </div>
      </div>
    </>
  );
}

export default defineStories({
  id: 'aperture.dialogs',
  title: 'Dialogs',
  minTile: [280, 200],
  maturity: 'draft',
  contract: dialogs,
  meta: { layer: 5, intent: 'write', attention: 'high', loaded: 'rest' },
  states: {
    ...dataStatesNa,
    loading: na('A dialog opens with what it shows already known; the screen inside draws any wait.'),
    empty: na('A dialog always has a title and a way out: it is never empty.'),
    error: na('A dialog cannot fail on its own: the screen inside says what went wrong.'),

    rest: state((c) => <Box c={c} />),
    hover: state((c) => <Box c={c} />, [{ do: 'hover', target: '[data-demo="secondary"]', page: true }]),
    press: state((c) => <Box c={c} />, [{ do: 'hold', target: '[data-demo="primary"]', page: true }]),
    focus: state((c) => <Box c={c} />, [{ do: 'focus', target: '[data-demo="secondary"]', page: true }]),
    hardText: state((c) => <Box c={c} hard />),
    sizes: state((c) => <Box c={c} size="sm" />),
    sheet: state((c) => <Box c={c} size="sheet" />),
    confirm: state((c) => (
      <ConfirmDialog
        copy={{
          title: c.hard ? c.str.title : 'Delete notebook Research notes?',
          body: 'It leaves the rail and every thread in it closes.',
          lost: c.hard ? c.str.sentence : '12 threads, 40 notes and their history are deleted for good.',
          action: 'Delete notebook',
        }}
        onConfirm={noop}
        onClose={noop}
      />
    )),
    closing: state((c) => <Closing c={c} />),
  },
});
