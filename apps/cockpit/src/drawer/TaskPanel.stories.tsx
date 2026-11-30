/**
 * ------------------------------------------------------------------
 *  Title    |  Stories: the Task tab
 *  Ref      |  HO2b · spec RL1 (6) · docs/testing.md (States gallery)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  A thread's task state in the side panel (TaskPanel):
 *           |  not set yet, a normal one, a goal that is still the
 *           |  thread's title, files changed on disk since the work,
 *           |  a state long enough that the model reads a shorter
 *           |  version, a summary that failed, a private thread no
 *           |  local model has summarised, an edit refused because
 *           |  another window changed the state first, and (HO2c) a
 *           |  critical handover waiting on you, the record given to
 *           |  Claude Code as text, and the resume check: with
 *           |  mismatches, clear, with a step that may have run, and
 *           |  with the project folder gone.
 *  How      |  The pane is drawn as the Drawer draws it, at its
 *           |  narrowest. Core's answers are stood in for; the edit
 *           |  refused as stale is played with real input.
 * ------------------------------------------------------------------
 */

import { HandToResult, ResumeCheck, TaskStateView } from '@nvx/contracts';
import { coreDown, coreError, quietCore } from '../../testbed/gallery/core';
import { defineStories, fixture, na, never } from '../../testbed/gallery/define';
import type { Step, StoryCtx } from '../../testbed/gallery/types';
import { keys } from '../lib/data';
import { TaskPanel } from './TaskPanel';

const T = 'thr_task';
const RUN = 'run_task';

const sha = (n: number) => `sha256:${String(n).repeat(8)}`;

function state(c: StoryCtx, over: Record<string, unknown> = {}) {
  return {
    v: 1,
    goal: { text: c.hard ? c.str.sentence : 'Move the login to the new API', source: 'model' },
    plan: c.hard
      ? [c.str.sentence, c.str.unbroken]
      : ['Read the old handler', 'Port it behind the same route', 'Run the login tests'],
    decisions: c.list({ normal: 3, hard: 8 }, (i) => ({
      seq: i + 2,
      what: c.hard
        ? `${c.str.sentence} ${i + 1}`
        : ['Keep the cookie name', 'Leave sessions alone', 'Drop the old proxy'][i % 3],
      why: c.hard ? c.str.paragraph : 'Other apps read it, so a change would break them.',
    })),
    files: c.list({ normal: 3, hard: 12 }, (i) => ({
      path: c.hard
        ? `src/${c.str.unbroken}/${i}.ts`
        : ['src/login.ts', 'src/session.ts', 'test/login.test.ts'][i % 3],
      hash_before: sha(1),
      hash_after: sha(2),
      status: (['applied', 'proposed', 'declined'] as const)[i % 3],
      call_id: null,
      seq: i + 20,
    })),
    notes: [],
    memory_proposals: [],
    sources: [],
    approvals: [],
    items: [
      {
        item_id: 'q_1',
        kind: 'question',
        text: c.hard ? c.str.sentence : 'Which port does the proxy use?',
        open: true,
        seq: 30,
      },
      { item_id: 'p_2', kind: 'todo', text: 'Ring the vendor about the licence', open: true, seq: 31 },
      { item_id: 'q_3', kind: 'question', text: 'Is the cookie name public?', open: false, seq: 32 },
    ],
    next: c.hard ? c.str.sentence : 'Run the login tests and read the failures',
    steps: [],
    handoff: null,
    resume: null,
    env: null,
    summary_ids: ['sum_1'],
    refreshed_seq: 25,
    folded: { decisions: 0, closed_items: 0, files: 0, steps: 0 },
    last_seq: 40,
    ...over,
  };
}

function view(c: StoryCtx, over: Record<string, unknown> = {}, stateOver: Record<string, unknown> = {}) {
  return fixture(TaskStateView, {
    thread_id: T,
    run_id: 'run_task',
    rev: 7,
    shown: true,
    state: state(c, stateOver),
    render: {
      text: 'Task state of this thread, kept by NVX Ancile.',
      tokens: 600,
      folded: { decisions: 0, closed_items: 0, files: 0, plan: 0, open_items: 0 },
      over: false,
    },
    refreshed_at: c.ago(5 * 60_000),
    refresh_failed: false,
    head_id: 'msg_head',
    changed_since: [],
    private_unrefreshed: false,
    ...over,
  });
}

function panel(c: StoryCtx, reply: unknown, status?: number, runStatus = 'succeeded') {
  quietCore(c);
  c.api('GET', `/threads/${T}/task-state`, reply, status);
  // The tab asks whether the run is waiting for you (Resume), and the thread it belongs to (Hand to…).
  c.api('GET', `/runs/${RUN}`, { run_id: RUN, status: runStatus });
  c.query(keys.thread(T), { id: T, title: 'Gallery thread', notebookId: null, messages: [] });
  // As the Drawer holds it: a body that scrolls inside a bounded height, so a long record never runs off the page.
  return (
    <div className="drawer__body" data-scrollable style={{ height: 420, overflowY: 'auto' }}>
      <div className="drawer__pane">
        <TaskPanel threadId={T} />
      </div>
    </div>
  );
}

/** The run the state belongs to waits for you: the Task tab offers the resume check. */
function interrupted(c: StoryCtx, check: unknown) {
  c.api('POST', `/runs/${RUN}/resume-check`, check);
}

const line = (
  code: string,
  severity: 'blocks' | 'asks',
  text: string,
  todo: string,
  subject: string | null,
) => ({
  code,
  severity,
  text,
  todo,
  subject,
});

function resumeCheck(c: StoryCtx, over: Record<string, unknown> = {}) {
  return fixture(ResumeCheck, {
    run_id: 'run_task',
    thread_id: T,
    checked_at: c.ago(60_000),
    status: 'interrupted',
    clear: true,
    lines: [],
    may_have_run: [],
    regated: [],
    can_resume: true,
    needs_folder: false,
    ...over,
  });
}

/** Ask for the check, as the person does. */
const runCheck: Step[] = [
  { do: 'click', target: 'button:has-text("Check before resuming")' },
  { do: 'wait', ms: 300 },
];

// The Drawer is 280 px at its narrowest, and its pane is the tile.
const stage = { width: 280 } as const;

/** Edit the goal and save it, with the state already changed by someone else. */
const editGoal: Step[] = [
  { do: 'click', target: 'button[aria-label="Edit the goal"]' },
  { do: 'type', target: 'input[aria-label="Goal"]', text: ' and the proxy' },
  { do: 'press', key: 'Enter', target: 'input[aria-label="Goal"]' },
  { do: 'wait', ms: 300 },
];

export default defineStories({
  id: 'drawer.task-panel',
  title: 'Task tab',
  minTile: [280, 320],
  maturity: 'draft',
  meta: { layer: 2, intent: 'inspect', attention: 'low' },
  states: {
    loading: { render: (c) => panel(c, never), stage },
    // Not set yet: opened from Ctrl+K on a thread that has no state beyond its title.
    empty: {
      render: (c) =>
        panel(
          c,
          view(c, { shown: false, state: null, render: null, run_id: null, rev: 0, refreshed_at: null }),
        ),
      stage,
    },
    error: {
      render: (c) =>
        panel(c, coreError('request.failed', 'The task state could not be read', 'Try again.', true), 500),
      stage,
    },
    // The goal is still the thread's title, and files are all there is so far.
    partial: {
      render: (c) =>
        panel(
          c,
          view(
            c,
            { refreshed_at: null },
            {
              goal: { text: c.hard ? c.str.title : 'Fix the login bug', source: 'title' },
              plan: [],
              decisions: [],
              items: [],
              next: null,
              refreshed_seq: null,
              summary_ids: [],
            },
          ),
        ),
      stage,
    },
    cancelled: na(
      'Reading the record starts nothing, so there is nothing to cancel; an edit is one request.',
    ),
    offline: {
      // Core is away: the panel says what could not be loaded, with Try again.
      render: (c) => panel(c, coreDown),
      stage,
    },
    // Private, and no model on this computer has summarised it.
    private: {
      render: (c) =>
        panel(
          c,
          view(
            c,
            { private_unrefreshed: true, refreshed_at: null },
            { refreshed_seq: null, summary_ids: [], plan: [] },
          ),
        ),
      stage,
    },
    noKey: na('Reading and editing the record uses no provider key.'),
    overBudget: na('Reading and editing the record spends nothing.'),
    modelUnavailable: na(
      'The record is read and edited without a model; a summary waits for the next compaction.',
    ),

    normal: { render: (c) => panel(c, view(c)), stage },
    // SB17: the "What a run records" link (SB16 item 4), reached by keyboard so its ring is checked. Opening the
    // guide is tested in taskActions.test.tsx; the guide itself is the Help centre's own screen.
    guideLink: {
      render: (c) => panel(c, view(c)),
      play: [{ do: 'focus', target: 'button:has-text("What a run records")' }],
      stage,
    },
    // Files the work left that are no longer what is on disk.
    stale: {
      render: (c) =>
        panel(
          c,
          view(c, {
            changed_since: c.hard ? [`src/${c.str.unbroken}/0.ts`] : ['src/login.ts', 'src/session.ts'],
          }),
        ),
      stage,
    },
    // Long enough that the model reads a shorter version.
    overTheBound: {
      render: (c) =>
        panel(
          c,
          view(
            c,
            {
              render: {
                text: 'Task state of this thread, kept by NVX Ancile.',
                tokens: 1498,
                folded: { decisions: 214, closed_items: 36, files: 120, plan: 0, open_items: 0 },
                over: true,
              },
            },
            { folded: { decisions: 14, closed_items: 20, files: 0, steps: 0 } },
          ),
        ),
      stage,
    },
    refreshFailed: {
      render: (c) => panel(c, view(c, { refresh_failed: true }, { refresh_failed_seq: 38 })),
      stage,
    },
    // HO2c: a critical handover the person has not confirmed. Tools are off until they do.
    criticalWaiting: {
      render: (c) =>
        panel(
          c,
          view(
            c,
            {},
            { handoff: { to: c.hard ? c.str.slug : 'claude-sonnet', critical: true, confirmed: false } },
          ),
        ),
      stage,
    },
    // HO2c: Hand to… shows what goes to Claude Code as text before anything is sent.
    givenToClaudeCode: {
      render: (c) => {
        c.api(
          'POST',
          '/runs/run_task/hand-to',
          fixture(HandToResult, {
            harness: 'claude_code',
            run_id: 'run_task',
            export: {
              v: 1,
              run_id: 'run_task',
              thread_id: T,
              exported_at: c.ago(0),
              goal: 'Move the login to the new API',
              plan: ['Read the old handler'],
              decisions: [{ what: 'Keep the cookie name', why: 'Other apps read it' }],
              files: [{ path: 'src/login.ts', status: 'applied', hash_after: sha(2) }],
              open_items: [{ kind: 'question', text: 'Which port does the proxy use?' }],
              next: 'Run the login tests',
              may_have_run: [],
              notes: [],
              sources: [],
              summary: null,
              parts: ['goal', 'plan', 'decisions', 'files', 'open_items', 'next'],
            },
            consumes: {
              harness: 'claude_code',
              native: [],
              as_text: ['goal', 'plan', 'decisions', 'files', 'open_items', 'next'],
            },
            text: 'This is the record of work started elsewhere in NVX Ancile.',
            note: c.hard
              ? `${c.str.sentence} were given as text.`
              : 'The goal, the plan, the next step, 1 decision, 1 file and 1 open item were given as text.',
            left_out: [],
          }),
        );
        return panel(c, view(c));
      },
      play: [
        { do: 'click', target: 'button:has-text("Hand to…")' },
        { do: 'wait', ms: 300 },
      ],
      stage,
    },
    // HO2c: the run was cut off; the check found things for the person to read, and one that stops the resume.
    resumeMismatches: {
      render: (c) => {
        interrupted(
          c,
          resumeCheck(c, {
            clear: false,
            can_resume: false,
            needs_folder: false,
            lines: [
              line(
                'thread_busy',
                'blocks',
                'Something else is writing in this thread right now.',
                'Stop it or wait for it to finish, then resume.',
                null,
              ),
              line(
                'file_changed',
                'asks',
                c.hard
                  ? `${c.str.unbroken} is not the file the run left. It was changed after the run.`
                  : 'src/login.ts is not the file the run left. It was changed after the run.',
                'The file on disk wins. Read it again before the run builds on it.',
                'src/login.ts',
              ),
              line(
                'engine_version',
                'asks',
                'claude_code was 2.1.0 and is now 2.2.0.',
                'A newer engine may behave differently. Carry on if you are happy with that.',
                'claude_code',
              ),
            ],
          }),
        );
        return panel(c, view(c), undefined, 'interrupted');
      },
      play: runCheck,
      stage,
    },
    resumeClear: {
      render: (c) => {
        interrupted(c, resumeCheck(c));
        return panel(c, view(c), undefined, 'interrupted');
      },
      play: runCheck,
      stage,
    },
    // A step that started and never finished: it may have run, and is not repeated unless asked for.
    mayHaveRun: {
      render: (c) => {
        interrupted(
          c,
          resumeCheck(c, {
            clear: false,
            may_have_run: [{ step: 4, tool: 'shell' }],
            lines: [
              line(
                'may_have_run',
                'asks',
                'Step 4 (shell) may have run before the run stopped.',
                'Check its result. It will not run again unless you ask for it.',
                '4',
              ),
              line(
                'step_asks',
                'asks',
                'Step 4 (shell) would ask you again. An earlier yes does not carry over.',
                'You will be asked when it comes up.',
                '4',
              ),
            ],
          }),
        );
        return panel(c, view(c), undefined, 'interrupted');
      },
      play: runCheck,
      stage,
    },
    // The project folder is gone or was renamed: nothing is guessed, and the check asks for the folder.
    folderGone: {
      render: (c) => {
        interrupted(
          c,
          resumeCheck(c, {
            clear: false,
            can_resume: false,
            needs_folder: true,
            lines: [
              line(
                'folder_gone',
                'blocks',
                c.hard
                  ? `The project folder is gone or cannot be read: ${c.str.path}.`
                  : 'The project folder is gone or cannot be read: C:/work/app.',
                'Choose the folder again in the notebook. Nothing is guessed.',
                'C:/work/app',
              ),
            ],
          }),
        );
        return panel(c, view(c), undefined, 'interrupted');
      },
      play: runCheck,
      stage,
    },
    // An edit refused because another window changed the state first.
    changedElsewhere: {
      render: (c) => {
        c.api(
          'PATCH',
          `/threads/${T}/task-state`,
          coreError(
            'task_state.changed_since',
            'The task state changed since you opened it',
            'Reload it to see the newer version, then make your change again.',
          ),
          409,
        );
        return panel(c, view(c));
      },
      play: editGoal,
      stage,
    },
  },
});
