/**
 * AV1: when a question is not the plain first one (the call changed after an
 * earlier answer, the earlier answer ran out, an earlier try of the same call
 * ran), Core says so in the approval itself. The dialog shows Core's words
 * under the request and says nothing when there is nothing to say.
 */
import type { Approval } from '@nvx/contracts';
import { QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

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
    api: { get: vi.fn().mockResolvedValue([]), post: vi.fn(), put: vi.fn(), patch: vi.fn(), del: vi.fn() },
  };
});

import { ApprovalDialog } from '../src/approvals/ApprovalDialog';
import { toPendingApproval } from '../src/lib/mappers';
import { queryClient } from '../src/lib/query';
import { useUi } from '../src/state/ui';

const wire = (over: Partial<Approval> = {}): Approval => ({
  id: 'apr_1',
  run_id: 'run_1',
  thread_id: 'thr_1',
  tool: 'fs_write',
  action: 'fs.write',
  resource: 'fs:/workspace/a.md',
  tier: 'gated',
  args_preview: 'path: a.md',
  suggestions: ['fs:/workspace/a.md'],
  status: 'pending',
  created_at: '2026-10-22T00:00:00Z',
  expires_at: null,
  ...over,
});

const wrap = (ui: ReactNode) => render(<QueryClientProvider client={queryClient}>{ui}</QueryClientProvider>);

beforeEach(() => {
  queryClient.clear();
  useUi.setState({ approvalOpen: true, approvalFocus: 'apr_1', demo: false });
});

describe('the note on an approval', () => {
  it('reaches the dialog as Core wrote it', () => {
    const text =
      'Your earlier answer ran out before this could run. An approval lasts an hour. Approve it again to run it.';
    const pending = toPendingApproval(wire({ note: { kind: 'lapsed', text } }));
    expect(pending.note).toBe(text);
    wrap(<ApprovalDialog approval={pending} />);
    expect(screen.getByText(text)).toBeInTheDocument();
    // It is part of what the dialog describes, so a screen reader reads it with the request.
    expect(screen.getByRole('dialog')).toHaveAttribute('aria-describedby', 'approval-desc approval-note');
  });

  it('is absent when there is nothing to say', () => {
    for (const note of [undefined, null]) {
      const pending = toPendingApproval(wire({ note }));
      expect(pending).not.toHaveProperty('note');
    }
    wrap(<ApprovalDialog approval={toPendingApproval(wire())} />);
    expect(document.getElementById('approval-note')).toBeNull();
    expect(screen.getByRole('dialog')).toHaveAttribute('aria-describedby', 'approval-desc');
  });
});
