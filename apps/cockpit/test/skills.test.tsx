/**
 * M13a: Memory › Skills, through the real Memory screen. A proposed skill waits with its steps, tools, checks and runs
 * and offers Publish, Edit and Reject; a published skill an agent suggested a change to shows the change as lines
 * that go and lines that come, and Apply names the revision you were reading; the answer's menu offers "This worked
 * well", which says what came of it. Core is the fake the other Cockpit tests use.
 */
import * as Tooltip from '@radix-ui/react-tooltip';
import { QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@tanstack/react-router', () => ({
  useNavigate: () => vi.fn(),
  useSearch: () => ({}),
  Link: ({ children }: { children: ReactNode }) => <a href="#link">{children}</a>,
}));
vi.mock('../src/lib/api', async (importOriginal) => {
  const real = await importOriginal<typeof import('../src/lib/api')>();
  return {
    ...real,
    api: {
      get: vi.fn().mockResolvedValue([]),
      post: vi.fn().mockResolvedValue({}),
      put: vi.fn().mockResolvedValue({}),
      patch: vi.fn().mockResolvedValue({}),
      del: vi.fn().mockResolvedValue({}),
    },
  };
});
vi.mock('../src/router', () => ({ router: { navigate: vi.fn() } }));

import { renderSkill, type Skill, type SkillDetail, type SkillSightingResult } from '@nvx/contracts';
import { ApiCallError, api } from '../src/lib/api';
import { keys } from '../src/lib/data';
import { queryClient } from '../src/lib/query';
import type { MessageView, ThreadView } from '../src/lib/types';
import { MemoryScreen } from '../src/memory/MemoryScreen';
import { markWorkedWell, workedWellWords } from '../src/skills/api';
import { useNotify } from '../src/state/notify';
import { useUi } from '../src/state/ui';
import { MessageActions } from '../src/thread/MessageActions';

const mocked = api as unknown as Record<'get' | 'post' | 'patch' | 'del', ReturnType<typeof vi.fn>>;

const skill = (over: Partial<Skill> & Pick<Skill, 'id' | 'name'>): Skill => ({
  notebook_id: 'nb_1',
  steps: ['Read the report', 'Write the totals into a note'],
  tools: ['fs_read', 'note_create'],
  checks: ['The note holds the totals'],
  state: 'proposed',
  rev: 1,
  edited: false,
  runs: ['run_1', 'run_2'],
  pending_patches: 0,
  created_at: '2026-11-22T01:00:00.000Z',
  published_at: null,
  last_used_at: null,
  updated_at: '2026-11-22T01:00:00.000Z',
  ...over,
});

const PROPOSED = skill({ id: 'skl_1', name: 'Summarise a sales report' });
const PUBLISHED = skill({
  id: 'skl_2',
  name: 'Rename photos',
  state: 'published',
  rev: 3,
  steps: ['List the folder', 'Move each file'],
  tools: ['fs_list', 'fs_move'],
  pending_patches: 1,
  published_at: '2026-11-22T02:00:00.000Z',
});
const DETAIL: SkillDetail = {
  skill: PUBLISHED,
  text: renderSkill(PUBLISHED),
  patches: [
    {
      id: 'skp_1',
      skill_id: 'skl_2',
      base_rev: 3,
      old: 'Move each file',
      new: 'Copy each file, then check the copy',
      run_id: 'run_9',
      state: 'pending',
      cleaned: false,
      created_at: '2026-11-22T03:00:00.000Z',
      decided_at: null,
    },
  ],
};

const wrap = (ui: ReactNode) =>
  render(
    <QueryClientProvider client={queryClient}>
      <Tooltip.Provider>{ui}</Tooltip.Provider>
    </QueryClientProvider>,
  );

const refusal = (title: string, hint: string) =>
  new ApiCallError(409, {
    error: { code: 'skills.x', title, hint, retryable: false, trace_id: 't', attempts: [] },
  } as never);

function core(skills: Skill[], detail: SkillDetail = DETAIL) {
  mocked.get.mockImplementation(async (path: string) => {
    if (path === '/skills') return { skills, cap: 30 };
    if (path.startsWith('/skills/')) return detail;
    if (path === '/notebooks')
      return { items: [{ id: 'nb_1', title: 'Sales', counts: { sources: 0, threads: 0, notes: 0 } }] };
    return [];
  });
}

const open = async () => {
  useUi.setState({ demo: false });
  wrap(<MemoryScreen />);
  fireEvent.click(await screen.findByRole('tab', { name: /Skills/ }));
};

beforeEach(() => {
  queryClient.clear();
  vi.clearAllMocks();
  mocked.post.mockResolvedValue({});
  mocked.patch.mockResolvedValue({});
  useNotify.setState({ toasts: [], history: [] });
});

describe('the Skills tab', () => {
  it('is the fifth tab, with what waits for you counted on it', async () => {
    core([PROPOSED, PUBLISHED]);
    useUi.setState({ demo: false });
    wrap(<MemoryScreen />);
    const tab = await screen.findByRole('tab', { name: /Skills/ });
    // one to review and one change to apply
    await waitFor(() => expect(within(tab).getByText('2')).toBeInTheDocument());
  });

  it('says what to do when there is nothing yet', async () => {
    core([]);
    await open();
    expect(await screen.findByText('No skills yet')).toBeInTheDocument();
    expect(screen.getByText(/This worked well/)).toBeInTheDocument();
  });

  it('shows a proposed skill with its steps, tools, checks and runs, and says no agent can use it yet', async () => {
    core([PROPOSED]);
    await open();
    const card = await screen.findByRole('listitem', { name: /Summarise a sales report, proposed/ });
    expect(within(card).getByText('Read the report')).toBeInTheDocument();
    expect(within(card).getByText('fs_read')).toBeInTheDocument();
    expect(within(card).getByText('The note holds the totals')).toBeInTheDocument();
    expect(within(card).getByText(/From 2 runs/)).toBeInTheDocument();
    expect(within(card).getByText(/No agent can use it until you publish it/)).toBeInTheDocument();
    expect(await screen.findByText('Sales')).toBeInTheDocument();
  });

  it('Publish and Reject ask Core, and a refusal is said in words under the card', async () => {
    core([PROPOSED]);
    await open();
    const card = await screen.findByRole('listitem', { name: /proposed/ });
    fireEvent.click(within(card).getByRole('button', { name: 'Publish' }));
    await waitFor(() => expect(mocked.post).toHaveBeenCalledWith('/skills/skl_1/publish'));
    mocked.post.mockRejectedValueOnce(refusal('That skill was rejected', 'A rejected skill stays rejected.'));
    fireEvent.click(within(card).getByRole('button', { name: 'Reject' }));
    await waitFor(() => expect(mocked.post).toHaveBeenCalledWith('/skills/skl_1/reject'));
    expect(await within(card).findByRole('alert')).toHaveTextContent(
      'That skill was rejected. A rejected skill stays rejected.',
    );
  });

  it('Edit sends the words as lists, and says so when a skill is yours', async () => {
    core([PROPOSED]);
    await open();
    const card = await screen.findByRole('listitem', { name: /proposed/ });
    fireEvent.click(within(card).getByRole('button', { name: 'Edit' }));
    fireEvent.change(within(card).getByLabelText('Steps, one on each line'), {
      target: { value: '1. Read the report\n- Write the totals\n\nCheck them' },
    });
    fireEvent.change(within(card).getByLabelText('Tools, separated by commas'), {
      target: { value: 'fs_read, note_create' },
    });
    fireEvent.click(within(card).getByRole('button', { name: 'Save changes' }));
    await waitFor(() =>
      expect(mocked.patch).toHaveBeenCalledWith('/skills/skl_1', {
        name: 'Summarise a sales report',
        steps: ['Read the report', 'Write the totals', 'Check them'],
        tools: ['fs_read', 'note_create'],
        checks: ['The note holds the totals'],
      }),
    );
  });

  it('marks a skill you edited, and a published one offers Stop offering instead of Publish', async () => {
    core([skill({ id: 'skl_3', name: 'Mine', state: 'published', edited: true })]);
    await open();
    const card = await screen.findByRole('listitem', { name: /Mine, published/ });
    expect(within(card).getByText('Edited by you')).toBeInTheDocument();
    expect(within(card).queryByRole('button', { name: 'Publish' })).toBeNull();
    fireEvent.click(within(card).getByRole('button', { name: 'Stop offering' }));
    await waitFor(() => expect(mocked.post).toHaveBeenCalledWith('/skills/skl_3/reject'));
  });

  it('folds away what was turned down, with no buttons on it', async () => {
    core([skill({ id: 'skl_4', name: 'Old one', state: 'rejected' })]);
    await open();
    expect(await screen.findByText('Turned down (1)')).toBeInTheDocument();
    const card = screen.getByRole('listitem', { name: /Old one, rejected/ });
    expect(within(card).queryByRole('button')).toBeNull();
  });

  it('says so, with a way to try again, when the skills cannot be read', async () => {
    mocked.get.mockRejectedValue(new Error('down'));
    await open();
    expect(await screen.findByText(/Skills/, { selector: '*' })).toBeTruthy();
    expect(await screen.findByRole('button', { name: /Try again|Retry/ })).toBeInTheDocument();
  });
});

describe('a change an agent suggests', () => {
  it('is shown as the line that goes and the line that comes, before anything applies', async () => {
    core([PUBLISHED]);
    await open();
    const patch = await screen.findByTestId('skill-patch');
    expect(within(patch).getByText('An agent suggests a change')).toBeInTheDocument();
    const gone = within(patch).getByText('2. Move each file');
    const came = within(patch).getByText('2. Copy each file, then check the copy');
    expect(gone.closest('[data-kind]')).toHaveAttribute('data-kind', 'del');
    expect(came.closest('[data-kind]')).toHaveAttribute('data-kind', 'add');
    expect(mocked.post).not.toHaveBeenCalled();
  });

  it('Apply change names the revision you were reading', async () => {
    core([PUBLISHED]);
    await open();
    const patch = await screen.findByTestId('skill-patch');
    fireEvent.click(within(patch).getByRole('button', { name: 'Apply change' }));
    await waitFor(() =>
      expect(mocked.post).toHaveBeenCalledWith('/skills/skl_2/patches/skp_1/apply', { seen_rev: 3 }),
    );
  });

  it('Reject change leaves the skill alone, and a skill that moved on is said in words', async () => {
    core([PUBLISHED]);
    await open();
    const patch = await screen.findByTestId('skill-patch');
    mocked.post.mockRejectedValueOnce(
      refusal('The skill changed while you were looking at it', 'Open it again to see the change.'),
    );
    fireEvent.click(within(patch).getByRole('button', { name: 'Apply change' }));
    expect(await within(patch).findByRole('alert')).toHaveTextContent(
      'The skill changed while you were looking at it',
    );
    fireEvent.click(within(patch).getByRole('button', { name: 'Reject change' }));
    await waitFor(() => expect(mocked.post).toHaveBeenCalledWith('/skills/skl_2/patches/skp_1/reject'));
  });

  it('says when the secret cleaner masked something in the new words', async () => {
    const first = DETAIL.patches[0] as SkillDetail['patches'][number];
    core([PUBLISHED], { ...DETAIL, patches: [{ ...first, cleaned: true }] });
    await open();
    expect(await screen.findByText(/looked like a secret was masked/)).toBeInTheDocument();
  });
});

describe('This worked well', () => {
  const answer: MessageView = {
    id: 'm2',
    role: 'assistant',
    parentId: 'm1',
    blocks: [],
    parts: [{ type: 'text', text: 'Done.' }],
    modelId: null,
    createdAt: '2026-11-22T01:00:00Z',
    status: 'complete',
    runId: 'run_7',
  } as MessageView;

  const seed = () => {
    useUi.setState({ demo: false });
    queryClient.setQueryData<ThreadView>(keys.thread('thr_1'), {
      id: 'thr_1',
      title: 'Sales',
      notebookId: 'nb_1',
      model: null,
      messages: [answer],
      activeRun: null,
      claudeCode: null,
      headId: 'm2',
      total: 1,
      cursor: 'm2',
      hasMore: false,
    } as ThreadView);
  };

  it('is in the answer’s menu, and asks Core about that run', async () => {
    seed();
    const result: SkillSightingResult = {
      outcome: 'proposed',
      reason: null,
      skill_id: 'skl_9',
      described_by: 'code',
    };
    mocked.post.mockResolvedValue(result);
    wrap(<MessageActions message={answer} threadId="thr_1" visible />);
    fireEvent.keyDown(screen.getByRole('button', { name: 'More actions' }), { key: 'Enter' });
    fireEvent.click(await screen.findByRole('menuitem', { name: /This worked well/ }));
    await waitFor(() => expect(mocked.post).toHaveBeenCalledWith('/runs/run_7/rating', { rating: 'good' }));
    await waitFor(() =>
      expect(useNotify.getState().toasts.map((t) => t.title)).toContain('A skill is waiting for your review'),
    );
  });

  it('is not offered on an answer with no run to rate', async () => {
    seed();
    // an answer with no run id has nothing to rate
    wrap(<MessageActions message={{ ...answer, runId: null } as MessageView} threadId="thr_1" visible />);
    fireEvent.keyDown(screen.getByRole('button', { name: 'More actions' }), { key: 'Enter' });
    await screen.findByRole('menuitem', { name: /Export this thread/ });
    expect(screen.queryByRole('menuitem', { name: /This worked well/ })).toBeNull();
  });

  it('says in words what came of it, for every outcome', () => {
    const w = (outcome: SkillSightingResult['outcome'], reason: SkillSightingResult['reason'] = null) =>
      workedWellWords({ outcome, reason, skill_id: null, described_by: null });
    expect(w('noted').title).toBe('Noted');
    expect(w('noted').body).toContain('twice');
    expect(w('proposed').title).toBe('A skill is waiting for your review');
    expect(w('linked').body).toContain('already has');
    expect(w('already').title).toBe('Already noted');
    expect(w('declined', 'no_steps').body).toContain('no tool that worked');
    expect(w('declined', 'no_notebook').body).toContain('outside a notebook');
    expect(w('declined', 'rejected_before').body).toContain('turned this kind of skill down');
    expect(w('declined', 'full').body).toContain('Remove one');
  });

  it('a refusal from Core is a warning with its own words, never a silent failure', async () => {
    mocked.post.mockRejectedValue(refusal('That run is not there', 'Open the thread it was in.'));
    await markWorkedWell('run_gone');
    const t = useNotify.getState().toasts[0];
    expect(t).toMatchObject({
      level: 'warn',
      title: 'That run is not there',
      body: 'Open the thread it was in.',
    });
  });
});
