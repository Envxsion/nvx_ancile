/**
 * ------------------------------------------------------------------
 *  Title    |  Stories: an engine thread
 *  Ref      |  EH1a (spec EH1a) · docs/testing.md
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  An answer from an engine as the thread draws it: the
 *           |  engine named on the message (and so on the receipt),
 *           |  an answer still streaming, one stopped, and
 *           |  the plain message when the engine crashed or needs a
 *           |  sign-in.
 *  How      |  Message.tsx over a message whose model id is
 *           |  acp/deepseek and whose name comes from provenance, as
 *           |  Core writes it. The words are the same in every data
 *           |  set: long unbroken strings in a message are the Message
 *           |  stories' to test, not an engine's.
 * ------------------------------------------------------------------
 */

import { quietCore } from '../../testbed/gallery/core';
import { defineStories, na } from '../../testbed/gallery/define';
import type { StoryCtx } from '../../testbed/gallery/types';
import { models as demoModels, thread as demoThread } from '../fixtures/demo';
import { keys } from '../lib/data';
import type { Block, MessageView } from '../lib/types';
import { useUi } from '../state/ui';
import { Message } from '../thread/Message';

const THREAD = demoThread.id;
const NAME = 'DeepSeek Harness';
const text = (t: string): Block[] => [{ kind: 'p', spans: [{ text: t }] }];

const base = (c: StoryCtx, over: Partial<MessageView> = {}): MessageView => ({
  id: 'msg_engine',
  parentId: 'msg_u1',
  role: 'assistant',
  modelId: 'acp/deepseek',
  modelName: NAME,
  createdAt: c.ago(90_000),
  status: 'complete',
  blocks: text('I read notes.txt and listed the open items. Two are blocked on review.'),
  rawUsage: {
    input_tokens: 420,
    output_tokens: 96,
    cached_tokens: 0,
    cost_usd: 0,
    estimated: true,
    billing: { kind: 'key', payer: 'deepseek' },
  },
  ...over,
});

function message(c: StoryCtx, m: MessageView, waiting = false) {
  quietCore(c);
  useUi.setState({ demo: false });
  c.query(keys.models, demoModels);
  c.query(keys.thread(THREAD), { ...demoThread, messages: [m] });
  return (
    <div className="thread" style={{ padding: 8 }}>
      <Message m={m} threadId={THREAD} selected={false} onSelect={() => undefined} waiting={waiting} />
    </div>
  );
}

const failure = (c: StoryCtx, title: string, hint: string, code: string, partial = false) =>
  message(
    c,
    base(c, {
      status: 'error',
      blocks: partial ? text('Starting') : [],
      error: { title, hint, code },
    }),
  );

export default defineStories({
  id: 'engines.thread',
  title: 'Engine thread',
  minTile: [240, 80],
  maturity: 'draft',
  meta: { layer: 2, intent: 'read', attention: 'medium' },
  states: {
    loading: (c) => message(c, base(c, { status: 'pending', blocks: [], rawUsage: undefined as never })),
    empty: (c) => message(c, base(c, { status: 'stopped', blocks: [] })),
    error: (c) =>
      failure(
        c,
        `${NAME} stopped while it was answering`,
        'Nothing it had started is lost from the record. Send the message again to start a new session with it.',
        'engine.crashed',
        true,
      ),
    partial: (c) =>
      message(
        c,
        base(c, {
          status: 'streaming',
          blocks: text('I read notes.txt and listed the open'),
          rawUsage: undefined as never,
        }),
      ),
    cancelled: (c) => message(c, base(c, { status: 'stopped', blocks: text('I read notes.txt and') })),
    offline: (c) =>
      failure(
        c,
        `${NAME} sent something NVX Ancile does not understand`,
        'Its protocol may have changed. Check Settings, Models, Engines for the version NVX Ancile has tested.',
        'engine.protocol',
      ),
    private: na('A private notebook never reaches an engine, so no engine answer is drawn there.'),
    noKey: (c) =>
      failure(
        c,
        `${NAME} is not signed in`,
        `Press Sign in on its card in Settings, Models, Engines. ${NAME} keeps the sign-in; NVX Ancile never sees it.`,
        'engine.signed_out',
      ),
    overBudget: na(
      'An engine reports no usage against a limit; the receipt marks its figure as an estimate.',
    ),
    modelUnavailable: (c) =>
      failure(
        c,
        `${NAME} is not installed on this computer`,
        'Press Install in Settings, Models, Engines, or install it yourself and press Check again.',
        'engine.not_installed',
      ),
  },
});
