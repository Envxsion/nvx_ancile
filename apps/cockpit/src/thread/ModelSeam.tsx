/**
 * ------------------------------------------------------------------
 *  Title    |  Model seam and filter bar
 *  Ref      |  MI1 (spec SB4) · DESIGN.md §13.2
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  A quiet line where the answering model changes, with
 *           |  two choices for that model: show only its answers, or
 *           |  have it write the next answer. And, while a filter is
 *           |  on, a line that says so with a way back.
 *  How      |  The seam is the answer's own header: its name and shape
 *           |  at the start (the header is already drawn when the
 *           |  model changes), then a hairline to the edge, so it
 *           |  adds no row and no height to a thread. The two buttons
 *           |  appear on hover and on keyboard focus (always on a
 *           |  touch screen), so a thread with several models reads
 *           |  calmly. "Next answer by" goes
 *           |  through chooseModel, the same choice the model picker
 *           |  makes, so the thread, a flow, Claude Code and the key
 *           |  checks behave as they do there. A model that was
 *           |  answered by a fallback is named as the one that
 *           |  answered.
 *  Note     |  Who pays shows in the name only when the same model is
 *           |  on both a plan and a key ("Sonnet · Max plan").
 * ------------------------------------------------------------------
 */

import { Button } from '@nvx/aperture';
import type { EngineHandover } from '@nvx/contracts';
import { seamWords } from '../handoff/api';
import { useModels } from '../lib/data';
import { modelById, modelName } from '../lib/format';
import { chooseModel } from '../lib/models';
import { displayName, sameModelBothWays } from '../models/billing';
import { ModelMark } from '../ui/ModelMark';
import { useModelFilter } from './modelFilter';

/** "Handed the last 3 turns, 2 sources by title and a summary. Anything it asks is asked again." */
export function handoverWords(h: EngineHandover): string {
  const bits = [
    h.turns ? `the last ${h.turns === 1 ? 'turn' : `${h.turns} turns`}` : null,
    h.sources ? `${h.sources === 1 ? '1 source' : `${h.sources} sources`} by title` : null,
    // CC5: a handoff pack stands in the summary's place.
    h.pack ? 'a handoff written from this thread' : h.summary ? 'a summary' : null,
  ].filter(Boolean) as string[];
  const given =
    bits.length > 1 ? `${bits.slice(0, -1).join(', ')} and ${bits.at(-1)}` : (bits[0] ?? 'the thread so far');
  return `Handed ${given}. Anything it asks is asked again.`;
}

function useLabel(id: string) {
  const all = useModels({ all: true }).data;
  const model = modelById(id);
  const name = model ? displayName(model, all ? sameModelBothWays(all) : new Set()) : modelName(id);
  return { model, name, mark: model?.name ?? name };
}

/**
 * The rest of an answer's header at a seam: a hairline to the edge and the two choices. The model's own name
 * and shape stand at the start of the header already (Message.tsx), so a seam costs no row of its own.
 */
export function SeamActions({
  threadId,
  modelId,
  handover = null,
}: {
  threadId: string;
  modelId: string;
  /** EH1b: an engine took over here: who answered before, and what it was handed (on hover). */
  handover?: EngineHandover | null;
}) {
  const { model, name } = useLabel(modelId);
  const only = useModelFilter((s) => s.only);
  return (
    <>
      <span className="sr-only">The answering model changed to {name}.</span>
      {handover ? (
        <span className="mseam__note" data-text="meta" title={handoverWords(handover)}>
          Took over from {handover.from_name}
          {handover.pack ? ` · ${seamWords(handover.pack.written_at)}` : ''}
        </span>
      ) : null}
      <span className="mseam__rule" aria-hidden="true" />
      <span className="mseam__acts">
        <Button type="button" variant="link-quiet" onClick={() => only(threadId, modelId)}>
          Show only {model?.name ?? name}
        </Button>
        {model ? (
          <Button type="button" variant="link-quiet" onClick={() => void chooseModel(model, threadId)}>
            Next answer by {model.name}
          </Button>
        ) : null}
      </span>
    </>
  );
}

/** Shown at the top of a thread while only one model's answers are on screen. */
export function ModelFilterBar({ threadId, modelId }: { threadId: string; modelId: string }) {
  const { model, name, mark } = useLabel(modelId);
  const only = useModelFilter((s) => s.only);
  return (
    <li className="mseam mseam--filter" role="status">
      <span className="mseam__who">
        <ModelMark name={mark} family={model?.family} hue={model?.hue ?? 'chalk'} decorative />
        <span className="mseam__note" data-text="meta">
          Showing only answers by {name}
        </span>
      </span>
      <Button type="button" variant="link-quiet" onClick={() => only(threadId, null)}>
        Show all answers
      </Button>
    </li>
  );
}
