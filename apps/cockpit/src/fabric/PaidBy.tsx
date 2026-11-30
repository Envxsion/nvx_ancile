/**
 * ------------------------------------------------------------------
 *  Title    |  Who pays: one line from the fabric
 *  Ref      |  roadmap FB1, PS1 · EH1a-handoff (the engine card question)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  The answer to "how is this engine paid for?": one line,
 *           |  the source's billing class and who bills, the same words
 *           |  a receipt uses. Made for EH1's engine card to import, so
 *           |  the card never invents its own wording.
 *  How      |  <PaidByLine modelId="acp/deepseek" /> finds the source
 *           |  that serves the model in the fabric's snapshot and
 *           |  prints paidByWords(). Nothing shows until the fabric
 *           |  answers, or when no source serves the model.
 * ------------------------------------------------------------------
 */

import { type FabricSource, paidByWords } from '@nvx/contracts';
import { useFabric } from './api';
import '../styles/fabric.css';

/** The source that serves a model, from a snapshot's sources. */
export function sourceForModel(sources: readonly FabricSource[], modelId: string): FabricSource | undefined {
  return sources.find((s) => s.models.includes(modelId));
}

export function PaidByLine({ modelId, source }: { modelId?: string; source?: FabricSource }) {
  const sources = useFabric({ enabled: !source }).data?.sources ?? [];
  const s = source ?? (modelId ? sourceForModel(sources, modelId) : undefined);
  if (!s) return null;
  return <p className="fx-paid">{paidByWords(s)}</p>;
}
