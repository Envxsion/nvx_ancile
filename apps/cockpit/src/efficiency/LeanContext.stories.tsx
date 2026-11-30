/**
 * ------------------------------------------------------------------
 *  Title    |  Stories: a notebook's tools nobody uses
 *  Ref      |  UR3 · RF1a · contracts/leanContext.ts
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Every state the contract declares: nothing yet (in Auto
 *           |  and otherwise), proposed, waiting for the notebook to
 *           |  rest, left out with Undo, a private notebook, a failed
 *           |  read, and hard text.
 *  How      |  Fixtures only: LeanContextView is drawn from plain data.
 * ------------------------------------------------------------------
 */

import type { LeanContextView as LeanData, LeanToolLine } from '@nvx/contracts';
import type { ReactNode } from 'react';
import { defineStories, na } from '../../testbed/gallery/define';
import type { StoryCtx } from '../../testbed/gallery/types';
import { leanContextField } from '../contracts/leanContext';
import { LeanContextView, type LeanContextViewProps } from './LeanContext';

const wrap = (node: ReactNode) => (
  <div
    style={{
      padding: 12,
      minWidth: 0,
      height: '100%',
      boxSizing: 'border-box',
      overflow: 'auto',
      overscrollBehavior: 'contain',
    }}
  >
    {node}
  </div>
);

const line = (name: string, over: Partial<LeanToolLine> = {}): LeanToolLine => ({
  name,
  prompts: 14,
  threads: 4,
  risky: false,
  tokens: 180,
  ...over,
});

const lean = (over: Partial<LeanData> = {}): LeanData => ({
  notebook_id: 'ntb_1',
  tier: 'balanced',
  private: false,
  left_out: [],
  pending: [],
  proposed: [],
  kept: [],
  saved_tokens: 0,
  can_undo: false,
  applied_at: null,
  last_active_at: null,
  rested: true,
  ...over,
});

const panel = (p: Partial<LeanContextViewProps>) =>
  wrap(<LeanContextView state="ready" onAct={() => undefined} onRetry={() => undefined} {...p} />);

const hard = (c: StoryCtx) =>
  line(c.hard ? `${c.str.model.replace(/[^A-Za-z0-9_]/g, '_')}__search` : 'web_search');

const stories = defineStories({
  id: 'efficiency.lean-context',
  title: 'Tools nobody uses (a notebook’s scope)',
  minTile: [320, 160],
  maturity: 'draft',
  meta: { layer: 2, intent: 'write', attention: 'low' },
  contract: leanContextField,
  states: {
    loading: na('Nothing is drawn until the read answers.'),
    empty: () => panel({ lean: lean() }),
    error: () => panel({ state: 'error' }),
    partial: na('The lists come whole from Core, or not at all (the error state).'),
    cancelled: na('Each answer is one quick request, with Undo for what it changed.'),
    offline: na('A failed read, Core away included, shows the error state with Try again.'),
    private: () =>
      panel({
        lean: lean({
          private: true,
          tier: 'auto',
          proposed: [line('web_search'), line('image_generate', { risky: true })],
        }),
      }),
    noKey: na('No key is needed: this only changes which tools a new thread carries.'),
    overBudget: na('Nothing here spends; leaving tools out saves tokens.'),
    modelUnavailable: na('It is about tools, not models.'),
    aLotOfData: na('A notebook has a few dozen tools at most; the hard text story draws long names.'),
    hardText: (c) =>
      panel({
        lean: lean({
          proposed: [hard(c), line('http_request')],
          left_out: [line('image_generate')],
          saved_tokens: 180,
        }),
      }),
    proposed: () => panel({ lean: lean({ proposed: [line('web_search'), line('http_request')] }) }),
    waiting: () => panel({ lean: lean({ tier: 'auto', pending: [line('web_search')], rested: false }) }),
    leftOut: () =>
      panel({
        lean: lean({
          tier: 'auto',
          left_out: [line('web_search'), line('image_generate', { risky: true, tokens: 240 })],
          saved_tokens: 420,
          can_undo: true,
          applied_at: new Date(0).toISOString(),
        }),
      }),
  },
});

export default stories;
