/**
 * ------------------------------------------------------------------
 *  Title    |  Stories: a thread on a wide screen
 *  Ref      |  UX2 item 3 (spec UX2) · DESIGN 13.13
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Show the one column a thread draws on a wide window:
 *           |  the title, your message, the answer's prose, a table,
 *           |  a surface and a code block, the notice above the
 *           |  composer and the composer all share the same left and
 *           |  right edges, growing with the pane up to the cap.
 *           |  tests/gallery/specs/ux2.spec.ts measures it.
 *  How      |  The same frame ThreadView draws (.thread, the scroll,
 *           |  .thread__measure and the list with one row per message,
 *           |  then .thread__composer with its own measure) round the
 *           |  real Message and the composer's box, in a stage that fills the
 *           |  window. The thread is the container, so the width
 *           |  comes from the stage, not from the window.
 *  Note     |  The message states (streaming, failed, and the rest)
 *           |  are in thread.message; this story is about width only.
 * ------------------------------------------------------------------
 */

import { Button } from '@nvx/aperture';
import type { Part, Surface } from '@nvx/contracts';
import { type ReactNode, useRef } from 'react';
import { quietCore } from '../../testbed/gallery/core';
import { defineStories, na } from '../../testbed/gallery/define';
import type { StoryCtx } from '../../testbed/gallery/types';
import { models as demoModels, thread as demoThread } from '../fixtures/demo';
import { keys } from '../lib/data';
import type { MessageView } from '../lib/types';
import { useUi } from '../state/ui';
import { surfaceKeys } from '../surfaces/api';
import { Icon } from '../ui/Icon';
import { Message } from './Message';
import { useScrollbarGap } from './scrollbarGap';

const THREAD = demoThread.id;
const FULL = { fill: true, at: ['tl'] } as const;
const ONLY = 'This story shows the width of a wide answer; every state of a message is in thread.message.';

const ANSWER = `Here are your runs from the last 30 days. The reading column keeps its measure; the table below uses the room.

| Started | What | Status | Took | Why it was started by this person on this machine |
| --- | --- | --- | --- | --- |
| 24 Nov, 9:23 pm | Show my recent runs, with the steps each one took in order | succeeded | 2.8 s | You asked in the notebook Demo: surfaces |
| 24 Nov, 9:23 pm | When do I use NVX Ancile most, by day and by hour | succeeded | 4.1 s | You asked in the notebook Demo: surfaces |
| 24 Nov, 9:21 pm | Remember that I use pnpm, not npm, in every project | succeeded | 11.1 s | You asked in the notebook Demo: surfaces |

After the table the prose goes on at the same measure as before it.

\`\`\`ts
const rows = await runs.list({ days: 30, limit: 236, order: 'newest-first', include: ['steps', 'cost', 'model'] });
console.log(rows.length, 'runs, the longest', Math.max(...rows.map((r) => r.took)), 'seconds');
\`\`\``;

function column(c: StoryCtx, text: string) {
  quietCore(c);
  useUi.setState({ demo: false });
  c.query(keys.models, demoModels);
  const m: MessageView = {
    id: 'msg_wide',
    parentId: 'msg_u1',
    role: 'assistant',
    modelId: 'anthropic/claude-sonnet-5-5',
    createdAt: c.ago(120_000),
    status: 'complete',
    blocks: [],
    parts: [{ type: 'text', text } as Part],
  } as MessageView;
  c.query(keys.thread(THREAD), { ...demoThread, messages: [m] });
  return (
    <div className="thread" style={{ height: '100%' }}>
      <div className="thread__scroll" style={{ overflowY: 'auto' }}>
        <div className="thread__measure" data-wide>
          <h1 className="thread__title">Show my recent runs.</h1>
          <ul className="thread__messages">
            <li>
              <Message m={m} threadId={THREAD} selected={false} onSelect={() => undefined} waiting={false} />
            </li>
          </ul>
        </div>
      </div>
    </div>
  );
}

const SF_ID = 'sf_0123456789abcdef';
const SURFACE = {
  id: SF_ID,
  thread_id: THREAD,
  notebook_id: null,
  run_id: 'run_1',
  // A question with choices, not a form: the form's fields are under a focus-ring baseline in surfaces.host.
  kind: 'choices',
  spec: {
    ask: 'Where should the notes go?',
    options: [
      { id: 'here', label: 'In this notebook', note: 'They stay with the thread' },
      { id: 'new', label: 'In a new notebook', note: 'Named after the thread' },
      { id: 'none', label: 'Nowhere yet' },
    ],
    default: 'here',
    wait: true,
  },
  catalog: 0,
  source: 'model',
  private: false,
  tainted: false,
  status: 'waiting',
  wait: true,
  deadline: '2026-11-23T05:32:00.000Z',
  behind_gate: false,
  answer: null,
  created_at: '2026-11-23T04:00:00.000Z',
  answered_at: null,
} as Surface;

const WHOLE = `${ANSWER.split('\n\nAfter the table')[0]}

\`\`\`ancile-surface
${SF_ID}
\`\`\`

After the table and the question the prose goes on, across the whole column, with the same edges as everything else.

\`\`\`ts
const rows = await runs.list({ days: 30, limit: 236, order: 'newest-first', include: ['steps', 'cost', 'model'] });
console.log(rows.length, 'runs, the longest', Math.max(...rows.map((r) => r.took)), 'seconds');
\`\`\``;

/** The whole frame a thread draws: the title, both sides of the talk, the notice and the composer. */
function whole(c: StoryCtx) {
  quietCore(c);
  useUi.setState({ demo: false });
  c.query(keys.models, demoModels);
  c.query(surfaceKeys.one(SF_ID), SURFACE);
  const you = {
    id: 'msg_u1',
    parentId: null,
    role: 'user',
    modelId: null,
    createdAt: c.ago(480_000),
    status: 'complete',
    blocks: [],
    parts: [{ type: 'text', text: 'Show my recent runs, and ask me where the notes should go.' } as Part],
  } as MessageView;
  const answer = {
    id: 'msg_wide',
    parentId: 'msg_u1',
    role: 'assistant',
    modelId: 'anthropic/claude-sonnet-5-5',
    createdAt: c.ago(120_000),
    status: 'complete',
    blocks: [],
    parts: [{ type: 'text', text: WHOLE } as Part],
  } as MessageView;
  c.query(keys.thread(THREAD), { ...demoThread, messages: [you, answer] });
  return (
    <Frame
      list={
        <div className="thread__measure" data-wide>
          <div className="thread__head">
            <h1 className="thread__title">Show my recent runs.</h1>
          </div>
          <ul className="thread__messages">
            {[you, answer].map((m) => (
              <li key={m.id}>
                <Message
                  m={m}
                  threadId={THREAD}
                  selected={false}
                  onSelect={() => undefined}
                  waiting={false}
                />
              </li>
            ))}
          </ul>
        </div>
      }
      composer={
        <div className="thread__measure" data-wide>
          {/* The same markup as models/PlanNotice.tsx, which needs a model with a plan twin to draw. */}
          <div className="cc-notice" data-kind="plan_choice" role="status">
            <Icon name="key" size={14} className="cc-notice__icon" />
            <div className="cc-notice__text">
              <p>
                <strong>Claude Sonnet 5.5 bills your Anthropic API key per use.</strong> Your Claude plan can
                answer this as Claude Code, which uses its own tools instead of this notebook's.
              </p>
            </div>
            <div className="cc-notice__acts">
              <Button type="button" variant="primary" size="sm">
                Use my plan
              </Button>
              <Button type="button" variant="quiet" size="sm">
                Keep the API key
              </Button>
            </div>
          </div>
          {/* The composer's own box (thread/Composer.tsx draws the same root, class and all): its toolbar is
              left out because the real one is under a touch-size baseline in thread.composer, and a story that
              drew it would add to that list. This story is about the box's edges. */}
          <div className="composer m-glass-thick">
            <p className="composer__input">Ask anything, or type / for commands</p>
          </div>
        </div>
      }
    />
  );
}

/** The frame ThreadView draws round the list and the composer, with the scrollbar's room shared as it does. */
function Frame({ list, composer }: { list: ReactNode; composer: ReactNode }) {
  const scroller = useRef<HTMLDivElement>(null);
  useScrollbarGap(scroller, true);
  return (
    <div className="thread" style={{ height: '100%' }}>
      <div className="thread__scroll" style={{ overflowY: 'auto' }} ref={scroller}>
        {list}
      </div>
      <div className="thread__composer">{composer}</div>
    </div>
  );
}

export default defineStories({
  id: 'thread.wide',
  title: 'Thread on a wide screen',
  minTile: [360, 300],
  maturity: 'draft',
  meta: { layer: 2, intent: 'read', attention: 'low' },
  states: {
    loading: na(ONLY),
    empty: na(ONLY),
    error: na(ONLY),
    partial: na(ONLY),
    cancelled: na(ONLY),
    offline: na(ONLY),
    private: na(ONLY),
    noKey: na(ONLY),
    overBudget: na(ONLY),
    modelUnavailable: na(ONLY),
    // A table and a code block in an answer: they use the room, the prose keeps its measure.
    wideAnswer: { render: (c) => column(c, ANSWER), stage: FULL },
    // The whole frame: title, your message, an answer with a table, a surface and code, a notice and the composer.
    wholeThread: { render: (c) => whole(c), stage: FULL },
  },
});
