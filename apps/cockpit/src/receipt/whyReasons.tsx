/**
 * ------------------------------------------------------------------
 *  Title    |  The Why pane's reasons for one answer
 *  Ref      |  IL1a · UX1a (registered into workspace/whySlot.ts) · FR1b
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Fill the side space's Why pane with what the receipt
 *           |  already knows: the model that answered (and, when a free
 *           |  offer did, that it was one and how its provider treats
 *           |  what you send), why a fallback took over, and what NVX
 *           |  Ancile has learned about that model (the signal layer's
 *           |  evidence line).
 *  How      |  Registered once at import time; Receipt.tsx imports
 *           |  this file. The evidence and the free offer come from the
 *           |  same GET /messages/:id/explain the receipt reads, so the
 *           |  pane shares its cached reply.
 *  Note     |  The terms badge is what the provider's terms said when
 *           |  the answer was written, not what they say now.
 * ------------------------------------------------------------------
 */

import { type Explain, TERMS_LONG } from '@nvx/contracts';
import { useDemoData } from '../lib/demoData';
import { useExplain } from '../lib/factcheck';
import { modelName } from '../lib/format';
import { useUi } from '../state/ui';
import { Tip } from '../ui/primitives';
import { registerWhy, type WhyContent } from '../workspace/whySlot';

const day = (iso: string) =>
  new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  });

/** "Answered by X." and, when a free offer wrote it, "a free offer" with the provider's data terms. */
export function ModelLine({ name, free }: { name: string; free: Explain['free'] | undefined }) {
  if (!free) return <p>Answered by {name}.</p>;
  const tip = `${TERMS_LONG[free.data_terms]}${free.terms_read ? ` Terms read ${day(free.terms_read)}.` : ''} As they were when this answer was written.`;
  return (
    <p data-free-offer={free.offer_id}>
      Answered by {name}, a free offer.{' '}
      <Tip label={tip}>
        <span className="side-pane__terms" data-text="badge" data-terms={free.data_terms}>
          {free.terms_words}
        </span>
      </Tip>
    </p>
  );
}

export const WhyReasons: WhyContent = ({ message: m }) => {
  const demo = useUi((s) => s.demo);
  const q = useExplain(demo ? null : m.id);
  const sample = useDemoData(demo);
  const x = demo ? sample?.demoExplain(m) : q.data;
  return (
    <div className="side-pane__plain">
      <ModelLine name={modelName(m.modelId)} free={x?.free} />
      {m.fallback ? (
        <p>
          It took over from {modelName(m.fallback.from)}: {m.fallback.reason}
        </p>
      ) : null}
      {x?.evidence ? (
        <p className="mute" data-basis={x.evidence.basis}>
          {x.evidence.line}
        </p>
      ) : null}
    </div>
  );
};

registerWhy(WhyReasons);
