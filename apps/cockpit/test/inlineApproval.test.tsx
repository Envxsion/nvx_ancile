/**
 * 30 Nov: a thread waiting for approval led with the call's escaped JSON, said "waiting" about five times around
 * one button, and made the person open a dialog that hid the thread to answer. Now the thread says it once:
 * the approval card's own sentence with Decline and Approve once beside it (the same answers the agents board
 * uses), the raw call behind "Show the call" as on the card, and the live line under the answer says "Waiting for
 * your decision" with the time. "Review the request" still opens the full card, and a critical request or one
 * with a need-to-know choice is answered only there.
 */
import * as Tooltip from '@radix-ui/react-tooltip';
import { QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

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

import { installKeys } from '../src/keys/dispatch';
import { api } from '../src/lib/api';
import { queryClient } from '../src/lib/query';
import { useRuns } from '../src/lib/run';
import type { MessageView } from '../src/lib/types';
import { useUi } from '../src/state/ui';
import { Message } from '../src/thread/Message';

const mocked = api as unknown as Record<'get' | 'post' | 'put' | 'patch' | 'del', ReturnType<typeof vi.fn>>;

/** The wire shape of a pending approval, as GET /approvals sends it. */
const wire = (over: Record<string, unknown> = {}) => ({
  id: 'apr_1',
  run_id: 'run_1',
  thread_id: 'thr_1',
  tool: 'fs_write',
  action: 'fs.write',
  resource: 'fs:/workspace/team/launch-actions.md',
  tier: 'gated',
  args_preview: { path: 'team/launch-actions.md', content: '# Actions\n- Send the brief\n' },
  suggestions: ['fs:/workspace/team/launch-actions.md'],
  status: 'pending',
  created_at: '2026-11-30T00:00:00Z',
  expires_at: null,
  ...over,
});

const waitingMessage = (): MessageView => ({
  id: 'm1',
  parentId: 'q1',
  role: 'assistant',
  blocks: [],
  parts: [
    { type: 'text', text: 'I will save the actions.' },
    {
      type: 'tool_call',
      call_id: 'c1',
      tool: 'fs_write',
      args: { path: 'team/launch-actions.md', content: '# Actions\n- Send the brief\n' },
    },
  ],
  modelId: 'anthropic/claude-sonnet',
  createdAt: new Date().toISOString(),
  status: 'streaming',
});

/** Only what a person reads: a screen reader's own names (sr-only) are not drawn. */
const visibleText = (el: HTMLElement) => {
  const copy = el.cloneNode(true) as HTMLElement;
  for (const hidden of copy.querySelectorAll('.sr-only')) hidden.remove();
  return copy.textContent ?? '';
};

function show(
  items: Record<string, unknown>[],
  asks: Record<string, string> = { c1: 'apr_1' },
  approvalId: string | null = 'apr_1',
) {
  mocked.get.mockImplementation((url: string) =>
    Promise.resolve({ items: String(url).startsWith('/approvals') ? items : [] }),
  );
  const m = waitingMessage();
  useRuns.setState({ turns: {} });
  return render(
    <QueryClientProvider client={queryClient}>
      <Tooltip.Provider>
        <Message
          m={m}
          threadId="thr_1"
          selected={false}
          onSelect={() => {}}
          waiting
          approvals={asks}
          approvalId={approvalId}
        />
      </Tooltip.Provider>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  installKeys();
  mocked.get.mockReset();
  mocked.post.mockReset();
  mocked.post.mockResolvedValue({ status: 'approved' });
  queryClient.clear();
  useUi.setState({ approvalOpen: false, approvalFocus: null, demo: false });
});
afterEach(() => cleanup());

describe('a run waiting on a request, in the thread', () => {
  it("shows the approval card's own sentence with Decline and Approve once", async () => {
    show([wire()]);
    expect(
      await screen.findByText('The agent wants to write to team/launch-actions.md.'),
    ).toBeInTheDocument();
    const card = screen.getByRole('group', { name: 'A request for your approval' });
    expect(card).toContainElement(screen.getByRole('button', { name: 'Decline' }));
    expect(card).toContainElement(screen.getByRole('button', { name: 'Approve once' }));
    // The old banner is gone.
    expect(screen.queryByText(/Paused until you decide/)).toBeNull();
  });

  it('leads with no raw call: the step is folded, and the call is behind "Show the call"', async () => {
    const { container } = show([wire()]);
    await screen.findByText('The agent wants to write to team/launch-actions.md.');
    expect(container.querySelector('details.tool-step')).not.toHaveAttribute('open');
    const text = visibleText(container);
    expect(text).not.toContain('\\n');
    expect(text).not.toContain('"content"');
    expect(container.querySelector('.approval__preview')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Show the call' }));
    // The same pieces as the card: tool, action and target, then the arguments as lines to read.
    const facts = container.querySelector('.approval__facts');
    expect(facts?.textContent).toContain('fs_write');
    expect(facts?.textContent).toContain('fs.write');
    expect(facts?.textContent).toContain('fs:/workspace/team/launch-actions.md');
    expect(container.querySelector('.approval__preview')?.textContent).toContain(
      'path: team/launch-actions.md',
    );
  });

  it('says "waiting" once, in the live line with its clock', async () => {
    const { container } = show([wire()]);
    await screen.findByText('The agent wants to write to team/launch-actions.md.');
    expect(visibleText(container).match(/waiting/gi)).toHaveLength(1);
    expect(container.querySelector('.live-foot__phase')?.textContent).toBe('Waiting for your decision');
  });

  it('Approve once answers just this once, through the thread’s own route', async () => {
    show([wire()]);
    fireEvent.click(await screen.findByRole('button', { name: 'Approve once' }));
    await waitFor(() =>
      expect(mocked.post).toHaveBeenCalledWith('/approvals/apr_1', { decision: 'approve', scope: 'once' }),
    );
    // Never remembered from here: no pattern, no "similar", no grant.
    expect(JSON.stringify(mocked.post.mock.calls)).not.toMatch(/similar|pattern|always/);
  });

  it('Decline answers the same way', async () => {
    show([wire()]);
    fireEvent.click(await screen.findByRole('button', { name: 'Decline' }));
    await waitFor(() =>
      expect(mocked.post).toHaveBeenCalledWith('/approvals/apr_1', { decision: 'deny', scope: 'once' }),
    );
  });

  it('"Review the request" still opens the full card for that request', async () => {
    show([wire()]);
    fireEvent.click(await screen.findByRole('button', { name: 'Review the request' }));
    expect(useUi.getState()).toMatchObject({ approvalOpen: true, approvalFocus: 'apr_1' });
  });

  it('with several waiting, the card answers the latest and the link says how many', async () => {
    show(
      [wire(), wire({ id: 'apr_2', resource: 'fs:/workspace/team/b.md' })],
      { c1: 'apr_1', c2: 'apr_2' },
      'apr_2',
    );
    expect(await screen.findByText('The agent wants to write to team/b.md.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Review 2 requests' }));
    expect(useUi.getState().approvalFocus).toBe('apr_2');
  });

  it('a critical request is read and answered only in the full card', async () => {
    show([wire({ tier: 'critical' })]);
    expect(
      await screen.findByText(/The agent wants to write to team\/launch-actions.md\./),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Decline' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Approve once' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Review the request' }));
    expect(useUi.getState().approvalFocus).toBe('apr_1');
  });

  it('a request with a need-to-know choice is answered only in the full card', async () => {
    show([wire({ need_to_know: { kinds: ['names'], action: 'ask' } })]);
    await screen.findByRole('button', { name: 'Review the request' });
    expect(screen.queryByRole('button', { name: 'Approve once' })).toBeNull();
  });

  it('before the list of requests arrives, it still gives a way to the card', async () => {
    mocked.get.mockImplementation(() => new Promise(() => undefined));
    render(
      <QueryClientProvider client={queryClient}>
        <Tooltip.Provider>
          <Message
            m={waitingMessage()}
            threadId="thr_1"
            selected={false}
            onSelect={() => {}}
            waiting
            approvals={{ c1: 'apr_1' }}
            approvalId="apr_1"
          />
        </Tooltip.Provider>
      </QueryClientProvider>,
    );
    expect(screen.getByText('The agent needs your approval to go on.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Review the request' })).toBeInTheDocument();
    // A request Core has not described yet cannot be approved blind.
    expect(screen.queryByRole('button', { name: 'Approve once' })).toBeNull();
  });
});

describe('the same protection as the card', () => {
  const realRect = Element.prototype.getBoundingClientRect;
  const realCheck = (Element.prototype as { checkVisibility?: unknown }).checkVisibility;
  beforeEach(() => vi.useFakeTimers({ shouldAdvanceTime: true }));
  afterEach(() => {
    vi.useRealTimers();
    Element.prototype.getBoundingClientRect = realRect;
    (Element.prototype as { checkVisibility?: unknown }).checkVisibility = realCheck;
    delete (document as { elementFromPoint?: unknown }).elementFromPoint;
  });

  it('marks its answers, and pauses them while something covers them', async () => {
    show([wire()]);
    const approve = (await screen.findByRole('button', { name: 'Approve once' })) as HTMLButtonElement;
    const decline = screen.getByRole('button', { name: 'Decline' }) as HTMLButtonElement;
    expect(approve).toHaveAttribute('data-protected-action');
    expect(decline).toHaveAttribute('data-protected-action');
    // Lay out the card where it sits in the thread, with a transparent cover over all of it.
    (Element.prototype as { checkVisibility?: () => boolean }).checkVisibility = () => true;
    Element.prototype.getBoundingClientRect = function (this: Element) {
      if (this.matches('.approval-inline')) return new DOMRect(40, 300, 520, 110);
      if (this === approve) return new DOMRect(60, 360, 96, 28);
      if (this === decline) return new DOMRect(60 + 104, 360, 66, 28);
      return new DOMRect(0, 0, 0, 0);
    };
    const glass = document.createElement('div');
    (document as { elementFromPoint?: unknown }).elementFromPoint = () => glass;
    act(() => void vi.advanceTimersByTime(1200));
    expect(approve.disabled).toBe(true);
    expect(screen.getByRole('alert')).toHaveTextContent(/Something is covering this request/);
    fireEvent.click(approve);
    expect(mocked.post).not.toHaveBeenCalled();
    // The cover goes: the answers come back, and nothing is said.
    (document as { elementFromPoint?: unknown }).elementFromPoint = (x: number, y: number) =>
      x >= 60 && x <= 156 && y >= 360 && y <= 388 ? approve : decline;
    act(() => void vi.advanceTimersByTime(1200));
    expect(approve.disabled).toBe(false);
    expect(screen.queryByRole('alert')).toBeNull();
  });
});
