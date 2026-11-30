/**
 * ------------------------------------------------------------------
 *  Title    |  Stories: a message
 *  Ref      |  LI1 · docs/testing.md (States gallery)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  One message as the thread draws it (Message.tsx): an
 *           |  answer with nine-word claims, citations, a fallback
 *           |  note and siblings; tool steps running, done and
 *           |  failed; an answer still being written, stopped, or
 *           |  ended in an error that says what to do; a run paused on
 *           |  a request, with its card in the thread; your own
 *           |  message folded at twelve lines.
 *  How      |  A tile state draws the message in the thread's measure
 *           |  (the `.thread` container, as ThreadView wraps it).
 *           |  The hard data runs the long strings through the text,
 *           |  the citations and the step names.
 * ------------------------------------------------------------------
 */

import type { Part } from '@nvx/contracts';
import { quietCore } from '../../testbed/gallery/core';
import { defineStories, na } from '../../testbed/gallery/define';
import type { StoryCtx } from '../../testbed/gallery/types';
import { approval as demoApproval, models as demoModels, thread as demoThread } from '../fixtures/demo';
import { keys } from '../lib/data';
import type { Block, MessageView } from '../lib/types';
import { useUi } from '../state/ui';
import { Message } from './Message';

const THREAD = demoThread.id;
const richest = demoThread.messages.find((m) => m.id === 'msg_a1') as MessageView;

const text = (t: string): Block[] => [{ kind: 'p', spans: [{ text: t }] }];

const base = (c: StoryCtx, over: Partial<MessageView> = {}): MessageView => ({
  id: 'msg_gallery',
  parentId: 'msg_u1',
  role: 'assistant',
  modelId: 'anthropic/claude-sonnet-5-5',
  createdAt: c.ago(120_000),
  status: 'complete',
  blocks: text(c.hard ? c.str.paragraph : 'The NA-280 holds 88% of its rated capacity at −10 °C.'),
  ...over,
});

function message(
  c: StoryCtx,
  m: MessageView,
  waiting = false,
  /** The request the run waits on, by its tool call. */
  asks: Record<string, string> | undefined = undefined,
) {
  quietCore(c);
  useUi.setState({ demo: false });
  c.query(keys.models, demoModels);
  c.query(keys.thread(THREAD), { ...demoThread, messages: [m] });
  const ids = asks ? Object.values(asks) : [];
  return (
    <div className="thread" style={{ padding: 8 }}>
      <Message
        m={m}
        threadId={THREAD}
        selected={false}
        onSelect={() => undefined}
        waiting={waiting}
        approvals={asks}
        approvalId={ids.at(-1) ?? null}
      />
    </div>
  );
}

const call = (id: string, tool: string, args: unknown): Part =>
  ({ type: 'tool_call', call_id: id, tool, args }) as Part;
const result = (id: string, ok: boolean, res: unknown): Part =>
  ({ type: 'tool_result', call_id: id, ok, result: res }) as Part;

const failure = (
  c: StoryCtx,
  title: string,
  hint: string,
  code?: string,
  options?: MessageView['error'] extends infer E ? (E extends { options?: infer O } ? O : never) : never,
) =>
  message(
    c,
    base(c, {
      status: 'error',
      blocks: [],
      error: {
        title,
        hint: c.hard ? c.str.paragraph : hint,
        ...(code ? { code } : {}),
        ...(options ? { options } : {}),
      },
    }),
  );

/** A realistic long answer: every markdown shape a model uses, so the type scale is seen in one place. */
const LONG_ANSWER = `# Storage quote comparison

Both quotes meet the **2 MWh** requirement, but they differ on *delivery* and on what the warranty covers. Here is how they compare.

## What each supplier offers

- **Northline** quotes the NA-280 at a lower price:
  - Capacity holds at 88% at -10 °C
  - Delivery in 14 weeks
  - Warranty of 10 years, with a cap on cycles
- **Harbour Energy** quotes the HX-300:
  - Capacity holds at 91% at -10 °C
  - Delivery in 20 weeks

### Next steps

1. Ask both suppliers for the cycle cap in writing.
2. Check the site's grid connection can take the **HX-300** inverter.
3. Choose a supplier before the board meets on 12 December.

#### Cost at a glance

| Supplier | Unit | Price | Delivery |
| --- | --- | --- | --- |
| Northline | NA-280 | $412,000 | 14 weeks |
| Harbour Energy | HX-300 | $448,500 | 20 weeks |

> The warranty wording matters more than the headline price. A cycle cap can end cover early.

---

To read the capacity figures from the datasheets, run \`sources.read\` with the page range:

\`\`\`ts
const figures = await sources.read({ file: 'na-280.pdf', pages: [4, 5] });
console.log(figures.capacity);
\`\`\`

See the [Northline datasheet](https://example.org/na-280) for the full test conditions.`;

export default defineStories({
  id: 'thread.message',
  title: 'Message',
  minTile: [240, 80],
  maturity: 'draft',
  meta: { layer: 2, intent: 'read', attention: 'medium' },
  states: {
    loading: (c) => message(c, base(c, { status: 'pending', blocks: [] })),
    empty: (c) => message(c, base(c, { status: 'stopped', blocks: [] })),
    error: (c) =>
      failure(c, 'The provider is not answering', 'Try again, or pick another model from the chip below.'),
    partial: (c) =>
      message(
        c,
        base(c, {
          status: 'streaming',
          blocks: text(c.hard ? c.str.sentence : 'Both quotes meet the 2 MWh requirement. Where they differ'),
        }),
      ),
    cancelled: (c) =>
      message(
        c,
        base(c, { status: 'stopped', blocks: text(c.hard ? c.str.sentence : 'Both quotes meet the 2 MWh') }),
      ),
    offline: (c) =>
      failure(
        c,
        'Knowledge is not answering',
        'The sources could not be searched. NVX Ancile will keep trying.',
        'knowledge.unavailable',
      ),
    private: na(
      'A private notebook changes which models answer and what is sent; the message is drawn the same.',
    ),
    noKey: (c) =>
      failure(
        c,
        'No key for Anthropic',
        'Add a key in Settings → Models to send this message.',
        'provider.no_key',
      ),
    overBudget: (c) =>
      failure(
        c,
        'The monthly limit is reached',
        'Raise the limit in Settings → Models → Spend and limits, then send again.',
        'budget.exhausted',
      ),
    modelUnavailable: (c) =>
      failure(
        c,
        'The model you pinned is not available',
        'Choose one of these, or unpin the model.',
        'model.pinned_unavailable',
        [
          {
            model_id: 'anthropic/claude-sonnet-5-5',
            name: c.hard ? c.str.model : 'Claude Sonnet',
            price: '$3 per million',
          },
          { model_id: 'openai/gpt-5.5', name: 'GPT-5.5', price: '$2 per million' },
        ],
      ),

    cited: (c) =>
      message(c, c.hard ? { ...richest, blocks: [...richest.blocks, ...text(c.str.paragraph)] } : richest),
    toolSteps: (c) =>
      message(
        c,
        base(c, {
          blocks: [],
          parts: [
            { type: 'text', text: c.hard ? c.str.sentence : 'Let me check the datasheets.' } as Part,
            call('c1', 'search_sources', { query: c.hard ? c.str.german : 'capacity at -10 C' }),
            result('c1', true, { hits: 4 }),
            call('c2', 'files.write', { path: c.hard ? c.str.path : '/workspace/board-summary.md' }),
            result('c2', false, { error: c.hard ? c.str.paragraph : 'Permission denied' }),
            call('c3', 'fetch_url', { url: c.hard ? c.str.url : 'https://example.org/reports/2026/q4' }),
            { type: 'text', text: 'Both quotes meet the requirement.' } as Part,
          ],
        }),
      ),
    // A run paused on a request: its card says it once, with Decline and Approve once, and the raw call folded.
    waitingOnYou: (c) => {
      c.query(keys.approvals, [demoApproval]);
      return message(
        c,
        base(c, {
          status: 'streaming',
          blocks: [],
          parts: [
            {
              type: 'text',
              text: c.hard ? c.str.sentence : 'I will save the summary to the workspace.',
            } as Part,
            call('c1', 'fs_write', {
              path: c.hard ? c.str.path : 'team/launch-actions.md',
              content: '# Actions\n',
            }),
          ],
        }),
        true,
        { c1: demoApproval.id },
      );
    },
    // PX2: a long answer set like a document: headings, nested lists, a table, a quote, code.
    longAnswer: (c) =>
      message(
        c,
        base(c, {
          blocks: [],
          parts: [
            { type: 'text', text: c.hard ? `${LONG_ANSWER}\n\n${c.str.paragraph}` : LONG_ANSWER } as Part,
          ],
        }),
      ),
    userLong: (c) =>
      message(
        c,
        base(c, {
          id: 'msg_u_gallery',
          role: 'user',
          modelId: null,
          blocks: text(
            Array.from({ length: 16 }, (_, i) => (i === 4 ? c.str.unbroken : c.str.sentence)).join('\n'),
          ),
        }),
      ),
  },
});
