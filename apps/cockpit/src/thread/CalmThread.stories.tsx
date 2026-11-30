/**
 * ------------------------------------------------------------------
 *  Title    |  Stories: the calm thread
 *  Ref      |  design note: calm thread · LI1 (docs/testing.md, States gallery)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  The four things the calm-thread pass changed, in the
 *           |  whole frame a thread draws: the composer's track (a
 *           |  thread with a dozen notices, and the overflow chip), a
 *           |  blocker standing above the box, a long finished turn
 *           |  folded to one counted line and the same turn opened, and
 *           |  the three message actions with More, for your message
 *           |  and for an answer. tests/gallery/specs/calm.spec.ts
 *           |  runs the layout rules on them at 768, 1280 and 1920 px
 *           |  in both worlds and measures that the message box does
 *           |  not move and the line you press stays under you.
 *  How      |  The same frame ThreadView draws (.thread, the scroll,
 *           |  .thread__composer with the track, the blocker and the
 *           |  real Composer), over real messages. Notices are
 *           |  registered the way the app registers them (TrackItem),
 *           |  most with the markup of the real notice, the model-gone
 *           |  blocker with the real component.
 * ------------------------------------------------------------------
 */

import { Button } from '@nvx/aperture';
import type { Part } from '@nvx/contracts';
import { type ReactNode, useRef } from 'react';
import { quietCore } from '../../testbed/gallery/core';
import { defineStories, na } from '../../testbed/gallery/define';
import type { StoryCtx } from '../../testbed/gallery/types';
import { WakeLineView } from '../compute/WakeNotice';
import { models as demoModels, notebooks as demoNotebooks, thread as demoThread } from '../fixtures/demo';
import { keys } from '../lib/data';
import type { MessageView } from '../lib/types';
import { useUi } from '../state/ui';
import { Icon } from '../ui/Icon';
import { Composer } from './Composer';
import { ComposerTrack, TrackBlocker } from './ComposerTrack';
import { Message } from './Message';
import { ModelGoneNotice } from './ModelGoneNotice';
import { useModelGoneStore } from './model-gone-store';
import { useScrollbarGap } from './scrollbarGap';
import { RANK, type TrackNotice } from './track';
import { createTrackStore, TrackItem, TrackProvider } from './trackStore';

const THREAD = demoThread.id;
const NOTEBOOK = demoNotebooks[0]?.id ?? 'nbk_gallery';
const FULL = { fill: true, at: ['tl'] } as const;
const ONLY =
  'This story is about how a thread is put together; every state of a message is in thread.message.';

const part = (p: Part) => p;
const call = (id: string, tool: string, args: unknown): Part =>
  part({ type: 'tool_call', call_id: id, tool, args });
const done = (id: string, result: string, ms = 2400): Part =>
  ({ type: 'tool_result', call_id: id, ok: true, result, duration_ms: ms }) as Part;

/** A finished turn of work: edits to four files, a command, a read and two searches, then the answer. */
function work(): Part[] {
  const out: Part[] = [{ type: 'text', text: 'I will fix the login flow and run the tests.' }];
  const add = (id: string, tool: string, args: unknown, result = 'ok') =>
    out.push(call(id, tool, args), done(id, result));
  add('s1', 'Grep', { pattern: 'login' });
  add('s2', 'Grep', { pattern: 'session' });
  add('s3', 'Read', { file_path: '/home/me/app/src/login.ts' }, '     1→export const login = () => {}');
  add('s4', 'Edit', { file_path: '/home/me/app/src/login.ts', old_string: 'a', new_string: 'b' });
  add('s5', 'Edit', { file_path: '/home/me/app/src/session.ts', old_string: 'a', new_string: 'b' });
  add('s6', 'Edit', { file_path: '/home/me/app/src/session.ts', old_string: 'c', new_string: 'd' });
  add('s7', 'Edit', { file_path: '/home/me/app/src/routes.ts', old_string: 'a', new_string: 'b' });
  add('s8', 'Write', { file_path: '/home/me/app/src/login.test.ts', content: 'test' });
  add('s9', 'Bash', { command: 'pnpm test', description: 'Run the tests' }, '12 passed');
  out.push({
    type: 'text',
    text: 'The login now keeps its session across a reload, and the twelve tests pass. The change is in `login.ts`, `session.ts` and `routes.ts`.',
  });
  return out;
}

const msg = (id: string, role: MessageView['role'], parts: Part[], over: Partial<MessageView> = {}) =>
  ({
    id,
    parentId: null,
    role,
    modelId: role === 'assistant' ? 'anthropic/claude-sonnet-5-5' : null,
    createdAt: '2026-11-25T10:00:00.000Z',
    status: 'complete',
    blocks: [],
    parts,
    ...over,
  }) as MessageView;

/** The frame ThreadView draws, with the composer's track, the blocker slot and the real composer. */
function Frame({ list, notices }: { list: ReactNode; notices: ReactNode }) {
  const store = useRef(createTrackStore());
  const scroller = useRef<HTMLDivElement>(null);
  useScrollbarGap(scroller, true);
  return (
    <TrackProvider store={store.current}>
      <div className="thread" style={{ height: '100%' }}>
        <div className="thread__scroll" data-scrollable style={{ overflowY: 'auto' }} ref={scroller}>
          <div className="thread__measure" data-wide>
            <div className="thread__head">
              <h1 className="thread__title">Fix the login flow</h1>
            </div>
            {list}
          </div>
        </div>
        <div className="thread__composer">
          {notices}
          <ComposerTrack />
          <div className="thread__measure" data-wide>
            <TrackBlocker />
            <Composer
              threadId={THREAD}
              parentId={null}
              notebookId={NOTEBOOK}
              busy={false}
              onSend={() => true}
            />
          </div>
        </div>
      </div>
    </TrackProvider>
  );
}

function seed(c: StoryCtx, messages: MessageView[]) {
  quietCore(c);
  // The thread the composer and the message bar read: the one the fixtures draw, with these messages in it.
  c.query(keys.thread(THREAD), { ...demoThread, notebookId: NOTEBOOK, messages });
  c.api('GET', `/threads/${THREAD}/lab-mode`, {
    mode: 'build',
    engine: 'lab',
    running: false,
    coding: false,
    applies: 'now',
    says: 'Build mode: the agent may change files, and asks first.',
  });
  useUi.setState({ demo: false });
  c.query(keys.models, demoModels);
  c.query(keys.notebooks, demoNotebooks);
  c.api('GET', '/flows', { items: [] });
  c.api('GET', '/flows/resolve', { flow: null, from: 'none' });
  c.api('GET', '/notebooks/*/sources', { items: [] });
  c.api('GET', '/repos', { items: [] });
  c.api('GET', '/automations', { items: [] });
  c.api('GET', '/prompts', { prompts: [] });
  c.api('GET', '/drafts/*/*', { text: '' });
  c.api('PUT', '/drafts/*/*', {});
}

const list = (messages: MessageView[]) => (
  <ul className="thread__messages">
    {messages.map((m) => (
      <li key={m.id}>
        <Message m={m} threadId={THREAD} selected={false} onSelect={() => undefined} waiting={false} />
      </li>
    ))}
  </ul>
);

const ask = msg('u1', 'user', [
  { type: 'text', text: 'Fix the login flow so it keeps its session across a reload.' },
]);
const reply = msg('a1', 'assistant', work(), { parentId: 'u1' });
const quick = msg('a2', 'assistant', [{ type: 'text', text: 'It keeps its session now.' } as Part], {
  parentId: 'u1',
});

/** A notice that is drawn by the same markup the real one uses, registered as the app registers it. */
function Seed({ id, n }: { id: string; n: Omit<TrackNotice, 'id'> }) {
  return <TrackItem id={id} n={n} />;
}

const hint = (icon: 'pulse' | 'link' | 'clock' | 'branch', text: string, act?: string) => (
  <div className="hint-line">
    <Icon name={icon} size={12} className="hint-line__icon" />
    <span className="hint-line__text">{text}</span>
    {act ? (
      <button type="button" className="hint-line__act">
        {act}
      </button>
    ) : null}
  </div>
);

/** A dozen things a busy thread can say at once. */
function many(c: StoryCtx) {
  return (
    <>
      <Seed
        id="queued"
        n={{
          tier: 'pill',
          rank: RANK.queued,
          icon: 'clock',
          label: 'Message queued',
          body: (
            <div className="hint-line cc-queued">
              <Icon name="clock" size={12} className="hint-line__icon" />
              <span className="hint-line__text">
                <strong>Queued</strong> {c.hard ? c.str.sentence : 'Then run the linter on it'}
              </span>
              <span className="mute cc-queued__when">Sends when this turn ends</span>
              <Button type="button" variant="link">
                Stop and send now
              </Button>
            </div>
          ),
        }}
      />
      <Seed
        id="context"
        n={{
          tier: 'pill',
          rank: RANK.context,
          icon: 'pulse',
          label: 'Near the context limit',
          tone: 'warn',
          body: hint('pulse', 'Near the context limit: it compacts before the next answer', 'Compact now'),
        }}
      />
      <Seed
        id="near-limit"
        n={{
          tier: 'pill',
          rank: RANK.nearLimit,
          icon: 'pulse',
          label: '5-hour limit 92% used',
          tone: 'warn',
          body: hint('pulse', "Claude Code's 5-hour limit is 92% used, resets at 3:40 pm"),
        }}
      />
      <Seed
        id="wake"
        n={{
          tier: 'pill',
          rank: RANK.wake,
          icon: 'node',
          label: c.hard ? c.str.model : 'Studio node is asleep',
          body: (
            <WakeLineView
              pending={false}
              onWake={() => undefined}
              line={{
                node_id: 'node_1',
                name: 'Studio node',
                local: false,
                state: 'asleep',
                can_wake: true,
                start_s: 118,
                hourly_rate: 0.79,
                idle_minutes: 10,
                estimate_usd: 0.02,
                grace_minutes: 10,
                cap: null,
                failure: null,
                operation_id: null,
              }}
            />
          ),
        }}
      />
      <Seed
        id="switch-cost"
        n={{
          tier: 'pill',
          rank: RANK.switchCost,
          icon: 'info',
          label: 'Re-reads 84k tokens: about $0.25',
          body: (
            <div className="switch-cost">
              <span className="switch-cost__text">Re-reads 84k tokens: about $0.25</span>
            </div>
          ),
        }}
      />
      <Seed
        id="shared"
        n={{
          tier: 'pill',
          rank: RANK.shared,
          icon: 'link',
          label: 'Context sent to Claude Code',
          body: hint('link', "This thread's context will be sent to Claude Code"),
        }}
      />
      <Seed
        id="other"
        n={{
          tier: 'pill',
          rank: RANK.elsewhere,
          icon: 'thread',
          label: 'Open in another window',
          body: <p className="thread__also">Also open in another window</p>,
        }}
      />
    </>
  );
}

function blockerSeed(c: StoryCtx) {
  useModelGoneStore.setState({
    byThread: {
      [THREAD]: {
        modelId: c.hard ? c.str.model : 'claude-sonnet-4-5',
        suggested: null,
        again: async () => true,
      },
    },
  });
  return <ModelGoneNotice threadId={THREAD} />;
}

const thread = (c: StoryCtx, o: { notices?: ReactNode; messages?: MessageView[] } = {}) => {
  const messages = o.messages ?? [ask, quick];
  seed(c, messages);
  return <Frame list={list(messages)} notices={o.notices ?? null} />;
};

export default defineStories({
  id: 'thread.calm',
  title: 'The calm thread',
  minTile: [360, 300],
  maturity: 'draft',
  meta: { layer: 2, intent: 'read', attention: 'low', pane: false },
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

    // The same thread with nothing to say above the box: the baseline the busy ones are measured against.
    quiet: { render: (c) => thread(c), stage: FULL },
    // A dozen notices: three pills and a count chip, the box where it was.
    manyNotices: { render: (c) => thread(c, { notices: many(c) }), stage: FULL },
    // One thing stops the next turn: it stands above the box, alone, and the rest wait as pills.
    blocker: {
      render: (c) => {
        seed(c, [ask, quick]);
        return (
          <Frame
            list={list([ask, quick])}
            notices={
              <>
                {blockerSeed(c)}
                {many(c)}
              </>
            }
          />
        );
      },
      stage: FULL,
    },
    // A long finished turn, folded to one counted line, with the answer outside the fold.
    foldedTurn: { render: (c) => thread(c, { messages: [ask, reply] }), stage: FULL },
    // The same turn after pressing its line: the steps under it, the line where it was.
    expandedTurn: {
      render: (c) => thread(c, { messages: [ask, reply] }),
      play: [{ do: 'click', target: 'details.tool-group > summary' }],
      stage: FULL,
    },
    // The bar on your message and on an answer: three actions and More.
    actionsYou: {
      render: (c) => thread(c, { messages: [ask, quick] }),
      play: [{ do: 'hover', target: '.msg[data-role="user"]' }],
      stage: FULL,
    },
    actionsAnswer: {
      render: (c) => thread(c, { messages: [ask, quick] }),
      play: [{ do: 'hover', target: '.msg[data-role="assistant"]' }],
      stage: FULL,
    },
    // More, open: everything the bar left out, with its key.
    moreOpen: {
      render: (c) => thread(c, { messages: [ask, quick] }),
      play: [
        { do: 'hover', target: '.msg[data-role="assistant"]' },
        { do: 'click', target: '.msg[data-role="assistant"] [aria-label="More actions"]' },
      ],
      stage: FULL,
    },
  },
});
