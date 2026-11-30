/**
 * QU1 on the approval card: a first write shows one plain sentence and two buttons, Decline and Approve once.
 * The raw call, what to remember and the other requests waiting are folded, not removed: each opens in
 * place, and what is chosen inside a fold still decides what the buttons answer with. Escape is "Decide
 * later" and answers nothing. A critical request has no Remember fold at all.
 */
import { QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../src/app/protected', async (importOriginal) => {
  const real = await importOriginal<typeof import('../src/app/protected')>();
  return { ...real, useVisibilityCheck: () => true };
});
vi.mock('@tanstack/react-router', () => ({
  useNavigate: () => vi.fn(),
  Link: ({ children }: { children: ReactNode }) => <a href="#link">{children}</a>,
}));
vi.mock('../src/lib/api', async (importOriginal) => {
  const real = await importOriginal<typeof import('../src/lib/api')>();
  return {
    ...real,
    api: { get: vi.fn(), post: vi.fn(), put: vi.fn(), patch: vi.fn(), del: vi.fn() },
  };
});

import { ApprovalDialog } from '../src/approvals/ApprovalDialog';
import { api } from '../src/lib/api';
import { keys } from '../src/lib/data';
import { queryClient } from '../src/lib/query';
import type { PendingApproval } from '../src/lib/types';
import { useUi } from '../src/state/ui';

const get = vi.mocked(api.get);
const post = vi.mocked(api.post);

const write: PendingApproval = {
  id: 'apr_1',
  runId: 'run_1',
  threadId: 'thr_1',
  tool: 'fs_write',
  action: 'fs.write',
  resource: 'fs:/workspace/a.md',
  tier: 'gated',
  argsPreview: 'path: a.md',
  suggestions: ['fs:/workspace/a.md', 'fs:/workspace/**'],
  reason: 'The agent wants to write /workspace/a.md.',
};
const wrap = (ui: ReactNode) => render(<QueryClientProvider client={queryClient}>{ui}</QueryClientProvider>);
const apiShape = (a: PendingApproval) => ({
  id: a.id,
  run_id: a.runId,
  thread_id: a.threadId,
  tool: a.tool,
  action: a.action,
  resource: a.resource,
  tier: a.tier,
  args_preview: a.argsPreview,
  suggestions: a.suggestions,
  status: 'pending',
  created_at: '2026-11-30T00:00:00Z',
  expires_at: null,
});

beforeEach(() => {
  queryClient.clear();
  get.mockReset().mockResolvedValue([]);
  post.mockReset().mockResolvedValue({});
  useUi.setState({ approvalOpen: true, approvalFocus: 'apr_1', demo: false });
});
afterEach(cleanup);

/** The buttons a person can press to answer or to look further: names only. */
const buttonNames = () => screen.getAllByRole('button').map((b) => b.textContent?.trim() ?? '');

describe('the first view', () => {
  it('is one plain sentence and two buttons', () => {
    wrap(<ApprovalDialog approval={write} />);
    expect(screen.getByRole('heading', { name: 'Approve this action?' })).toBeInTheDocument();
    expect(screen.getByText('The agent wants to write /workspace/a.md.')).toBeInTheDocument();
    // The answers: one verb, Approve.
    expect(screen.getByRole('button', { name: 'Decline' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Approve once' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Allow/ })).toBeNull();
    // Nothing else is an answer: the rest of the buttons only open a fold or close the card.
    expect(buttonNames().filter((n) => !/Show the call|Remember this|^$/.test(n))).toEqual([
      'Decline',
      'Approve once',
    ]);
    // The raw call, the patterns, the scope and the expiry are not drawn yet.
    expect(screen.queryByText('fs_write')).toBeNull();
    expect(screen.queryByText('fs.write')).toBeNull();
    expect(screen.queryByText('path: a.md')).toBeNull();
    expect(screen.queryByRole('radio')).toBeNull();
    expect(screen.queryByText('Expires')).toBeNull();
  });

  it('keeps the answers on the protected layer and answers once', async () => {
    wrap(<ApprovalDialog approval={write} />);
    expect(screen.getByRole('button', { name: 'Approve once' })).toHaveAttribute('data-protected-action');
    expect(screen.getByRole('button', { name: 'Decline' })).toHaveAttribute('data-protected-action');
    fireEvent.click(screen.getByRole('button', { name: 'Approve once' }));
    await waitFor(() =>
      expect(post).toHaveBeenCalledWith('/approvals/apr_1', { decision: 'approve', scope: 'once' }),
    );
  });

  it('Escape is Decide later: the card closes and nothing is answered', () => {
    wrap(<ApprovalDialog approval={write} />);
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
    expect(useUi.getState().approvalOpen).toBe(false);
    expect(post).not.toHaveBeenCalled();
  });
});

describe('Show the call', () => {
  it('holds the thread, the tool, the action, the target and the raw arguments', () => {
    wrap(<ApprovalDialog approval={write} />);
    const fold = screen.getByRole('button', { name: 'Show the call' });
    expect(fold).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(fold);
    expect(fold).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByText('fs_write')).toBeInTheDocument();
    expect(screen.getByText('fs.write')).toBeInTheDocument();
    expect(screen.getByText('fs:/workspace/a.md')).toBeInTheDocument();
    expect(screen.getByText('path: a.md')).toBeInTheDocument();
    fireEvent.click(fold);
    expect(screen.queryByText('path: a.md')).toBeNull();
  });
});

describe('Remember this', () => {
  it('holds the patterns, the scope and the expiry, and what it chooses is what the buttons answer with', async () => {
    wrap(<ApprovalDialog approval={write} />);
    fireEvent.click(screen.getByRole('button', { name: 'Remember this' }));
    expect(screen.getByRole('radio', { name: /A pattern of my own/ })).toBeInTheDocument();
    expect(screen.getByText('Expires')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('radio', { name: 'In this thread' }));
    // Folding it away again keeps the choice, and the buttons say so.
    fireEvent.click(screen.getByRole('button', { name: 'Remember this' }));
    expect(screen.queryByRole('radio')).toBeNull();
    expect(screen.getByRole('button', { name: 'Decline and remember' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Approve and remember' }));
    await waitFor(() =>
      expect(post).toHaveBeenCalledWith('/approvals/apr_1', {
        decision: 'approve',
        scope: 'thread',
        pattern: 'fs:/workspace/a.md',
      }),
    );
  });
});

describe('the other requests waiting', () => {
  it('are counted in the header and listed behind a fold', () => {
    const other: PendingApproval = { ...write, id: 'apr_2', resource: 'fs:/workspace/b.md' };
    queryClient.setQueryData(keys.approvals, [write, other]);
    get.mockResolvedValue({ items: [write, other].map(apiShape) });
    wrap(<ApprovalDialog approval={write} />);
    expect(screen.getByText('2 waiting')).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Other requests waiting' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /Also waiting in this thread/ }));
    expect(screen.getByRole('region', { name: 'Other requests waiting' })).toHaveTextContent('b.md');
  });
});

describe('a critical request', () => {
  it('has no Remember fold, says it is never remembered, and keeps its two answers', () => {
    wrap(<ApprovalDialog approval={{ ...write, tier: 'critical', reason: 'The agent wants to run rm.' }} />);
    expect(screen.queryByRole('button', { name: 'Remember this' })).toBeNull();
    expect(screen.getByText(/Critical actions are never remembered/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Approve once' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Decline' })).toBeInTheDocument();
  });
});
