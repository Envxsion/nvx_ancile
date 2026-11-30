/**
 * ------------------------------------------------------------------
 *  Title    |  The Task tab
 *  Ref      |  ROADMAP.md HO2 · spec RL1 (6, 7, 8, HO2b)
 *  ID       |  cockpit/test
 * ------------------------------------------------------------------
 *  Purpose  |  The panel says nothing until the state is more than
 *           |  the title; every line can be edited from the keyboard
 *           |  and is sent with the run and revision on screen; an edit
 *           |  refused because the state moved says so and offers to
 *           |  reload; files changed on disk are marked; and the notes
 *           |  about the record (long, failed, private) show only when
 *           |  they apply.
 * ------------------------------------------------------------------
 */

import type { TaskStateView } from '@nvx/contracts';
import * as Tooltip from '@radix-ui/react-tooltip';
import { QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../src/lib/api', async (importOriginal) => {
  const real = await importOriginal<typeof import('../src/lib/api')>();
  return { ...real, api: { get: vi.fn(), post: vi.fn(), put: vi.fn(), patch: vi.fn(), del: vi.fn() } };
});

import { TaskPanel } from '../src/drawer/TaskPanel';
import { ApiCallError, api } from '../src/lib/api';
import { queryClient } from '../src/lib/query';
import { goalSourceWords, overBoundWords, summaryLine, taskKeys } from '../src/lib/taskstate';

const get = (api as unknown as { get: ReturnType<typeof vi.fn> }).get;
const patch = (api as unknown as { patch: ReturnType<typeof vi.fn> }).patch;
const wrap = (ui: ReactNode) =>
  render(
    <QueryClientProvider client={queryClient}>
      <Tooltip.Provider>{ui}</Tooltip.Provider>
    </QueryClientProvider>,
  );

const sha = 'sha256:aaaaaaaa';
function view(over: Partial<TaskStateView> = {}, state: Record<string, unknown> = {}): TaskStateView {
  return {
    thread_id: 'thr_1',
    run_id: 'run_1',
    rev: 4,
    shown: true,
    state: {
      v: 1,
      goal: { text: 'Move the login to the new API', source: 'model' },
      plan: ['Read the old handler', 'Port it'],
      plan_source: null,
      next_source: null,
      dismissed: [],
      decisions: [{ seq: 2, what: 'Keep the cookie name', why: 'Other apps read it' }],
      files: [
        { path: 'src/login.ts', hash_before: sha, hash_after: sha, status: 'applied', call_id: null, seq: 3 },
        {
          path: 'src/session.ts',
          hash_before: sha,
          hash_after: sha,
          status: 'proposed',
          call_id: null,
          seq: 4,
        },
      ],
      notes: [],
      memory_proposals: [],
      sources: [],
      approvals: [],
      items: [
        { item_id: 'q_1', kind: 'question', text: 'Which port?', open: true, seq: 5 },
        { item_id: 'q_2', kind: 'question', text: 'Is the name public?', open: false, seq: 6 },
      ],
      next: 'Run the login tests',
      steps: [],
      handoff: null,
      resume: null,
      env: null,
      summary_ids: [],
      refreshed_seq: 9,
      refresh_failed_seq: null,
      folded: { decisions: 0, closed_items: 0, files: 0, steps: 0 },
      last_seq: 10,
      ...state,
    } as TaskStateView['state'],
    render: {
      text: 'x',
      tokens: 100,
      folded: { decisions: 0, closed_items: 0, files: 0, plan: 0, open_items: 0 },
      over: false,
    },
    refreshed_at: new Date(Date.now() - 5 * 60_000).toISOString(),
    refresh_failed: false,
    head_id: 'msg_1',
    changed_since: [],
    private_unrefreshed: false,
    ...over,
  };
}

beforeEach(() => {
  queryClient.clear();
  get.mockReset();
  patch.mockReset();
});
afterEach(cleanup);

describe('what the tab shows', () => {
  it('says nothing is recorded yet, and nothing else, for a thread with no state beyond its title', async () => {
    get.mockResolvedValue(
      view({ shown: false, state: null, render: null, run_id: null, rev: 0, refreshed_at: null }),
    );
    wrap(<TaskPanel threadId="thr_1" />);
    expect(await screen.findByText('Nothing recorded yet')).toBeTruthy();
    expect(screen.queryByText('Goal')).toBeNull();
  });

  it('shows the goal, plan, decisions, files with their marks, open items and the next step', async () => {
    get.mockResolvedValue(view());
    wrap(<TaskPanel threadId="thr_1" />);
    expect(await screen.findByText('Move the login to the new API')).toBeTruthy();
    for (const h of ['Goal', 'Plan', 'Decisions', 'Files', 'Open', 'Next'])
      expect(screen.getByText(h)).toBeTruthy();
    expect(screen.getByText('Keep the cookie name')).toBeTruthy();
    expect(screen.getByText('Applied')).toBeTruthy();
    expect(screen.getByText('Proposed')).toBeTruthy();
    expect(screen.getByText('Which port?')).toBeTruthy();
    expect(screen.getByText('Run the login tests')).toBeTruthy();
    // The settled item is folded away, with a count.
    expect(screen.getByRole('button', { name: /Settled/ })).toBeTruthy();
  });

  it('marks a goal that is still the thread title, and no other goal', async () => {
    get.mockResolvedValue(view({}, { goal: { text: 'Fix the login bug', source: 'title' } }));
    wrap(<TaskPanel threadId="thr_1" />);
    expect(await screen.findByText('From the thread title')).toBeTruthy();
    cleanup();
    queryClient.clear();
    get.mockResolvedValue(view());
    wrap(<TaskPanel threadId="thr_1" />);
    await screen.findByText('Move the login to the new API');
    expect(screen.queryByText('From the thread title')).toBeNull();
  });

  it('marks files that changed on disk since the work, and says nothing for the rest', async () => {
    get.mockResolvedValue(view({ changed_since: ['src/login.ts'] }));
    wrap(<TaskPanel threadId="thr_1" />);
    await screen.findByText('src/login.ts');
    expect(screen.getAllByText(/Changed since/)).toHaveLength(1);
  });

  it('shows the notes about the record only when they apply', async () => {
    get.mockResolvedValue(view());
    wrap(<TaskPanel threadId="thr_1" />);
    await screen.findByText(/Summarised/);
    expect(screen.queryByText(/could not be made/)).toBeNull();
    expect(screen.queryByText(/This is long/)).toBeNull();
    expect(screen.queryByText(/private and no model/)).toBeNull();
    cleanup();
    queryClient.clear();
    get.mockResolvedValue(
      view({
        refresh_failed: true,
        private_unrefreshed: true,
        render: {
          text: 'x',
          tokens: 1498,
          folded: { decisions: 14, closed_items: 0, files: 0, plan: 0, open_items: 0 },
          over: true,
        },
      }),
    );
    wrap(<TaskPanel threadId="thr_1" />);
    expect(await screen.findByText(/latest summary could not be made/)).toBeTruthy();
    expect(screen.getByText(/private and no model on this computer/)).toBeTruthy();
    expect(screen.getByText(/without 14 earlier decisions/)).toBeTruthy();
  });
});

const typeInto = (el: HTMLElement, text: string) => fireEvent.change(el, { target: { value: text } });
const submit = (el: HTMLElement) => fireEvent.submit(el.closest('form') as HTMLFormElement);

describe('editing a line', () => {
  it('is reachable by the keyboard: every pencil is a button in the tab order', async () => {
    get.mockResolvedValue(view());
    wrap(<TaskPanel threadId="thr_1" />);
    await screen.findByText('Move the login to the new API');
    const pencils = screen.getAllByRole('button', { name: /^(Edit|Change the mark)/ });
    expect(pencils.length).toBeGreaterThanOrEqual(7);
    for (const p of pencils) {
      expect(p.tagName).toBe('BUTTON');
      expect(p.getAttribute('tabindex')).not.toBe('-1');
      expect((p as HTMLButtonElement).type).toBe('button');
    }
  });

  it('sends the new words with the run and revision on screen', async () => {
    get.mockResolvedValue(view());
    patch.mockResolvedValue(
      view({ rev: 5 }, { goal: { text: 'Move the login and retire the proxy', source: 'person' } }),
    );
    wrap(<TaskPanel threadId="thr_1" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Edit the goal' }));
    const field = (await screen.findByLabelText('Goal')) as HTMLInputElement;
    expect(field.value).toBe('Move the login to the new API');
    // The field has the focus as it opens, so typing and Enter need no mouse.
    expect(document.activeElement).toBe(field);
    typeInto(field, '  Move the login   and retire the proxy ');
    submit(field);
    await waitFor(() => expect(patch).toHaveBeenCalledTimes(1));
    expect(patch).toHaveBeenCalledWith('/threads/thr_1/task-state', {
      run_id: 'run_1',
      rev: 4,
      edits: [{ op: 'goal', text: 'Move the login and retire the proxy' }],
    });
    // The answer replaces the view without another trip to Core.
    await screen.findByText('Move the login and retire the proxy');
    expect(queryClient.getQueryData<TaskStateView>(taskKeys.thread('thr_1'))?.rev).toBe(5);
  });

  it('will not send an empty line', async () => {
    get.mockResolvedValue(view());
    wrap(<TaskPanel threadId="thr_1" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Edit the goal' }));
    const field = await screen.findByLabelText('Goal');
    typeInto(field, '   ');
    submit(field);
    expect((screen.getByRole('button', { name: 'Save change' }) as HTMLButtonElement).disabled).toBe(true);
    expect(patch).not.toHaveBeenCalled();
  });

  it('leaves a field on Escape without sending anything', async () => {
    get.mockResolvedValue(view());
    wrap(<TaskPanel threadId="thr_1" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Edit the next step' }));
    const field = await screen.findByLabelText('Next step');
    typeInto(field, 'Run the login tests and more');
    fireEvent.keyDown(field, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByLabelText('Next step')).toBeNull());
    expect(patch).not.toHaveBeenCalled();
    expect(screen.getByText('Run the login tests')).toBeTruthy();
  });

  it('sends a decision with its reason, a closed item and a changed mark', async () => {
    get.mockResolvedValue(view());
    patch.mockResolvedValue(view({ rev: 5 }));
    wrap(<TaskPanel threadId="thr_1" />);
    fireEvent.click(await screen.findByRole('button', { name: /Edit the decision: Keep the cookie name/ }));
    typeInto(await screen.findByLabelText('The reason'), 'Two apps read it');
    submit(screen.getByLabelText('What was decided'));
    await waitFor(() => expect(patch).toHaveBeenCalledTimes(1));
    expect(patch.mock.calls[0]?.[1]).toMatchObject({
      edits: [{ op: 'decision_edit', seq: 2, what: 'Keep the cookie name', why: 'Two apps read it' }],
    });

    fireEvent.click(await screen.findByRole('button', { name: 'Mark done: Which port?' }));
    await waitFor(() => expect(patch).toHaveBeenCalledTimes(2));
    expect(patch.mock.calls[1]?.[1]).toMatchObject({ edits: [{ op: 'item_close', item_id: 'q_1' }] });

    fireEvent.click(await screen.findByRole('button', { name: 'Change the mark for src/session.ts' }));
    fireEvent.change(await screen.findByLabelText('Mark for src/session.ts'), {
      target: { value: 'declined' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save change' }));
    await waitFor(() => expect(patch).toHaveBeenCalledTimes(3));
    expect(patch.mock.calls[2]?.[1]).toMatchObject({
      edits: [{ op: 'file_mark', path: 'src/session.ts', status: 'declined' }],
    });
  });

  it('removes a decision on request, and a plan step', async () => {
    get.mockResolvedValue(view());
    patch.mockResolvedValue(view({ rev: 5 }));
    wrap(<TaskPanel threadId="thr_1" />);
    fireEvent.click(await screen.findByRole('button', { name: /Edit the decision: Keep the cookie name/ }));
    fireEvent.click(await screen.findByRole('button', { name: 'Remove decision' }));
    await waitFor(() => expect(patch).toHaveBeenCalledTimes(1));
    expect(patch.mock.calls[0]?.[1]).toMatchObject({ edits: [{ op: 'decision_remove', seq: 2 }] });

    fireEvent.click(await screen.findByRole('button', { name: 'Edit plan step 1' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Remove step' }));
    await waitFor(() => expect(patch).toHaveBeenCalledTimes(2));
    expect(patch.mock.calls[1]?.[1]).toMatchObject({ edits: [{ op: 'plan', steps: ['Port it'] }] });
  });

  it('adds an open item', async () => {
    get.mockResolvedValue(view());
    patch.mockResolvedValue(view({ rev: 5 }));
    wrap(<TaskPanel threadId="thr_1" />);
    fireEvent.click(await screen.findByRole('button', { name: /Add an open item/ }));
    const field = await screen.findByLabelText('New open item');
    typeInto(field, 'Ring the vendor');
    submit(field);
    await waitFor(() => expect(patch).toHaveBeenCalledTimes(1));
    expect(patch.mock.calls[0]?.[1]).toMatchObject({
      edits: [{ op: 'item_add', kind: 'todo', text: 'Ring the vendor' }],
    });
  });

  it('reopens a settled item', async () => {
    get.mockResolvedValue(view());
    patch.mockResolvedValue(view({ rev: 5 }));
    wrap(<TaskPanel threadId="thr_1" />);
    // Settled items are folded away until asked for.
    expect(screen.queryByRole('button', { name: 'Reopen' })).toBeNull();
    const toggle = await screen.findByRole('button', { name: /Settled/ });
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(toggle);
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    fireEvent.click(await screen.findByRole('button', { name: 'Reopen' }));
    await waitFor(() => expect(patch).toHaveBeenCalledTimes(1));
    expect(patch.mock.calls[0]?.[1]).toMatchObject({ edits: [{ op: 'item_reopen', item_id: 'q_2' }] });
  });
});

describe('another window changed the state first', () => {
  const refused = () =>
    new ApiCallError(409, {
      error: {
        code: 'task_state.changed_since',
        title: 'The task state changed since you opened it',
        hint: 'Reload it to see the newer version, then make your change again.',
        retryable: false,
        trace_id: '0'.repeat(32),
        attempts: [],
        context: {},
      },
    });

  it('writes nothing, says so, and offers to reload the newer version', async () => {
    get.mockResolvedValueOnce(view());
    patch.mockRejectedValue(refused());
    wrap(<TaskPanel threadId="thr_1" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Edit the goal' }));
    const field = await screen.findByLabelText('Goal');
    typeInto(field, 'Move the login, too');
    submit(field);
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toMatch(/changed in another window/);
    expect(alert.textContent).toMatch(/Nothing was saved/);
    // It asked Core again, so the newer version is what the reload shows.
    await waitFor(() => expect(get.mock.calls.length).toBeGreaterThan(1));
    get.mockResolvedValue(
      view({ rev: 6 }, { goal: { text: 'The goal another window wrote', source: 'person' } }),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Reload' }));
    await screen.findByText('The goal another window wrote');
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
    expect(screen.queryByLabelText('Goal')).toBeNull();
  });

  it('notices the state moving under an open field', async () => {
    get.mockResolvedValue(view());
    wrap(<TaskPanel threadId="thr_1" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Edit the next step' }));
    await screen.findByLabelText('Next step');
    // A run writes to the state: the bus makes the query stale and it is read again at a newer revision.
    act(() => {
      queryClient.setQueryData(taskKeys.thread('thr_1'), view({ rev: 5 }));
    });
    expect((await screen.findByRole('alert')).textContent).toMatch(/Nothing was saved/);
  });

  it('treats a line that has gone the same way', async () => {
    get.mockResolvedValueOnce(view());
    patch.mockRejectedValue(
      new ApiCallError(409, {
        error: {
          code: 'task_state.line_gone',
          title: 'That decision is no longer in the task state',
          hint: 'Reload.',
          retryable: false,
          trace_id: '0'.repeat(32),
          attempts: [],
          context: {},
        },
      }),
    );
    wrap(<TaskPanel threadId="thr_1" />);
    fireEvent.click(await screen.findByRole('button', { name: /Edit the decision: Keep the cookie name/ }));
    fireEvent.click(await screen.findByRole('button', { name: 'Remove decision' }));
    expect((await screen.findByRole('alert')).textContent).toMatch(/Nothing was saved/);
  });
});

describe('words', () => {
  it('says where a goal came from', () => {
    expect(goalSourceWords('title')).toBe('Taken from the thread title');
    expect(goalSourceWords('person')).toBe('Written by you');
    expect(goalSourceWords('model')).toBe('Written by the model');
  });

  it('counts what the state holds, for the merge dialog', () => {
    expect(summaryLine(view())).toBe('1 decision, 2 files, 1 open item');
    expect(summaryLine({ state: null })).toBe('Nothing recorded');
    expect(summaryLine(view({}, { decisions: [], files: [], items: [] }))).toBe('Only the goal');
  });

  it('says what the model leaves out when the record is long, and nothing when it is not', () => {
    expect(overBoundWords(null)).toBeNull();
    expect(overBoundWords(view().render)).toBeNull();
    const over = {
      text: 'x',
      tokens: 1500,
      over: true,
      folded: { decisions: 1, closed_items: 20, files: 0, plan: 0, open_items: 3 },
    };
    expect(overBoundWords(over)).toBe(
      'This is long. The model reads a shorter version, without 1 earlier decision, 20 settled items, 3 older open items.',
    );
  });
});

describe('the "from your words" mark (QF15f)', () => {
  const decisions = [
    { seq: 2, what: 'Keep the cookie name', why: 'Other apps read it' },
    { seq: 3, what: 'Go with Postgres', why: 'You said so in this thread.', trust: 'person' },
    {
      seq: 4,
      what: 'Allowed: fs_write notes/plan.md',
      why: 'You answered the approval.',
      trust: 'person_inferred',
    },
  ];
  it('marks a decision taken from words you typed, and no other', async () => {
    get.mockResolvedValue(view({}, { decisions }));
    const { container } = wrap(<TaskPanel threadId="thr_1" />);
    expect(await screen.findByText('Go with Postgres')).toBeTruthy();
    const marks = container.querySelectorAll('[data-trust="person"]');
    expect(marks).toHaveLength(1);
    expect(marks[0]?.getAttribute('aria-label')).toBe('From your words');
    expect(marks[0]?.closest('li')?.textContent).toContain('Go with Postgres');
  });
  it('marks a goal taken from words you typed (QF15h)', async () => {
    get.mockResolvedValue(
      view({}, { goal: { text: 'Build a budget tracker', source: 'person', trust: 'person' } }),
    );
    const { container } = wrap(<TaskPanel threadId="thr_1" />);
    expect(await screen.findByText('Build a budget tracker')).toBeTruthy();
    const marks = container.querySelectorAll('[data-trust="person"]');
    expect(marks).toHaveLength(1);
    expect(marks[0]?.getAttribute('aria-label')).toBe('From your words');
  });
  it('leaves a model goal unmarked (QF15h)', async () => {
    get.mockResolvedValue(view({}, { goal: { text: 'Tidy the kitchen', source: 'model', trust: 'own' } }));
    const { container } = wrap(<TaskPanel threadId="thr_1" />);
    expect(await screen.findByText('Tidy the kitchen')).toBeTruthy();
    expect(container.querySelectorAll('[data-trust="person"]')).toHaveLength(0);
  });
  it('adds no always-visible words', async () => {
    get.mockResolvedValue(view({}, { decisions }));
    wrap(<TaskPanel threadId="thr_1" />);
    await screen.findByText('Go with Postgres');
    expect(screen.queryByText('From your words')).toBeNull();
  });
});
