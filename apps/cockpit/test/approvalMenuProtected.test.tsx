/**
 * CX1a review: the approval card's menu rows are protected actions. The card's own check (app/protected.ts)
 * already pauses its answers while something covers a button marked data-protected-action; the menu's rows
 * carry the mark too, so an open menu is held to the same rule. This only tightens the check: a row that
 * is topmost passes, one that something covers pauses the answers.
 */
import { QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@tanstack/react-router', () => ({
  useNavigate: () => vi.fn(),
  Link: ({ children }: { children: ReactNode }) => <a href="#link">{children}</a>,
}));
vi.mock('../src/lib/api', async (importOriginal) => {
  const real = await importOriginal<typeof import('../src/lib/api')>();
  return {
    ...real,
    api: {
      get: vi.fn((path: string) =>
        Promise.resolve(path === '/permissions/preset' ? { preset: 'balanced' } : []),
      ),
      post: vi.fn(),
      put: vi.fn(),
      patch: vi.fn(),
      del: vi.fn(),
    },
  };
});

import { hiddenReason } from '../src/app/protected';
import { ApprovalDialog } from '../src/approvals/ApprovalDialog';
import { queryClient } from '../src/lib/query';
import type { PendingApproval } from '../src/lib/types';
import { useUi } from '../src/state/ui';

const approval: PendingApproval = {
  id: 'apr_1',
  runId: 'run_1',
  threadId: 'thr_1',
  tool: 'fs_write',
  action: 'fs.write',
  resource: 'fs:/workspace/a.md',
  tier: 'gated',
  argsPreview: 'path: a.md',
  suggestions: ['fs:/workspace/a.md'],
  reason: 'The agent wants to write a file.',
};

const realRect = Element.prototype.getBoundingClientRect;
beforeEach(() => {
  queryClient.clear();
  useUi.setState({ approvalOpen: true, approvalFocus: 'apr_1', demo: false });
});
afterEach(() => {
  Element.prototype.getBoundingClientRect = realRect;
});

/** jsdom has no layout: give the card a size and every marked control one, stacked down the card. */
function layout(card: HTMLElement) {
  const marked = [...card.querySelectorAll<HTMLElement>('[data-protected-action]')];
  Element.prototype.getBoundingClientRect = function (this: Element) {
    if (this === card) return new DOMRect(100, 100, 420, 360);
    const i = marked.indexOf(this as HTMLElement);
    return i < 0 ? new DOMRect(0, 0, 0, 0) : new DOMRect(110, 110 + i * 30, 200, 24);
  };
  return marked;
}

const env = (hit: (x: number, y: number) => Element | null) => ({
  innerWidth: 1200,
  innerHeight: 800,
  elementFromPoint: hit,
  getComputedStyle: () => ({ display: 'block', visibility: 'visible', opacity: '1' }) as never,
});

describe('the approval card’s menu', () => {
  it('marks every row it draws, and only then', async () => {
    render(
      <QueryClientProvider client={queryClient}>
        <ApprovalDialog approval={approval} />
      </QueryClientProvider>,
    );
    const card = document.querySelector<HTMLElement>('.ap-dialog.approval') as HTMLElement;
    expect(card.querySelectorAll('.omenu__item')).toHaveLength(0);
    fireEvent.contextMenu(card, { button: 2, clientX: 220, clientY: 180 });
    await screen.findAllByRole('menuitem');
    const rows = [...card.querySelectorAll<HTMLElement>('.omenu__item')];
    expect(rows.length).toBeGreaterThanOrEqual(3);
    for (const r of rows) expect(r, r.textContent ?? '').toHaveAttribute('data-protected-action');
    // The answer buttons keep their mark.
    expect(screen.getByRole('button', { name: 'Approve once' })).toHaveAttribute('data-protected-action');
  });

  it('is held to the same rule as the buttons: a row nothing covers passes, a covered one pauses', async () => {
    render(
      <QueryClientProvider client={queryClient}>
        <ApprovalDialog approval={approval} />
      </QueryClientProvider>,
    );
    const card = document.querySelector<HTMLElement>('.ap-dialog.approval') as HTMLElement;
    fireEvent.contextMenu(card, { button: 2, clientX: 220, clientY: 180 });
    await screen.findAllByRole('menuitem');
    const marked = layout(card);
    const rows = marked.filter((m) => m.classList.contains('omenu__item'));
    expect(rows.length).toBeGreaterThan(0);
    // Whatever is at a control's centre is the control itself: nothing covers anything.
    const topmost = (x: number, y: number) =>
      marked.find((m) => {
        const r = m.getBoundingClientRect();
        return x >= r.left && x <= r.right && y >= r.top && y <= r.bottom;
      }) ?? card;
    expect(hiddenReason(card, env(topmost))).toBeNull();
    // Something that is not the row sits over the last row: the card says it is covered.
    const stray = document.createElement('div');
    const last = rows.at(-1) as HTMLElement;
    const covered = (x: number, y: number) =>
      last.getBoundingClientRect().top <= y && y <= last.getBoundingClientRect().bottom
        ? stray
        : topmost(x, y);
    expect(hiddenReason(card, env(covered))).toBe('covered');
  });
});
