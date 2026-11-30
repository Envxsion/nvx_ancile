/**
 * ------------------------------------------------------------------
 *  Title    |  Stories: handoffs
 *  Ref      |  CC5 · docs/testing.md (States gallery)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Every state of the Handoffs dialog (no handoffs yet,
 *           |  one written from the task state, a quiet checkpoint
 *           |  beside one the person wrote, one whose repository
 *           |  moved on, one whose history was rewritten, one with
 *           |  secrets masked, one from a thread that stays on this
 *           |  computer, and long words) and the one-line seam in a
 *           |  thread started from a pack.
 *  How      |  The real dialog over a fake Core: the list is served
 *           |  from fixtures checked against the contract. The words
 *           |  of a pack are behind "Read it"; one story opens it.
 * ------------------------------------------------------------------
 */

import { HandoffPackView } from '@nvx/contracts';
import { defineStories, fixture, na, never } from '../../testbed/gallery/define';
import type { Step, StoryCtx } from '../../testbed/gallery/types';
import { HandoffDialog } from './HandoffDialog';
import { PackSeam } from './PackSeam';

const THREAD = 'thr_gallery';
const noop = () => undefined;
const stage = { fill: true, at: ['tl'] } as const;

const FRESH = { state: 'fresh', commits: [], total: 0, diverged: false, now_head: null, age_hours: 1 };

function view(c: StoryCtx, over: Record<string, unknown> = {}, stale: Record<string, unknown> = FRESH) {
  return fixture(HandoffPackView, {
    pack: {
      id: 'hop_1',
      thread_id: THREAD,
      notebook_id: 'nbk_gallery',
      run_id: null,
      written_at: '2026-11-22T03:10:00.000Z',
      trigger: 'person',
      written_by: 'state',
      model_id: null,
      built_from: 'task_state',
      private: false,
      outside_text: false,
      repo: { head: 'a1b2c3d4e5f60718', branch: 'main', dirty: false },
      body: {
        goal: c.hard ? c.str.sentence : 'Rename the session cookie without logging anyone out',
        decisions: [
          { what: 'Keep both names for one release', why: 'Other apps still read the old one' },
          { what: c.hard ? c.str.unbroken.slice(0, 280) : 'Write the new name first', why: '' },
        ],
        open_questions: ['Does the mobile app read the cookie?'],
        left_to_do: ['Update the login test'],
        done: ['Add the new cookie writer'],
        avoid: [],
        next_step: 'Change the reader in auth/session.ts',
        recap: '',
        sources: [{ kind: 'source', id: 'src_rfc', title: 'RFC 6265' }],
      },
      redacted: 0,
      closed_todos: 1,
      text_hash: 'abc',
      ...over,
    },
    stale,
  });
}

function dialog(c: StoryCtx, packs: unknown[] | { error: unknown }, status = 200) {
  c.api(
    'GET',
    `/threads/${THREAD}/handoff-packs`,
    status === 200 ? { thread_id: THREAD, packs } : packs,
    status,
  );
  return (
    <HandoffDialog
      threadId={THREAD}
      title={c.hard ? c.str.title : 'Cookie work'}
      notebookId={null}
      onClose={noop}
    />
  );
}

// The row's own Read it, not Write it myself (which comes first in the dialog and also has aria-expanded). The dialog
// is in a portal, outside the stage's cell, so the step looks in the whole page.
const read: Step[] = [{ do: 'click', target: '.handoff__head button[aria-expanded]', page: true }];

export default defineStories({
  id: 'handoff.dialog',
  title: 'Handoffs',
  minTile: [320, 260],
  maturity: 'draft',
  meta: { layer: 4, intent: 'write', attention: 'medium' },
  states: {
    loading: {
      render: (c) => {
        c.api('GET', `/threads/${THREAD}/handoff-packs`, never);
        return <HandoffDialog threadId={THREAD} title="Cookie work" notebookId={null} onClose={noop} />;
      },
      stage,
    },
    empty: { render: (c) => dialog(c, []), stage },
    error: {
      render: (c) =>
        dialog(
          c,
          { error: { code: 'internal.bug', title: 'Something went wrong', hint: 'Try again.' } },
          500,
        ),
      stage,
    },
    partial: na('A handoff is written whole, with the secret check done, or it is not kept.'),
    cancelled: na('Closing the dialog changes nothing; a handoff is kept only when it is written.'),
    offline: na('Without Core the list does not load: see error. Nothing is written until Core answers.'),
    private: { render: (c) => dialog(c, [view(c, { private: true })]), stage },
    noKey: na(
      'Writing from the task state uses no model; a thin thread falls back to its summary with no key.',
    ),
    overBudget: na('A handoff written from the task state spends nothing; a model draft is one small call.'),
    modelUnavailable: na(
      'With no model the summary of the thread stands in; the dialog says nothing different.',
    ),

    oneHandoff: { render: (c) => dialog(c, [view(c)]), stage },
    readIt: { render: (c) => dialog(c, [view(c)]), stage, play: read },
    checkpointAndMine: {
      render: (c) =>
        dialog(c, [
          view(c, { id: 'hop_2', trigger: 'checkpoint', written_at: '2026-11-22T04:40:00.000Z' }),
          view(c, { id: 'hop_1', written_by: 'person' }),
        ]),
      stage,
    },
    movedOn: {
      render: (c) =>
        dialog(c, [
          view(
            c,
            {},
            {
              state: 'moved_on',
              commits: [
                { sha: 'f00dfeed12345678', subject: 'Fix the cookie reader' },
                { sha: 'bad0c0de56781234', subject: 'Add the cookie writer' },
              ],
              total: 2,
              diverged: false,
              now_head: 'f00dfeed12345678',
              age_hours: 30,
            },
          ),
        ]),
      stage,
    },
    rewritten: {
      render: (c) =>
        dialog(c, [
          view(
            c,
            {},
            {
              state: 'moved_on',
              commits: [],
              total: 0,
              diverged: true,
              now_head: 'ccc0000111122223',
              age_hours: 52,
            },
          ),
        ]),
      stage,
    },
    secretsMasked: { render: (c) => dialog(c, [view(c, { redacted: 3 })]), stage },
    seamLine: (c) => (
      <div className="thread" style={{ padding: 8 }}>
        <PackSeam
          seed={{
            pack_id: 'hop_1',
            written_at: c.hard ? '2026-11-22T14:10:00.000Z' : '2026-11-22T14:10:00.000Z',
            stale: 'moved_on',
          }}
        />
      </div>
    ),
  },
});
