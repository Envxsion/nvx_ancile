/**
 * ------------------------------------------------------------------
 *  Title    |  Stories: Beam results under the fused answer
 *  Ref      |  B2 · LI1 (docs/testing.md, States gallery)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  The one quiet line under a fused answer, in every
 *           |  state it has: closed, open as rows, a row opened to
 *           |  its answer (with tool steps), one that failed, one a
 *           |  spend cap stopped, one Core answered with another
 *           |  model, and a row whose answer is loading, cannot be
 *           |  reached or was deleted.
 *  How      |  The component is given the fused answer's provenance
 *           |  (what Core writes) and answers for the member's own
 *           |  message are cached or served by the gallery's Core.
 * ------------------------------------------------------------------
 */

import { type Message, type Part, proai } from '@nvx/contracts';
import { coreDown, coreError, quietCore } from '../../testbed/gallery/core';
import { defineStories, fixture, na, never } from '../../testbed/gallery/define';
import type { Step, StoryCtx } from '../../testbed/gallery/types';
import { BeamMembers } from './BeamMembers';

const THREAD = 'thr_gallery';

const member = (c: StoryCtx, over: Partial<proai.BeamResultMember>): proai.BeamResultMember =>
  fixture(proai.BeamResultMember, {
    message_id: 'msg_a',
    label: c.hard ? `A: ${c.str.unbroken}` : 'A: Claude Sonnet',
    kind: 'model',
    model_id: 'anthropic/claude-sonnet-5-5',
    outcome: 'done',
    ms: 4_200,
    cost_usd: 0.004,
    tool_calls: 0,
    ...over,
  });

const two = (c: StoryCtx) => [
  member(c, {}),
  member(c, { message_id: 'msg_b', label: 'B: GPT', model_id: 'openai/gpt-5.5', ms: 6_800, cost_usd: 0.009 }),
];

const failed = (c: StoryCtx) =>
  member(c, {
    message_id: 'msg_c',
    label: 'C: Gemini Flash',
    outcome: 'failed',
    ms: null,
    cost_usd: null,
    why: {
      code: 'provider.unavailable',
      title: 'Gemini Flash is unavailable',
      hint: 'Check Health for the provider status, or pick another model.',
    },
  });

const capped = (c: StoryCtx) =>
  member(c, {
    message_id: 'msg_d',
    label: 'D: Opus',
    outcome: 'failed',
    ms: null,
    cost_usd: null,
    capped: true,
    why: {
      code: 'budget.cap_stop',
      title: 'Opus reached the spend cap you set',
      hint: 'Raise the cap in Settings, Models, Spend and limits to go on now.',
    },
  });

/** A member's own message, as the path call for it returns it. */
function answerOf(c: StoryCtx, id: string, parts: Part[]): void {
  c.query(['beam-member', THREAD, id], {
    thread: { id: THREAD },
    head_id: id,
    messages: [
      {
        id,
        thread_id: THREAD,
        parent_id: 'msg_q',
        role: 'assistant',
        parts,
        model_id: 'anthropic/claude-sonnet-5-5',
        requested_model_id: null,
        status: 'complete',
        edit_of_id: null,
        provenance: {},
        usage: null,
        run_id: null,
        trace_id: '0'.repeat(32),
        created_at: c.ago(60_000),
      } satisfies Message,
    ],
    active_run: null,
    total: 2,
    start: 1,
    has_more: true,
  });
}

const text = (c: StoryCtx): Part => ({
  type: 'text',
  text: c.hard
    ? c.str.paragraph
    : 'The NA-280 holds 88% of its rated capacity at -10 degrees C, and 61% at -25 degrees C.',
});

const OPEN: Step = { do: 'click', target: '.beamres__bar' };
const row = (n: number): Step => ({ do: 'click', target: `.beamres__row:nth-child(${n}) .beamres__head` });

// The tile scrolls on purpose: an answer's row is read by scrolling, as the thread scrolls in the app. The line sits
// in the thread's own box with its height left to its content (in the app it is a block in a message, never a
// flex item that the pane's height can squeeze).
function line(c: StoryCtx, members: proai.BeamResultMember[]) {
  quietCore(c);
  return (
    <div
      style={{
        padding: 8,
        minWidth: 0,
        height: '100%',
        boxSizing: 'border-box',
        overflow: 'auto',
        overscrollBehavior: 'contain',
        scrollPadding: 8,
      }}
    >
      <div className="thread" style={{ height: 'auto', minWidth: 0 }}>
        <BeamMembers
          provenance={{ beam: { beam_id: 'bm_gallery', role: 'fused', label: 'Fused', members } }}
          threadId={THREAD}
        />
      </div>
    </div>
  );
}

export default defineStories({
  id: 'thread.beam-members',
  title: 'Beam results under the fused answer',
  minTile: [260, 120],
  maturity: 'draft',
  meta: { layer: 3, intent: 'inspect', attention: 'low', loaded: 'rest' },
  states: {
    loading: {
      // A row is open and its answer has not come yet.
      render: (c) => {
        c.api('GET', `/threads/${THREAD}/path`, () => never());
        return line(c, two(c));
      },
      play: [OPEN, row(1)],
    },
    empty: na('An older beam has no members, so nothing is drawn under its answer.'),
    error: {
      render: (c) => {
        c.api(
          'GET',
          `/threads/${THREAD}/path`,
          coreError('request.failed', 'That did not work', 'Try again.', true),
          500,
        );
        return line(c, two(c));
      },
      play: [OPEN, row(1)],
    },
    partial: {
      // Two answered and one could not: the closed line says so in a few words.
      render: (c) => line(c, [...two(c), failed(c)]),
    },
    cancelled: {
      // A member you stopped keeps what it had written.
      render: (c) => {
        answerOf(c, 'msg_s', [text(c)]);
        return line(c, [
          ...two(c),
          member(c, { message_id: 'msg_s', label: 'C: Local', outcome: 'stopped' }),
        ]);
      },
      play: [OPEN, row(3)],
    },
    offline: {
      render: (c) => {
        c.api('GET', `/threads/${THREAD}/path`, () => coreDown());
        return line(c, two(c));
      },
      play: [OPEN, row(1)],
    },
    private: na('Members are read from the thread itself, so a private notebook reads the same.'),
    noKey: na('A model with no key cannot start in a beam at all, so it never reaches the results.'),
    overBudget: {
      // A spend cap you set stopped the member: it says so, and that nothing was spent.
      render: (c) => line(c, [...two(c), capped(c)]),
      play: [OPEN, row(3)],
    },
    modelUnavailable: {
      // Core answered the member with another model; the row says which.
      render: (c) => {
        answerOf(c, 'msg_a', [text(c)]);
        return line(c, [
          member(c, { model_id: 'openai/gpt-5.5', fell_back_from: 'anthropic/claude-sonnet-5-5' }),
          two(c)[1] as proai.BeamResultMember,
        ]);
      },
      play: [OPEN, row(1)],
    },

    // The closed line: all there is until you open it.
    rest: (c) => line(c, two(c)),
    // The rows: who, how long, what it cost.
    rows: {
      render: (c) => line(c, [...two(c), failed(c)]),
      play: [OPEN],
    },
    // A row opened to its answer, with Branch from this answer.
    answer: {
      render: (c) => {
        answerOf(c, 'msg_b', [text(c)]);
        return line(c, two(c));
      },
      play: [OPEN, row(2)],
    },
    // A member that used a tool shows its step like every other answer.
    tools: {
      render: (c) => {
        answerOf(c, 'msg_a', [
          { type: 'tool_call', call_id: 'c1', tool: 'fs_read', args: { path: 'notes.md' } },
          {
            type: 'tool_result',
            call_id: 'c1',
            ok: true,
            result: 'Cold-room notes, rev 4.',
            duration_ms: 31,
          },
          text(c),
        ]);
        return line(c, [member(c, { tool_calls: 1 }), two(c)[1] as proai.BeamResultMember]);
      },
      play: [OPEN, row(1)],
    },
    // A member that failed, opened: why, in Core's words.
    failedOpen: {
      render: (c) => line(c, [...two(c), failed(c)]),
      play: [OPEN, row(3)],
    },
    // The member's answer was deleted after the beam.
    deleted: {
      render: (c) => {
        c.query(['beam-member', THREAD, 'msg_a'], { thread: { id: THREAD }, head_id: 'msg_a', messages: [] });
        return line(c, two(c));
      },
      play: [OPEN, row(1)],
    },
  },
});
