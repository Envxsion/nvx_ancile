/**
 * ------------------------------------------------------------------
 *  Title    |  The bar's attention line
 *  Ref      |  UR2 · runtime/attention.ts
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Live work that merges into one line in the bar:
 *           |  "3 agents working", however many things claimed it.
 *  How      |  Reads the arbiter's merged lines for the screen in
 *           |  front. Nothing shows while nothing is working. It is
 *           |  text, not a button: Activity beside it opens the list.
 * ------------------------------------------------------------------
 */

import { segmentClass } from '@nvx/aperture';
import { useBar, useCurrentView } from '../runtime/attention';

export function AttentionSegment() {
  const view = useCurrentView();
  const { merged } = useBar(view);
  if (!merged.length) return null;
  return (
    <span className={segmentClass({ tone: 'attention' })} role="status" aria-live="polite">
      {merged.map((l) => (
        <span key={l.mergeKey}>{l.text}</span>
      ))}
    </span>
  );
}
