/**
 * ------------------------------------------------------------------
 *  Title    |  The arbiter's first consumers
 *  Ref      |  UR2 · notify/Toaster.tsx, thread/RunAttentionNotice.tsx,
 *           |  thread/Composer.tsx, shell/AttentionSegment.tsx
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  A toast waits behind a safety claim; the composer's
 *           |  running edge gives way to an approval and comes back;
 *           |  "3 agents working" merges into one line in the bar; the
 *           |  run notice claims "waiting on you" and looks as it did.
 * ------------------------------------------------------------------
 */

import * as Tooltip from '@radix-ui/react-tooltip';
import { QueryClientProvider } from '@tanstack/react-query';
import { act, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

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
      put: vi.fn().mockResolvedValue({}),
      patch: vi.fn().mockResolvedValue({}),
      del: vi.fn().mockResolvedValue({}),
    },
  };
});

import { keys } from '../src/lib/data';
import { queryClient } from '../src/lib/query';
import type { ThreadView } from '../src/lib/types';
import { Toaster } from '../src/notify/Toaster';
import { arbiter, claim, release, setCurrentView } from '../src/runtime/attention';
import { AttentionSegment } from '../src/shell/AttentionSegment';
import { notify, useNotify } from '../src/state/notify';
import { useUi } from '../src/state/ui';
import { Composer } from '../src/thread/Composer';
import { RunAttentionNotice } from '../src/thread/RunAttentionNotice';
import { preloadLazyHosts } from '../src/ui/lazyHost';

beforeAll(() => preloadLazyHosts());

beforeEach(() => {
  setCurrentView('main');
  arbiter.reset();
});
afterEach(() => {
  arbiter.reset();
  useNotify.setState({ toasts: [], history: [] });
});

const gate = () => claim({ id: 'gate', class: 'safety', kind: 'glow', view: 'main', how: 'the gate' });

describe('toasts', () => {
  it('show as they always did when nothing else holds the view', async () => {
    render(<Toaster />);
    act(() => {
      notify({ level: 'success', title: 'Saved' });
    });
    expect(await screen.findByText('Saved')).toBeInTheDocument();
    expect(arbiter.ledger().some((e) => e.text === 'Saved' && e.state === 'granted')).toBe(true);
  });

  it('wait behind a safety claim and appear when it is answered', async () => {
    render(<Toaster />);
    gate();
    act(() => {
      notify({ level: 'error', title: 'The export failed', body: 'Try again.' });
    });
    expect(screen.queryByText('The export failed')).toBeNull();
    expect(arbiter.ledger().find((e) => e.text === 'The export failed')?.state).toBe('waiting');
    act(() => release('gate'));
    expect(await screen.findByText('The export failed')).toBeInTheDocument();
  });

  it('gather a plain note into the centre while something holds the view', () => {
    render(<Toaster />);
    gate();
    act(() => {
      notify({ level: 'info', title: 'Copied' });
    });
    expect(screen.queryByText('Copied')).toBeNull();
    // Gone from the stack, and still kept in the centre.
    expect(useNotify.getState().toasts).toHaveLength(0);
    expect(useNotify.getState().history.some((h) => h.title === 'Copied')).toBe(true);
  });

  it('always show a choice you can take back, and an approval, beside a safety claim', async () => {
    render(<Toaster />);
    gate();
    act(() => {
      notify({ level: 'success', title: 'Setting changed', undo: () => undefined });
      notify({ level: 'info', title: 'Approve: push 3 commits?', category: 'approvals' });
    });
    expect(await screen.findByText('Setting changed')).toBeInTheDocument();
    expect(await screen.findByText('Approve: push 3 commits?')).toBeInTheDocument();
  });
});

describe('the composer’s running edge', () => {
  const thread = {
    id: 'thr_1',
    title: 'Pumps',
    notebookId: null,
    model: null,
    messages: [],
    activeRun: null,
    claudeCode: null,
    effort: null,
    headId: null,
    total: 0,
    cursor: null,
    hasMore: false,
  } as unknown as ThreadView;

  const draw = (busy: boolean) =>
    render(
      <QueryClientProvider client={queryClient}>
        <Tooltip.Provider>
          <Composer threadId="thr_1" parentId={null} busy={busy} onSend={vi.fn()} />
        </Tooltip.Provider>
      </QueryClientProvider>,
    );
  const edge = () => document.querySelector('.composer')?.hasAttribute('data-working');

  beforeEach(() => {
    queryClient.clear();
    queryClient.setQueryData(keys.thread('thr_1'), thread);
    queryClient.setQueryData(keys.models, []);
    useUi.setState({ demo: false });
  });

  it('shows while an answer is written, claiming live work', async () => {
    draw(true);
    await screen.findByRole('textbox');
    expect(edge()).toBe(true);
    expect(
      arbiter.ledger().some((e) => e.class === 'live' && e.kind === 'glow' && e.state === 'granted'),
    ).toBe(true);
  });

  it('is not there when nothing is being written', async () => {
    draw(false);
    await screen.findByRole('textbox');
    expect(edge()).toBe(false);
  });

  it('gives way to an approval waiting, and comes back when it is answered', async () => {
    draw(true);
    await screen.findByRole('textbox');
    expect(edge()).toBe(true);
    act(() => {
      gate();
    });
    expect(edge()).toBe(false);
    act(() => release('gate'));
    expect(edge()).toBe(true);
  });
});

describe('the bar’s agent line', () => {
  it('merges "3 agents working" from every claim, in one line', () => {
    render(<AttentionSegment />);
    expect(screen.queryByRole('status')).toBeNull();
    act(() => {
      for (const [id, count] of [
        ['mark-working', 2],
        ['flow-agent', 1],
      ] as const)
        claim({
          id,
          class: 'live',
          kind: 'motion',
          view: 'main',
          mergeKey: 'agents',
          count,
          text: 'agent working',
          plural: 'agents working',
        });
    });
    expect(screen.getByRole('status')).toHaveTextContent('3 agents working');
    act(() => release('flow-agent'));
    expect(screen.getByRole('status')).toHaveTextContent('2 agents working');
    act(() => release('mark-working'));
    expect(screen.queryByRole('status')).toBeNull();
  });
});

describe('the run notice', () => {
  const stalled = { run_id: 'run_1', state: 'stalled', idle_s: 120 } as unknown as ThreadView['attention'];

  it('claims "waiting on you", keeps its look, and is not hidden behind a safety claim', () => {
    gate();
    const { container } = render(<RunAttentionNotice attention={stalled} />);
    expect(screen.getByText(/quiet for/)).toBeInTheDocument();
    expect(container.querySelector('.cc-notice')).toHaveAttribute('data-attention', 'granted');
    const entry = arbiter.ledger().find((e) => e.id === 'run-attention:run_1');
    expect(entry).toMatchObject({ class: 'waiting', kind: 'badge', state: 'granted' });
  });

  it('lets go of its claim when the run is no longer quiet', () => {
    const { rerender } = render(<RunAttentionNotice attention={stalled} />);
    expect(arbiter.grantOf('run-attention:run_1')).toBeDefined();
    rerender(<RunAttentionNotice attention={null} />);
    expect(arbiter.grantOf('run-attention:run_1')).toBeUndefined();
  });
});
