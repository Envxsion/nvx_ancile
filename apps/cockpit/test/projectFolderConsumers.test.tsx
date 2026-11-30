/**
 * Where a notebook's project folder meets Claude Code in the Cockpit: a new
 * Claude Code thread from the notebook starts with the folder chosen, and a
 * thread whose own folder went away is offered the project folder in one click.
 */
import type { ProjectFolderView } from '@nvx/contracts/projectfolder';
import { QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const navigate = vi.fn();
vi.mock('@tanstack/react-router', async (importOriginal) => {
  const real = await importOriginal<typeof import('@tanstack/react-router')>();
  return { ...real, useNavigate: () => navigate };
});
vi.mock('../src/lib/api', async (importOriginal) => {
  const real = await importOriginal<typeof import('../src/lib/api')>();
  return { ...real, api: { get: vi.fn(), post: vi.fn(), put: vi.fn(), patch: vi.fn(), del: vi.fn() } };
});

import { FolderMissingNotice } from '../src/claudecode/FolderMissing';
import { NewClaudeCodeThread } from '../src/claudecode/NewThread';
import { api } from '../src/lib/api';
import { keys } from '../src/lib/data';
import { queryClient } from '../src/lib/query';
import { useUi } from '../src/state/ui';

const mocked = api as unknown as Record<'get' | 'post', ReturnType<typeof vi.fn>>;
const wrap = (ui: ReactNode) => render(<QueryClientProvider client={queryClient}>{ui}</QueryClientProvider>);

const view = (state: 'ready' | 'missing', path = '/home/me/code/app'): ProjectFolderView => ({
  folder: { path, state, reach: 'whole', allowed_inside: [], shared_with: [], git: null, set_at: 'x' },
  recent: [],
});

function serve(v: ProjectFolderView) {
  mocked.get.mockImplementation(async (path: string) => {
    if (path === '/notebooks/nb1/folder') return v;
    if (path === '/claude-code/projects') return [];
    return [];
  });
}

beforeEach(() => {
  useUi.setState({ demo: false });
  queryClient.clear();
  mocked.get.mockReset();
  mocked.post.mockReset();
  navigate.mockReset();
});

describe('New Claude Code thread', () => {
  it("starts with the notebook's project folder chosen", async () => {
    serve(view('ready'));
    wrap(<NewClaudeCodeThread notebookId="nb1" cwd={null} onClose={() => undefined} />);
    await waitFor(() =>
      expect((screen.getByPlaceholderText('/home/you/projects/app') as HTMLInputElement).value).toBe(
        '/home/me/code/app',
      ),
    );
  });

  it('leaves the field empty when the project folder is not ready', async () => {
    serve(view('missing'));
    wrap(<NewClaudeCodeThread notebookId="nb1" cwd={null} onClose={() => undefined} />);
    await waitFor(() => expect(mocked.get).toHaveBeenCalledWith('/notebooks/nb1/folder'));
    expect((screen.getByPlaceholderText('/home/you/projects/app') as HTMLInputElement).value).toBe('');
  });

  it('keeps a folder it was opened with', async () => {
    serve(view('ready'));
    wrap(<NewClaudeCodeThread notebookId="nb1" cwd="/elsewhere" onClose={() => undefined} />);
    expect((screen.getByPlaceholderText('/home/you/projects/app') as HTMLInputElement).value).toBe(
      '/elsewhere',
    );
    await new Promise((r) => setTimeout(r, 20));
    expect((screen.getByPlaceholderText('/home/you/projects/app') as HTMLInputElement).value).toBe(
      '/elsewhere',
    );
  });
});

describe('a Claude Code thread whose folder went away', () => {
  const seedThread = () =>
    queryClient.setQueryData(keys.threads, {
      pages: [{ items: [{ id: 't1', notebookId: 'nb1' }], next: null }],
      pageParams: [null],
    });

  it('offers the project folder in one click', async () => {
    serve(view('ready'));
    seedThread();
    mocked.post.mockResolvedValue({ cwd: '/home/me/code/app', no_files: false });
    wrap(<FolderMissingNotice threadId="t1" cwd="/old/place" retry={null} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Point to app' }));
    await waitFor(() =>
      expect(mocked.post).toHaveBeenCalledWith('/claude-code/threads/t1/folder', {
        cwd: '/home/me/code/app',
      }),
    );
  });

  it('offers nothing extra when the notebook has no ready project folder', async () => {
    serve(view('missing'));
    seedThread();
    wrap(<FolderMissingNotice threadId="t1" cwd="/old/place" retry={null} />);
    await waitFor(() => expect(mocked.get).toHaveBeenCalledWith('/notebooks/nb1/folder'));
    expect(screen.queryByRole('button', { name: /^Point to (?!new folder)/ })).toBeNull();
    expect(screen.getByRole('button', { name: 'Point to new folder' })).toBeTruthy();
  });
});
