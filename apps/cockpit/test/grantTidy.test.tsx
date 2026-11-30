/**
 * G3 (Free): saved permissions unused for 60 days fade in Settings → Privacy and permissions, with one
 * "Tidy" that names them, removes them through Core and offers Undo; and "What would this have allowed"
 * replays a permission before it is saved, in plain sentences, with a warning first for anything you
 * declined and a note that it matches on the action and the place only.
 */
import type { Grant, ReplayGrantResult } from '@nvx/contracts';
import * as Tooltip from '@radix-ui/react-tooltip';
import { QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@tanstack/react-router', async () => ({
  useNavigate: () => () => undefined,
  useSearch: () => ({}),
  Link: ({ children }: { children: ReactNode }) => <a href="#link">{children}</a>,
}));
vi.mock('../src/lib/api', async (importOriginal) => {
  const real = await importOriginal<typeof import('../src/lib/api')>();
  return { ...real, api: { get: vi.fn(), post: vi.fn(), put: vi.fn(), patch: vi.fn(), del: vi.fn() } };
});

import { GrantReplay, replayLines } from '../src/approvals/GrantReplay';
import { fadingGrants, TidyGrants } from '../src/approvals/TidyGrants';
import { api } from '../src/lib/api';
import { queryClient } from '../src/lib/query';
import { LiveGrants } from '../src/routes/admin/live';
import { useNotify } from '../src/state/notify';

const mocked = api as unknown as Record<'get' | 'post', ReturnType<typeof vi.fn>>;
const DAY = 86_400_000;
const ago = (days: number) => new Date(Date.now() - days * DAY).toISOString();

const grant = (p: Partial<Grant> & Pick<Grant, 'id'>): Grant =>
  ({
    principal: 'agent:default',
    action_pattern: 'fs.write',
    resource_pattern: `fs:/workspace/${p.id}/**`,
    effect: 'allow',
    scope: 'always',
    scope_ref: null,
    expires_at: null,
    uses: 0,
    last_used_at: null,
    created_at: ago(1),
    revoked_at: null,
    created_from_approval_id: null,
    ...p,
  }) as Grant;

const stale = grant({ id: 'stale', created_at: ago(90) });
const staler = grant({ id: 'staler', created_at: ago(200) });
const lately = grant({ id: 'lately', created_at: ago(300), uses: 5, last_used_at: ago(2) });
const never = grant({ id: 'never', effect: 'deny', created_at: ago(500) });
const untracked = grant({ id: 'untracked', created_at: ago(500), uses: 9, last_used_at: null });
const all = [lately, never, stale, untracked, staler];

const wrap = (ui: ReactNode) =>
  render(
    <QueryClientProvider client={queryClient}>
      <Tooltip.Provider>{ui}</Tooltip.Provider>
    </QueryClientProvider>,
  );

beforeEach(() => {
  mocked.get.mockReset();
  mocked.post.mockReset();
});
afterEach(() => queryClient.clear());

describe('fading', () => {
  it('offers only allowing permissions that are tracked and idle for 60 days, oldest first', () => {
    expect(fadingGrants(all).map((f) => f.grant.id)).toEqual(['staler', 'stale']);
  });

  it('fades the rows in the list and says for how long', async () => {
    mocked.get.mockResolvedValue({ items: all });
    wrap(<LiveGrants />);
    const row = (await screen.findByText('fs:/workspace/stale/**')).closest('tr') as HTMLElement;
    expect(row.getAttribute('data-fading')).toBe('true');
    expect(row.textContent).toContain('Unused for 90 days');
    const used = screen.getByText('fs:/workspace/lately/**').closest('tr') as HTMLElement;
    expect(used.getAttribute('data-fading')).toBeNull();
    // A "never" rule and one whose use was not tracked do not fade, however old.
    for (const id of ['never', 'untracked'])
      expect(
        screen.getByText(`fs:/workspace/${id}/**`).closest('tr')?.getAttribute('data-fading'),
      ).toBeNull();
  });

  it('shows no Tidy button when nothing has faded', async () => {
    mocked.get.mockResolvedValue({ items: [lately, never] });
    wrap(<LiveGrants />);
    await screen.findByText('fs:/workspace/lately/**');
    expect(screen.queryByRole('button', { name: /Tidy/ })).toBeNull();
  });
});

describe('Tidy', () => {
  it('names what it will remove, asks Core for exactly those, and offers Undo', async () => {
    mocked.get.mockResolvedValue({ items: all });
    mocked.post.mockResolvedValue({ revoked: ['staler', 'stale'], skipped: [], restore_until: ago(-1) });
    wrap(<LiveGrants />);
    fireEvent.click(await screen.findByRole('button', { name: 'Tidy 2 unused' }));
    expect(await screen.findByText('Remove 2 unused permissions?')).toBeTruthy();
    expect(screen.getByText(/ask again before any of them/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Remove 2 permissions' }));
    await waitFor(() =>
      expect(mocked.post).toHaveBeenCalledWith('/grants/tidy', { ids: ['staler', 'stale'] }),
    );
    const toast = await waitFor(() => {
      const t = useNotify.getState().toasts.find((i) => i.title === 'Removed 2 unused permissions');
      expect(t).toBeTruthy();
      return t;
    });
    // Undo puts exactly those back.
    mocked.post.mockResolvedValue({ restored: ['staler', 'stale'], too_late: [] });
    toast?.undo?.();
    await waitFor(() =>
      expect(mocked.post).toHaveBeenLastCalledWith('/grants/tidy/undo', { ids: ['staler', 'stale'] }),
    );
  });

  it('says so when the list changed and nothing was left to tidy', async () => {
    mocked.post.mockResolvedValue({
      revoked: [],
      skipped: [{ id: 'stale', reason: 'not_fading' }],
      restore_until: ago(-1),
    });
    wrap(<TidyGrants fading={fadingGrants([stale])} />);
    fireEvent.click(screen.getByRole('button', { name: 'Tidy 1 unused' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Remove permission' }));
    await waitFor(() =>
      expect(useNotify.getState().toasts.some((i) => i.title === 'Nothing to tidy')).toBe(true),
    );
  });
});

describe('What would this have allowed', () => {
  const result = (
    over: Partial<ReplayGrantResult['counts']> = {},
    rest: Partial<ReplayGrantResult> = {},
  ): ReplayGrantResult => ({
    window_days: 30,
    from: ago(30),
    total: 40,
    examined: 40,
    sampled: false,
    basis: 'action_and_resource',
    matched: 12,
    counts: {
      already_allowed: 0,
      would_have_allowed: 0,
      you_declined: 0,
      unanswered: 0,
      still_refused: 0,
      still_asks: 0,
      ...over,
    },
    examples: [],
    ...rest,
  });

  it('puts what you declined first, and says floors stay', () => {
    const lines = replayLines(
      result({ would_have_allowed: 4, you_declined: 1, still_refused: 2, still_asks: 1, already_allowed: 3 }),
    );
    expect(lines[0]).toEqual({
      text: '1 request you declined. This would now allow it.',
      tone: 'warn',
    });
    expect(lines.map((l) => l.text)).toEqual(
      expect.arrayContaining([
        '4 requests you approved by hand. This would have saved asking.',
        '2 refused by a policy or a safety floor. Those stay refused.',
        '1 critical. Critical actions always ask.',
      ]),
    );
  });

  it('says "about" when the log was sampled', () => {
    expect(replayLines(result({ would_have_allowed: 500 }, { sampled: true }))[0]?.text).toBe(
      'About 500 requests you approved by hand. This would have saved asking.',
    );
  });

  it('asks Core on the pattern, then shows the answer and what it cannot see', async () => {
    mocked.post.mockResolvedValue(
      result(
        { would_have_allowed: 2 },
        {
          matched: 2,
          examples: [
            { action: 'fs.write', resource: 'fs:/workspace/docs/a.md', outcome: 'approved', count: 2 },
          ],
        },
      ),
    );
    wrap(<GrantReplay action="fs.write" pattern="fs:/workspace/docs/**" scope="always" />);
    fireEvent.click(screen.getByRole('button', { name: 'What would this have allowed?' }));
    await waitFor(() =>
      expect(mocked.post).toHaveBeenCalledWith('/grants/replay', {
        action_pattern: 'fs.write',
        resource_pattern: 'fs:/workspace/docs/**',
        scope: 'always',
      }),
    );
    expect(await screen.findByText(/Over the last 30 days/)).toBeTruthy();
    expect(screen.getByText(/2 requests you approved by hand/)).toBeTruthy();
    expect(screen.getByText('fs:/workspace/docs/a.md')).toBeTruthy();
    // It is honest about what it compared.
    expect(screen.getByText(/Matched on the action and where it acted/)).toBeTruthy();
    expect(screen.getByText(/fingerprint of a request's details/)).toBeTruthy();
  });

  it('says plainly when nothing matched', async () => {
    mocked.post.mockResolvedValue(result({}, { matched: 0 }));
    wrap(<GrantReplay action="fs.write" pattern="fs:/workspace/docs/**" scope="thread" threadId="thr_1" />);
    fireEvent.click(screen.getByRole('button', { name: 'What would this have allowed?' }));
    expect(await screen.findByText(/Nothing matched this/)).toBeTruthy();
    expect(mocked.post).toHaveBeenCalledWith(
      '/grants/replay',
      expect.objectContaining({ scope: 'thread', thread_id: 'thr_1' }),
    );
  });
});
