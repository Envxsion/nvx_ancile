/**
 * ------------------------------------------------------------------
 *  Title    |  Under an answer a crash cut off
 *  Ref      |  0.2.0 row DR1
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Say it once, quietly: "Interrupted at 4:12 pm", with
 *           |  what arrived kept above, and the way on.
 *  How      |  Continue from here sends a new turn in the thread with
 *           |  the interrupted answer as its parent, so the partial
 *           |  answer is the context. It never sends the earlier
 *           |  question again, and nothing is sent without the press.
 *  Note     |  Like the note for an answer cut off at the length
 *           |  limit (Message.tsx). Local only.
 * ------------------------------------------------------------------
 */

import { Button } from '@nvx/aperture';
import { useState } from 'react';
import { whenLabel } from '../lib/recovery';
import { sendMessage } from '../lib/turns';
import '../styles/recovered.css';

/** The words sent for Continue from here: a new turn, never the old question again. */
export const CONTINUE_TEXT = 'Continue from where you were interrupted.';

export function InterruptedNote({
  at,
  threadId,
  messageId,
  modelId,
  now,
  onContinue,
}: {
  at: string;
  threadId: string;
  messageId: string;
  modelId?: string | null;
  now?: Date;
  /** A story or a test draws it without sending. */
  onContinue?: () => Promise<unknown> | undefined;
}) {
  const [busy, setBusy] = useState(false);
  return (
    <p className="msg__interrupted mute">
      Interrupted at {whenLabel(at, now)}.{' '}
      <Button
        type="button"
        variant="link"
        disabled={busy}
        onClick={() => {
          setBusy(true);
          const go =
            onContinue ??
            (() =>
              sendMessage({
                threadId,
                parentId: messageId,
                text: CONTINUE_TEXT,
                ...(modelId && { model: modelId }),
              }));
          void Promise.resolve(go()).finally(() => setBusy(false));
        }}
      >
        Continue from here
      </Button>
    </p>
  );
}
