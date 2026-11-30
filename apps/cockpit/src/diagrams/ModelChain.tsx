/**
 * ------------------------------------------------------------------
 *  Title    |  The models an answer tried
 *  Ref      |  roadmap DI1 item 6 · no model call
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  When a model could not answer and another did, say so
 *           |  with a picture on request: a quiet line in the receipt
 *           |  that opens the chain as a diagram.
 *  How      |  Nothing shows when no model failed. The diagram code
 *           |  loads when the line is opened, so a receipt does not
 *           |  carry the viewer. Drawn from the receipt's own record
 *           |  (fromChain.ts), no model call.
 * ------------------------------------------------------------------
 */

import { Button } from '@nvx/aperture';
import { useMemo, useState } from 'react';
import { lazyHost } from '../ui/lazyHost';
import { chainToDiagram } from './fromChain';

const Chain = lazyHost(() => import('./DiagramBlock'), 'OwnDiagram');

export function ModelChain({
  messageId,
  attempts,
  answeredBy,
}: {
  messageId: string;
  attempts: readonly { name: string; reason: string }[];
  answeredBy: string;
}) {
  const [open, setOpen] = useState(false);
  // The receipt builds `attempts` afresh on every render; the diagram must not start over each time.
  const key = JSON.stringify([attempts, answeredBy]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: `key` is what `attempts` and `answeredBy` say
  const spec = useMemo(() => chainToDiagram({ attempts, answeredBy }), [key]);
  if (!attempts.length) return null;
  return (
    <>
      <p>
        <Button type="button" variant="link" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
          {open ? 'Hide the models it tried' : 'Show the models it tried'}
        </Button>
      </p>
      {open ? <Chain nudgeKey={`chain:${messageId}`} spec={spec} /> : null}
    </>
  );
}
