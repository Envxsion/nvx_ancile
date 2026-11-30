/**
 * B2: Beam results in the thread. A fused answer carries its members (Core writes them when the fusing turn
 * starts); under it one quiet line says how many answers it was made from, and opens to a row for each:
 * who, how long, what it cost, how it ended. A row opens to that answer, written out like every other answer,
 * with "Branch from this answer". A member that failed opens to why; one a spend cap stopped says so. An
 * older beam, with no members, shows nothing here.
 */
import * as Tooltip from '@radix-ui/react-tooltip';
import { QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../src/lib/api', async (importOriginal) => {
  const real = await importOriginal<typeof import('../src/lib/api')>();
  return { ...real, api: { get: vi.fn(), post: vi.fn(), put: vi.fn(), patch: vi.fn(), del: vi.fn() } };
});
vi.mock('@tanstack/react-router', async (importOriginal) => {
  const real = await importOriginal<typeof import('@tanstack/react-router')>();
  return {
    ...real,
    useNavigate: () => vi.fn(),
    Link: ({ children, to }: { children: ReactNode; to: string }) => <a href={to}>{children}</a>,
  };
});

import type { proai, ThreadPath, Message as WireMessage } from '@nvx/contracts';
import { installKeys } from '../src/keys/dispatch';
import { api } from '../src/lib/api';
import { queryClient } from '../src/lib/query';
import type { MessageView } from '../src/lib/types';
import { useUi } from '../src/state/ui';
import { beamMembersOf, beamSummary } from '../src/thread/BeamMembers';
import { Message } from '../src/thread/Message';

const mocked = api as unknown as Record<'get' | 'post' | 'put' | 'patch' | 'del', ReturnType<typeof vi.fn>>;
/** The calls that load one member's own message (other parts of a message ask for their own things). */
const memberLoads = () => mocked.get.mock.calls.filter(([url]) => String(url).includes('&exact=1&limit=1'));

const done = (
  id: string,
  label: string,
  over: Partial<proai.BeamResultMember> = {},
): proai.BeamResultMember => ({
  message_id: id,
  label,
  kind: 'model',
  model_id: 'anthropic/claude-sonnet',
  outcome: 'done',
  ms: 4200,
  cost_usd: 0.004,
  tool_calls: 0,
  ...over,
});

const failed = (id: string): proai.BeamResultMember =>
  done(id, 'C: Gemini Flash', {
    outcome: 'failed',
    ms: null,
    cost_usd: null,
    why: {
      code: 'provider.unavailable',
      title: 'Gemini Flash is unavailable',
      hint: 'Check Health for the provider status.',
    },
  });

const capped = (id: string): proai.BeamResultMember =>
  done(id, 'D: Opus', {
    outcome: 'failed',
    ms: null,
    cost_usd: null,
    capped: true,
    why: {
      code: 'budget.cap_stop',
      title: 'Opus reached the spend cap you set',
      hint: 'Raise the cap in Settings to go on now.',
    },
  });

const fused = (
  members: proai.BeamResultMember[] | undefined,
  over: Partial<MessageView> = {},
): MessageView => ({
  id: 'fused',
  parentId: 'q1',
  role: 'assistant',
  blocks: [],
  parts: [{ type: 'text', text: 'Paris, said two of them.' }],
  modelId: null,
  createdAt: new Date().toISOString(),
  status: 'complete',
  provenance: { beam: { beam_id: 'bm_1', role: 'fused', label: 'Fused', ...(members && { members }) } },
  ...over,
});

const show = (m: MessageView) =>
  render(
    <QueryClientProvider client={queryClient}>
      <Tooltip.Provider>
        <Message m={m} threadId="thr_1" selected={false} onSelect={() => {}} />
      </Tooltip.Provider>
    </QueryClientProvider>,
  );

/** The path call for one member: its own message, alone. */
const wire = (id: string, text: string, parts?: WireMessage['parts']): ThreadPath =>
  ({
    thread: {},
    head_id: id,
    messages: [
      {
        id,
        thread_id: 'thr_1',
        parent_id: 'q1',
        role: 'assistant',
        parts: parts ?? [{ type: 'text', text }],
        model_id: 'anthropic/claude-sonnet',
        requested_model_id: null,
        status: 'complete',
        edit_of_id: null,
        provenance: {},
        usage: null,
        run_id: null,
        trace_id: 't',
        created_at: '2026-11-22T04:00:00Z',
      },
    ],
    active_run: null,
    total: 2,
    start: 1,
    has_more: true,
  }) as unknown as ThreadPath;

let off: () => void;
beforeEach(() => {
  queryClient.clear();
  for (const f of Object.values(mocked)) f.mockReset();
  mocked.get.mockResolvedValue(null);
  mocked.post.mockResolvedValue({});
  mocked.patch.mockResolvedValue({});
  useUi.setState({ demo: false });
  off?.();
  off = installKeys();
});

describe('what the thread reads off a fused answer', () => {
  it('finds the members on a fused answer, and on nothing else', () => {
    const members = [done('a', 'A: Claude'), done('b', 'B: GPT')];
    expect(beamMembersOf({ beam: { beam_id: 'bm_1', role: 'fused', members } })).toHaveLength(2);
    expect(beamMembersOf({ beam: { beam_id: 'bm_1', role: 'candidate', members } })).toEqual([]);
    expect(beamMembersOf({ beam: { beam_id: 'bm_1', role: 'fused' } })).toEqual([]);
    expect(beamMembersOf({ beam: 'nonsense' })).toEqual([]);
    expect(beamMembersOf(undefined)).toEqual([]);
  });

  it('counts the answers it was made from and says what did not finish', () => {
    expect(beamSummary([done('a', 'A'), done('b', 'B')])).toBe('Fused from 2 answers');
    expect(beamSummary([done('a', 'A'), failed('c')])).toBe('Fused from 1 answer · 1 could not answer');
    expect(beamSummary([done('a', 'A'), done('b', 'B'), done('s', 'S', { outcome: 'stopped' })])).toBe(
      'Fused from 2 answers · 1 stopped',
    );
  });
});

describe('under the fused answer', () => {
  it('is one closed line, with the whole cost of the answers, until you open it', () => {
    show(fused([done('a', 'A: Claude'), done('b', 'B: GPT', { cost_usd: 0.002 }), failed('c')]));
    const bar = screen.getByRole('button', { name: /Fused from 2 answers · 1 could not answer/ });
    expect(bar).toHaveAttribute('aria-expanded', 'false');
    expect(bar).toHaveTextContent('$0.006');
    expect(screen.queryByText('A: Claude')).toBeNull();
    fireEvent.click(bar);
    expect(bar).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByText('A: Claude')).toBeInTheDocument();
    expect(screen.getByText('B: GPT')).toBeInTheDocument();
    // Each row: time and cost.
    expect(screen.getAllByText('4.2 s · $0.004')).toHaveLength(1);
    expect(screen.getByText('4.2 s · $0.002')).toBeInTheDocument();
    // Nothing is fetched until a row is opened.
    expect(memberLoads()).toHaveLength(0);
  });

  it('shows nothing for an older beam (no members), a plain answer, or a candidate', () => {
    const { container, rerender } = show(fused(undefined));
    expect(container.querySelector('.beamres')).toBeNull();
    rerender(
      <QueryClientProvider client={queryClient}>
        <Tooltip.Provider>
          <Message
            m={fused(undefined, { provenance: { beam: { beam_id: 'bm_1', role: 'candidate', label: 'A' } } })}
            threadId="thr_1"
            selected={false}
            onSelect={() => {}}
          />
        </Tooltip.Provider>
      </QueryClientProvider>,
    );
    expect(container.querySelector('.beamres')).toBeNull();
  });

  it('opens a member to its answer, loaded then and there from its own message', async () => {
    mocked.get.mockResolvedValue(wire('a', 'It is Paris.'));
    show(fused([done('a', 'A: Claude'), done('b', 'B: GPT')]));
    fireEvent.click(screen.getByRole('button', { name: /Fused from 2 answers/ }));
    fireEvent.click(screen.getByRole('button', { name: /A: Claude/ }));
    expect(await screen.findByText('It is Paris.')).toBeInTheDocument();
    expect(memberLoads()).toEqual([['/threads/thr_1/path?head=a&exact=1&limit=1']]);
  });

  it('Branch from this answer starts a branch at that member and nowhere else', async () => {
    mocked.get.mockResolvedValue(wire('b', 'Paris, I am sure.'));
    mocked.post.mockResolvedValue({
      id: 'brn_1',
      name: 'Branch 2',
      head_message_id: 'b',
      color: 'jade',
    });
    show(fused([done('a', 'A: Claude'), done('b', 'B: GPT')]));
    fireEvent.click(screen.getByRole('button', { name: /Fused from 2 answers/ }));
    fireEvent.click(screen.getByRole('button', { name: /B: GPT/ }));
    fireEvent.click(await screen.findByRole('button', { name: 'Branch from this answer' }));
    await waitFor(() => expect(mocked.post).toHaveBeenCalledWith('/messages/b/branch', {}));
    // The thread then opens at that member's answer.
    await waitFor(() => expect(mocked.patch).toHaveBeenCalledWith('/threads/thr_1', { active_head_id: 'b' }));
  });

  it('a member that failed opens to why, in Core words, with no answer to load or branch from', () => {
    show(fused([done('a', 'A: Claude'), failed('c')]));
    fireEvent.click(screen.getByRole('button', { name: /Fused from 1 answer · 1 could not answer/ }));
    const row = screen.getByRole('button', { name: /C: Gemini Flash/ });
    expect(row).toHaveTextContent('Could not answer');
    fireEvent.click(row);
    expect(screen.getByText('Gemini Flash is unavailable')).toBeInTheDocument();
    expect(screen.getByText('Check Health for the provider status.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Branch from this answer' })).toBeNull();
    expect(memberLoads()).toHaveLength(0);
  });

  it('a member you stopped keeps what it had written, and is not offered to branch from', async () => {
    mocked.get.mockResolvedValue(wire('s', 'Paris is the cap'));
    show(fused([done('a', 'A: Claude'), done('b', 'B: GPT'), done('s', 'C: Local', { outcome: 'stopped' })]));
    fireEvent.click(screen.getByRole('button', { name: /Fused from 2 answers · 1 stopped/ }));
    const row = screen.getByRole('button', { name: /C: Local/ });
    expect(row).toHaveTextContent('Stopped');
    fireEvent.click(row);
    expect(await screen.findByText(/This is what it had written/)).toBeInTheDocument();
    expect(await screen.findByText('Paris is the cap')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Branch from this answer' })).toBeNull();
  });

  it('a member a spend cap stopped says so, and that nothing was spent', () => {
    show(fused([done('a', 'A: Claude'), done('b', 'B: GPT'), capped('d')]));
    fireEvent.click(screen.getByRole('button', { name: /Fused from 2 answers · 1 could not answer/ }));
    const row = screen.getByRole('button', { name: /D: Opus/ });
    expect(row).toHaveTextContent('Stopped at your spend cap');
    fireEvent.click(row);
    expect(screen.getByText('Opus reached the spend cap you set')).toBeInTheDocument();
    expect(screen.getByText(/before any money was spent/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Branch from this answer' })).toBeNull();
  });

  it('a member that used tools shows them like every other answer, and counts them on its row', async () => {
    mocked.get.mockResolvedValue(
      wire('t', '', [
        { type: 'tool_call', call_id: 'c1', tool: 'fs_read', args: { path: 'notes.md' } },
        { type: 'tool_result', call_id: 'c1', ok: true, result: 'hello file' },
        { type: 'text', text: 'The note says hello.' },
      ]),
    );
    show(fused([done('a', 'A: Claude'), done('t', 'B: Local', { tool_calls: 1 })]));
    fireEvent.click(screen.getByRole('button', { name: /Fused from 2 answers/ }));
    const row = screen.getByRole('button', { name: /B: Local/ });
    expect(row).toHaveTextContent('1 tool call');
    fireEvent.click(row);
    expect(await screen.findByText('The note says hello.')).toBeInTheDocument();
    const li = row.closest('li') as HTMLElement;
    expect(within(li).getAllByText(/fs_read|notes\.md/).length).toBeGreaterThan(0);
  });

  it('says so when Core answered a member with another model, and when its answer has been deleted', async () => {
    const swapped = done('a', 'A: Claude', {
      model_id: 'openai/gpt-5',
      fell_back_from: 'anthropic/claude-sonnet',
    });
    mocked.get.mockResolvedValue({ ...wire('a', ''), messages: [] });
    show(fused([swapped, done('b', 'B: GPT')]));
    fireEvent.click(screen.getByRole('button', { name: /Fused from 2 answers/ }));
    fireEvent.click(screen.getByRole('button', { name: /A: Claude/ }));
    expect(await screen.findByText(/answered in place of/)).toBeInTheDocument();
    expect(await screen.findByText('This answer has been deleted.')).toBeInTheDocument();
  });

  it('a member that cannot be loaded says so and tries again on request', async () => {
    let tries = 0;
    mocked.get.mockImplementation(async (url: string) => {
      if (!String(url).includes('&exact=1&limit=1')) return null;
      if (tries++ === 0) throw new TypeError('offline');
      return wire('a', 'Back again.');
    });
    show(fused([done('a', 'A: Claude'), done('b', 'B: GPT')]));
    fireEvent.click(screen.getByRole('button', { name: /Fused from 2 answers/ }));
    fireEvent.click(screen.getByRole('button', { name: /A: Claude/ }));
    fireEvent.click(await screen.findByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('Back again.')).toBeInTheDocument();
  });
});
