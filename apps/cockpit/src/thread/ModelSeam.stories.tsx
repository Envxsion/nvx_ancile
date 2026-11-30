/**
 * ------------------------------------------------------------------
 *  Title    |  Stories: the model seam and the model marks
 *  Ref      |  MI1 · LI1 (docs/testing.md, States gallery)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  The seam line where the answering model changes, the
 *           |  filter line, a row of marks (every family, in its shape
 *           |  and colour) and the long-name case, so the bounds check
 *           |  walks each at every width and in both worlds.
 *  How      |  Drawn in the thread's measure, as the list draws them.
 *           |  The hard data gives the models very long names.
 * ------------------------------------------------------------------
 */

import type { CSSProperties } from 'react';
import { quietCore } from '../../testbed/gallery/core';
import { defineStories, na } from '../../testbed/gallery/define';
import type { StoryCtx } from '../../testbed/gallery/types';
import { keys } from '../lib/data';
import type { ModelView } from '../lib/types';
import { FAMILY_HUES } from '../models/identity';
import { familyShape } from '../models/mark';
import { ModelMark } from '../ui/ModelMark';
import { ModelFilterBar, SeamActions } from './ModelSeam';
import { useModelFilter } from './modelFilter';

const THREAD = 'thr_gallery';

const model = (id: string, name: string, p: Partial<ModelView> = {}): ModelView => ({
  id,
  name,
  provider: 'Anthropic',
  hue: 'azure',
  family: 'anthropic',
  via: 'direct',
  contextWindow: 200_000,
  status: 'ready',
  ...p,
});

function seam(c: StoryCtx, models: ModelView[], shown: ModelView, filter = false) {
  quietCore(c);
  c.query(keys.models, models);
  useModelFilter.setState({ byThread: filter ? { [THREAD]: shown.id } : {} });
  return (
    <div className="thread" style={{ padding: 8 }}>
      {filter ? (
        <ol className="thread__messages" aria-label="Conversation">
          <ModelFilterBar threadId={THREAD} modelId={shown.id} />
        </ol>
      ) : (
        // An answer's header at a seam: the model's name and shape, then the rest of the line.
        <article className="msg" data-role="assistant" aria-label={shown.name}>
          <header className="msg__head">
            <span
              className="msg-model"
              data-shape={familyShape(shown.family)}
              style={{ '--hue': `var(--s-${shown.hue})` } as CSSProperties}
            >
              {shown.name}
            </span>
            <SeamActions threadId={THREAD} modelId={shown.id} />
          </header>
        </article>
      )}
    </div>
  );
}

const opus = (c: StoryCtx) => model('anthropic/opus', c.hard ? c.str.model : 'Claude Opus 5.5');

export default defineStories({
  id: 'thread.model-seam',
  title: 'Model seam',
  minTile: [240, 60],
  maturity: 'draft',
  meta: { layer: 2, intent: 'read', attention: 'low' },
  states: {
    loading: na('A seam is drawn from messages already loaded; it has no loading state.'),
    empty: na('A seam only exists where the model changed; with no change there is nothing to draw.'),
    error: na('A seam shows no error. Choosing the model again reports its own errors as a notice.'),
    partial: na('A seam is whole or absent; the answer after it is the streaming part.'),
    cancelled: na('Stopping an answer does not change a seam.'),
    offline: na('A seam works from the loaded thread; going offline changes nothing in it.'),
    private: na('A private notebook changes what is sent, not how the seam looks.'),
    noKey: na('A model that cannot answer is refused with a notice when chosen, not drawn differently.'),
    overBudget: na('The seam does not show spend.'),
    modelUnavailable: na(
      'A model that is gone still has its name on the seam; the notice comes on choosing.',
    ),

    seam: (c) => seam(c, [opus(c)], opus(c)),
    sameModelOnPlanAndKey: (c) => {
      const plan = model('claude-code/sonnet', 'Sonnet', { billing: { kind: 'plan', payer: 'max' } });
      const key = model('anthropic/sonnet', 'Sonnet', { billing: { kind: 'key', payer: 'anthropic' } });
      return seam(c, [plan, key], plan);
    },
    filtering: (c) => seam(c, [opus(c)], opus(c), true),
    marks: (c) => {
      quietCore(c);
      return (
        <div className="thread" style={{ padding: 8 }}>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
            {Object.entries(FAMILY_HUES).map(([family, hue]) => (
              <ModelMark key={family} name={`${family} model`} family={family} hue={hue} size={24} />
            ))}
            <ModelMark name="Offline test" family="offline" hue="chalk" size={24} />
          </div>
        </div>
      );
    },
  },
});
