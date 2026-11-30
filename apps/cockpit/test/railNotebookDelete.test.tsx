/**
 * CX1b follow-up: a notebook row in the sidebar has Delete notebook in its menu, and it is the notebook
 * page's flow: Undo first, after asking Core whether a run is going in the notebook.
 */
import * as Tooltip from '@radix-ui/react-tooltip';
import { QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const navigate = vi.fn();
vi.mock('@tanstack/react-router', () => ({
  useNavigate: () => navigate,
  useParams: () => ({}),
  useRouterState: () => '/',
  Link: ({ children, to, params: _p, ...rest }: { children: ReactNode; to: string; params?: object }) => (
    <a href={to} {...rest}>
      {children}
    </a>
  ),
}));
vi.mock('../src/lib/api', async (importOriginal) => {
  const real = await importOriginal<typeof import('../src/lib/api')>();
  return { ...real, api: { get: vi.fn(), post: vi.fn(), put: vi.fn(), patch: vi.fn(), del: vi.fn() } };
});

import { api } from '../src/lib/api';
import { queryClient } from '../src/lib/query';
import { DELETE_UNDO_MS, isHeld, resetHeldDeletes } from '../src/lib/undoDelete';
import { loadMenu } from '../src/menus/loader';
import { resetMenuGestures } from '../src/menus/useObjectMenu';
import { NotebookRow } from '../src/shell/Rail';
import { useNotify } from '../src/state/notify';

const mocked = api as unknown as Record<'get' | 'post' | 'del', ReturnType<typeof vi.fn>>;
const nb = { id: 'nbk_1', title: 'Pumps', sources: 2, pinned: false, color: 'chalk', icon: '' } as never;

const row = (active = false) =>
  render(
    <QueryClientProvider client={queryClient}>
      <Tooltip.Provider>
        <NotebookRow
          n={nb}
          active={active}
          cursor={false}
          roving
          onFocusRow={() => undefined}
          joined={false}
          top={null}
        />
      </Tooltip.Provider>
    </QueryClientProvider>,
  );

const chooseDelete = async () => {
  fireEvent.contextMenu(screen.getByRole('link', { name: /Pumps/ }), { button: 2, clientX: 5, clientY: 5 });
  fireEvent.click(await screen.findByRole('menuitem', { name: /^Delete notebook$/ }));
};

beforeAll(() => loadMenu());
beforeEach(() => {
  resetHeldDeletes();
  resetMenuGestures();
  navigate.mockReset();
  useNotify.setState({ toasts: [], history: [] });
  for (const f of Object.values(mocked)) f.mockReset();
  mocked.del.mockResolvedValue(undefined);
});
afterEach(() => {
  cleanup();
  resetHeldDeletes();
  queryClient.clear();
});

describe('Delete notebook in the sidebar', () => {
  it('deletes at once into Recently deleted with an Undo toast when no run is going, and leaves the notebook you were on', async () => {
    mocked.get.mockResolvedValue({ items: [] });
    row(true);
    await chooseDelete();
    await waitFor(() => expect(isHeld('notebook', 'nbk_1')).toBe(true));
    expect(mocked.get).toHaveBeenCalledWith('/notebooks/nbk_1/live-runs');
    // HI1: Core holds the delete, so it runs now and Undo restores it.
    await waitFor(() => expect(mocked.del).toHaveBeenCalledWith('/notebooks/nbk_1'));
    await waitFor(() =>
      expect(useNotify.getState().toasts.at(-1)).toMatchObject({
        title: 'Deleted Pumps',
        ttlMs: DELETE_UNDO_MS,
      }),
    );
    expect(navigate).toHaveBeenCalledWith({ to: '/' });
  });

  it('with a run going, deletes nothing and asks whether to stop it', async () => {
    mocked.get.mockResolvedValue({ items: [{ run_id: 'run_1', thread_id: 'thr_1', title: 'Pump curves' }] });
    row();
    await chooseDelete();
    expect(await screen.findByText('A thread in this notebook is answering')).toBeTruthy();
    expect(isHeld('notebook', 'nbk_1')).toBe(false);
    expect(mocked.del).not.toHaveBeenCalled();
    expect(navigate).not.toHaveBeenCalled();
  });
});
