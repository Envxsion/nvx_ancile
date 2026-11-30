/**
 * R1: the approval card says what "Approve similar" covers before you approve, and the choice sends only
 * `similar: true` (Core works the pattern out again from the real call; the card never sends one). Nothing
 * is offered when Core offers nothing (Manual, critical, a call that never generalises). The card says which
 * scope decided the tier when it is not the setting for everywhere.
 */
import type { Approval } from '@nvx/contracts';
import { QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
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
    api: {
      get: vi.fn().mockResolvedValue([]),
      post: vi.fn().mockResolvedValue({}),
      put: vi.fn(),
      patch: vi.fn(),
      del: vi.fn(),
    },
  };
});

import { ApprovalDialog } from '../src/approvals/ApprovalDialog';
import { api } from '../src/lib/api';
import { toPendingApproval } from '../src/lib/mappers';
import { queryClient } from '../src/lib/query';
import { useUi } from '../src/state/ui';

const wire = (over: Partial<Approval> = {}): Approval => ({
  id: 'apr_1',
  run_id: 'run_1',
  thread_id: 'thr_1',
  tool: 'Bash',
  action: 'shell.exec',
  resource: 'shell:pnpm test --filter core',
  tier: 'gated',
  args_preview: 'command: pnpm test --filter core',
  suggestions: ['shell:pnpm test --filter core', 'shell:pnpm *'],
  status: 'pending',
  created_at: '2026-11-12T00:00:00Z',
  expires_at: null,
  ...over,
});

const offer = {
  action_pattern: 'shell.exec',
  resource_pattern: 'shell:pnpm test*',
  covers: 'Running pnpm test, with any options',
  scope: 'thread' as const,
  tier: 'balanced' as const,
  tier_reason: 'Balanced, the setting for everywhere',
};

const wrap = (ui: ReactNode) => render(<QueryClientProvider client={queryClient}>{ui}</QueryClientProvider>);

beforeEach(() => {
  queryClient.clear();
  vi.mocked(api.post).mockClear();
  useUi.setState({ approvalOpen: true, approvalFocus: 'apr_1', demo: false });
});

describe('Approve similar on the approval card', () => {
  it('says what it covers, and sends only similar: true', async () => {
    wrap(
      <ApprovalDialog
        approval={toPendingApproval(
          wire({
            autonomy: {
              tier: 'balanced',
              scope: 'global',
              target_id: null,
              reason: 'Balanced, the setting for everywhere',
            },
            similar: offer,
          }),
        )}
      />,
    );
    // Balanced: the offer is behind Remember this, not in the first view.
    expect(screen.queryByRole('button', { name: /Approve similar/ })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Remember this' }));
    expect(
      screen.getByText(/Approve similar covers: Running pnpm test, with any options, in this thread/),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Approve similar in this thread' }));
    await waitFor(() => expect(api.post).toHaveBeenCalled());
    expect(api.post).toHaveBeenCalledWith('/approvals/apr_1', { decision: 'approve', similar: true });
  });

  it('offers nothing when Core offers nothing', () => {
    wrap(
      <ApprovalDialog
        approval={toPendingApproval(
          wire({
            autonomy: {
              tier: 'manual',
              scope: 'thread',
              target_id: 'thr_1',
              reason: 'Manual, set for this thread',
            },
            similar: null,
          }),
        )}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Remember this' }));
    expect(screen.queryByRole('button', { name: /Approve similar/ })).toBeNull();
    expect(screen.queryByText(/Approve similar covers/)).toBeNull();
  });

  it('names the scope that decided the tier only when it is narrower than everywhere', () => {
    const narrow = toPendingApproval(
      wire({
        autonomy: {
          tier: 'auto',
          scope: 'notebook',
          target_id: 'nbk_1',
          reason: 'Auto, set for this notebook',
        },
      }),
    );
    expect(narrow.reason).toMatch(/Auto, set for this notebook\.$/);
    const wide = toPendingApproval(
      wire({
        autonomy: {
          tier: 'balanced',
          scope: 'global',
          target_id: null,
          reason: 'Balanced, the setting for everywhere',
        },
      }),
    );
    expect(wide.reason).not.toMatch(/setting for everywhere/);
  });
});
