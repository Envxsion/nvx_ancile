/**
 * A notebook's project folder, the Cockpit half: the wording helpers, the
 * dialog's states (empty, loading, refused with title and hint, outside
 * scope with "Allow this folder", the scope-limited, shared and private
 * notes, a very long path, a folder that is gone, Undo), the keyboard, and
 * the header line that shows only when the folder is not ready.
 */
import type { ProjectFolder, ProjectFolderView } from '@nvx/contracts/projectfolder';
import { QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../src/lib/api', async (importOriginal) => {
  const real = await importOriginal<typeof import('../src/lib/api')>();
  return { ...real, api: { get: vi.fn(), post: vi.fn(), put: vi.fn(), patch: vi.fn(), del: vi.fn() } };
});

import { useEditors } from '../src/editors/store';
import { ApiCallError, api } from '../src/lib/api';
import {
  allowedNames,
  changedTitle,
  emptyCopy,
  errorText,
  folderName,
  folderProblem,
  listOf,
  localVerdict,
  onProjectFolderChanged,
  PROJECT_FOLDER_KEYS,
  privateLine,
  removedTitle,
  samePath,
  scopeLimitedNote,
  sharedNote,
  splitMiddle,
} from '../src/lib/projectFolder';
import { queryClient } from '../src/lib/query';
import { PathText, ProjectFolderBody, ProjectFolderDialog } from '../src/projectfolder/ProjectFolderDialog';
import { ProjectFolderHint } from '../src/projectfolder/ProjectFolderHint';
import { useNotify } from '../src/state/notify';
import { useUi } from '../src/state/ui';

const mocked = api as unknown as Record<'get' | 'put' | 'del', ReturnType<typeof vi.fn>>;
const NB = 'nb1';
const wrap = (ui: ReactNode) => render(<QueryClientProvider client={queryClient}>{ui}</QueryClientProvider>);

const folder = (p: Partial<ProjectFolder> = {}): ProjectFolder => ({
  path: '/home/me/code/app',
  state: 'ready',
  reach: 'whole',
  allowed_inside: [],
  shared_with: [],
  git: null,
  set_at: '2026-10-22T10:00:00Z',
  ...p,
});

const recent = (path: string, exists = true) => ({
  path,
  label: folderName(path),
  source: 'recent' as const,
  exists,
});

function serve(view: ProjectFolderView, opts: { private?: boolean } = {}) {
  mocked.get.mockImplementation(async (path: string) => {
    if (path === `/notebooks/${NB}/folder`) return view;
    if (path === `/notebooks/${NB}/scope`) return { private: !!opts.private, scope: {} };
    throw new Error(`unexpected GET ${path}`);
  });
}

const refusal = (code: string, title: string, hint: string) =>
  new ApiCallError(code === 'project_folder.outside_scope' ? 409 : 422, {
    error: {
      code,
      title,
      hint,
      retryable: false,
      trace_id: 't1',
      attempts: [],
      context: { service: 'core' },
    },
  });

beforeEach(() => {
  useUi.setState({ demo: false });
  useNotify.setState({ toasts: [], history: [] });
  useEditors.setState({ open: null });
  queryClient.clear();
  mocked.get.mockReset();
  mocked.put.mockReset();
  mocked.del.mockReset();
});
afterEach(() => vi.useRealTimers());

describe('wording', () => {
  it('names a folder from either slash direction, and shows a drive root whole', () => {
    expect(folderName('/home/me/code/app')).toBe('app');
    expect(folderName('C:\\code\\my-app\\')).toBe('my-app');
    expect(folderName('C:\\')).toBe('C:\\');
    expect(folderName('/')).toBe('/');
    expect(samePath('C:\\code\\app', 'C:/code/app/')).toBe(true);
    expect(samePath('/a/b', '/a/c')).toBe(false);
  });

  it('says nothing while the folder is ready, and what to do otherwise', () => {
    expect(folderProblem('ready')).toBeNull();
    expect(folderProblem('missing')).toBe('The project folder is not there. Choose another folder.');
    expect(folderProblem('outside_scope')).toContain("Outside this notebook's allowed folders");
    for (const s of ['not_a_folder', 'unreadable', 'unreachable', 'excluded'] as const)
      expect(folderProblem(s)).toMatch(/\.$/);
    // Plain copy: no em dashes anywhere.
    for (const s of [
      'missing',
      'not_a_folder',
      'unreadable',
      'unreachable',
      'outside_scope',
      'excluded',
    ] as const)
      expect(folderProblem(s)).not.toContain('\u2014');
  });

  it('words the scope-limited note with the parts inside the folder', () => {
    const f = folder({
      reach: 'limited',
      allowed_inside: ['/home/me/code/app/src', '/home/me/code/app/docs'],
    });
    expect(allowedNames(f.path, f.allowed_inside)).toEqual(['src', 'docs']);
    expect(scopeLimitedNote(f)).toBe(
      'This notebook allows only src and docs inside it, so that is all the lab and file tools can reach.',
    );
    expect(scopeLimitedNote(folder())).toBeNull();
    expect(listOf(['a', 'b', 'c'])).toBe('a, b and c');
  });

  it('words the shared note', () => {
    expect(sharedNote([])).toBeNull();
    expect(sharedNote([{ id: 'n2', title: 'Garden notes' }])).toBe('Also used by Garden notes.');
    expect(
      sharedNote([
        { id: 'n2', title: 'A' },
        { id: 'n3', title: 'B' },
      ]),
    ).toBe('Also used by A and B.');
  });

  it('titles the Undo toast and keeps a full stop from doubling', () => {
    expect(changedTitle('/home/me/code/app')).toBe('Project folder is now app');
    expect(removedTitle).toBe('Project folder removed');
    expect(errorText({ title: 'That folder does not exist.', hint: 'Check the path.' })).toEqual({
      title: 'That folder does not exist.',
      hint: 'Check the path.',
    });
    expect(errorText({ title: "This didn't reach Core", hint: 'x' }).title).toBe("This didn't reach Core.");
  });

  it('keeps the last folder of a long path whole and cuts the head', () => {
    expect(splitMiddle('/home/me/code/app')).toEqual({ head: '/home/me/code/', tail: 'app' });
    const long = `/${'x'.repeat(300)}`;
    const s = splitMiddle(long);
    expect(s.head + s.tail).toBe(long);
    expect(s.tail.length).toBeLessThanOrEqual(24);
    expect(s.head.length).toBeGreaterThan(250);
  });

  it('tells a path that cannot work, and a folder known to be gone, before Core is asked', () => {
    expect(localVerdict('', [])).toBeNull();
    expect(localVerdict('/home/me/app', [])).toBeNull();
    expect(localVerdict('~/code/app', [])).toBeNull();
    expect(localVerdict('C:\\code\\app', [])).toBeNull();
    expect(localVerdict('\\\\server\\share\\app', [])).toBeNull();
    expect(localVerdict('app', [])?.kind).toBe('bad');
    expect(localVerdict('/gone', [recent('/gone', false)])?.text).toContain('Not found');
  });

  it('refreshes the query on project_folder.changed', () => {
    const spy = vi.spyOn(queryClient, 'invalidateQueries');
    onProjectFolderChanged({ notebook_id: NB });
    expect(spy).toHaveBeenCalledWith({ queryKey: PROJECT_FOLDER_KEYS.notebook(NB) });
    spy.mockRestore();
  });
});

describe('the dialog', () => {
  const body = (extra: Partial<Parameters<typeof ProjectFolderBody>[0]> = {}) => {
    const onDone = vi.fn();
    const onCancel = vi.fn();
    wrap(<ProjectFolderBody notebookId={NB} onDone={onDone} onCancel={onCancel} {...extra} />);
    return { onDone, onCancel };
  };

  it('shows the empty copy and no Remove button when there is no folder', async () => {
    serve({ folder: null, recent: [] });
    body();
    expect(await screen.findByText(emptyCopy)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Remove folder' })).toBeNull();
    expect((screen.getByRole('button', { name: 'Use this folder' }) as HTMLButtonElement).disabled).toBe(
      true,
    );
  });

  it('shows "Checking the folder" while it loads, and Use waits', () => {
    mocked.get.mockImplementation(() => new Promise(() => undefined));
    body();
    expect(screen.getByRole('status', { name: 'Checking the folder' })).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Use this folder' }) as HTMLButtonElement).disabled).toBe(
      true,
    );
  });

  it("shows Core's title and hint under the input and stays open", async () => {
    serve({ folder: null, recent: [] });
    mocked.put.mockRejectedValue(
      refusal(
        'project_folder.not_found',
        'That folder does not exist.',
        'Check the path, or reconnect the drive it is on.',
      ),
    );
    const { onDone } = body();
    const input = await screen.findByLabelText('Folder');
    fireEvent.change(input, { target: { value: '/nowhere' } });
    fireEvent.click(screen.getByRole('button', { name: 'Use this folder' }));
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('That folder does not exist.');
    expect(alert.textContent).toContain('Check the path, or reconnect the drive it is on.');
    expect(alert.textContent).not.toContain('..');
    expect(screen.queryByRole('button', { name: 'Allow this folder' })).toBeNull();
    expect(onDone).not.toHaveBeenCalled();
  });

  it('offers "Allow this folder" for outside scope, and sends allow_in_scope', async () => {
    serve({ folder: null, recent: [] });
    mocked.put
      .mockRejectedValueOnce(
        refusal(
          'project_folder.outside_scope',
          "That folder is outside this notebook's allowed folders.",
          'Allow this folder, or choose one inside them.',
        ),
      )
      .mockResolvedValueOnce({ folder: folder({ path: '/work/other' }), recent: [] });
    const { onDone } = body();
    fireEvent.change(await screen.findByLabelText('Folder'), { target: { value: '/work/other' } });
    fireEvent.click(screen.getByRole('button', { name: 'Use this folder' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Allow this folder' }));
    await waitFor(() => expect(onDone).toHaveBeenCalled());
    expect(mocked.put).toHaveBeenLastCalledWith(`/notebooks/${NB}/folder`, {
      path: '/work/other',
      allow_in_scope: true,
    });
  });

  it('says what the scope leaves out, who shares the folder, and the private line', async () => {
    serve(
      {
        folder: folder({
          reach: 'limited',
          allowed_inside: ['/home/me/code/app/src', '/home/me/code/app/docs'],
          shared_with: [{ id: 'n2', title: 'Garden notes' }],
        }),
        recent: [],
      },
      { private: true },
    );
    body();
    expect(await screen.findByText(/allows only src and docs inside it/)).toBeTruthy();
    expect(screen.getByText('Also used by Garden notes.')).toBeTruthy();
    await waitFor(() => expect(screen.getByText(privateLine)).toBeTruthy());
    expect(screen.getByRole('button', { name: 'Remove folder' })).toBeTruthy();
  });

  it('keeps a notebook that is not private free of the private line', async () => {
    serve({ folder: folder(), recent: [] });
    body();
    await screen.findByRole('button', { name: 'Remove folder' });
    await waitFor(() => expect(mocked.get).toHaveBeenCalledWith(`/notebooks/${NB}/scope`));
    expect(screen.queryByText(privateLine)).toBeNull();
  });

  it('says what is wrong with a folder that is not ready', async () => {
    serve({ folder: folder({ state: 'missing' }), recent: [] });
    body();
    expect(await screen.findByText('The project folder is not there. Choose another folder.')).toBeTruthy();
  });

  it('lists up to 8 recent folders, and greys one that is gone', async () => {
    const many = Array.from({ length: 11 }, (_, i) => recent(`/r/f${i}`, i !== 2));
    serve({ folder: null, recent: many });
    body();
    const group = await screen.findByRole('radiogroup', { name: 'Recent folders' });
    const radios = within(group).getAllByRole('radio');
    expect(radios).toHaveLength(8);
    const gone = radios[2] as HTMLElement;
    expect(gone.getAttribute('aria-disabled')).toBe('true');
    expect(within(gone).getByText('Not found')).toBeTruthy();
    fireEvent.click(gone);
    expect((screen.getByLabelText('Or another folder') as HTMLInputElement).value).toBe('');
  });

  it('fills the input from a recent folder and moves with the arrow keys, skipping a gone one', async () => {
    serve({ folder: null, recent: [recent('/r/a'), recent('/r/b', false), recent('/r/c')] });
    body();
    const group = await screen.findByRole('radiogroup', { name: 'Recent folders' });
    const input = screen.getByLabelText('Or another folder') as HTMLInputElement;
    const radios = within(group).getAllByRole('radio');
    fireEvent.click(radios[0] as HTMLElement);
    expect(input.value).toBe('/r/a');
    expect(radios[0]?.getAttribute('aria-checked')).toBe('true');
    fireEvent.keyDown(radios[0] as HTMLElement, { key: 'ArrowDown' });
    expect(input.value).toBe('/r/c');
    fireEvent.keyDown(radios[2] as HTMLElement, { key: 'ArrowUp' });
    expect(input.value).toBe('/r/a');
  });

  it('keeps a 300 character path inside its box and gives the full path to the title and screen readers', () => {
    const long = `/${'x'.repeat(300)}`;
    render(<PathText path={long} />);
    const el = screen.getByLabelText(long);
    expect(el.getAttribute('title')).toBe(long);
    expect(el.className).toContain('pf-path');
    // The two halves together are the path; the box cuts the head.
    expect(el.textContent).toBe(long);
  });

  it('uses the folder on Enter in the input, and says it with an Undo that puts the old one back', async () => {
    serve({ folder: folder({ path: '/old/place' }), recent: [] });
    mocked.put.mockResolvedValue({ folder: folder({ path: '/home/me/code/app' }), recent: [] });
    const { onDone } = body();
    const input = (await screen.findByLabelText('Folder')) as HTMLInputElement;
    expect(input.value).toBe('/old/place');
    fireEvent.change(input, { target: { value: '/home/me/code/app' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    await waitFor(() => expect(onDone).toHaveBeenCalled());
    expect(mocked.put).toHaveBeenCalledWith(`/notebooks/${NB}/folder`, { path: '/home/me/code/app' });
    const toast = useNotify.getState().toasts.at(-1);
    expect(toast?.title).toBe('Project folder is now app');
    expect(toast?.undo).toBeTypeOf('function');
    mocked.put.mockResolvedValue({ folder: folder({ path: '/old/place' }), recent: [] });
    await act(async () => toast?.undo?.());
    expect(mocked.put).toHaveBeenLastCalledWith(`/notebooks/${NB}/folder`, { path: '/old/place' });
  });

  it('undoes a first folder by removing it', async () => {
    serve({ folder: null, recent: [] });
    mocked.put.mockResolvedValue({ folder: folder(), recent: [] });
    mocked.del.mockResolvedValue(undefined);
    const { onDone } = body();
    const input = await screen.findByLabelText('Folder');
    fireEvent.change(input, { target: { value: '/home/me/code/app' } });
    fireEvent.click(screen.getByRole('button', { name: 'Use this folder' }));
    await waitFor(() => expect(onDone).toHaveBeenCalled());
    await act(async () => useNotify.getState().toasts.at(-1)?.undo?.());
    expect(mocked.del).toHaveBeenCalledWith(`/notebooks/${NB}/folder`);
  });

  it('removes the folder and offers to put it back', async () => {
    serve({ folder: folder(), recent: [] });
    mocked.del.mockResolvedValue(undefined);
    const { onDone } = body();
    fireEvent.click(await screen.findByRole('button', { name: 'Remove folder' }));
    await waitFor(() => expect(onDone).toHaveBeenCalled());
    expect(mocked.del).toHaveBeenCalledWith(`/notebooks/${NB}/folder`);
    const toast = useNotify.getState().toasts.at(-1);
    expect(toast?.title).toBe('Project folder removed');
    mocked.put.mockResolvedValue({ folder: folder(), recent: [] });
    await act(async () => toast?.undo?.());
    expect(mocked.put).toHaveBeenLastCalledWith(`/notebooks/${NB}/folder`, { path: '/home/me/code/app' });
  });

  it('saves nothing on Cancel', async () => {
    serve({ folder: null, recent: [] });
    const { onCancel } = body();
    fireEvent.click(await screen.findByRole('button', { name: 'Cancel' }));
    expect(onCancel).toHaveBeenCalled();
    expect(mocked.put).not.toHaveBeenCalled();
  });

  it('shows the verdict inline once typing has stopped, and keeps Use off for a path that cannot work', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    serve({ folder: null, recent: [] });
    body();
    const input = await screen.findByLabelText('Folder');
    fireEvent.change(input, { target: { value: 'app' } });
    expect(screen.queryByText(/Use the full path/)).toBeNull();
    await act(async () => {
      vi.advanceTimersByTime(450);
    });
    expect(screen.getByText(/Use the full path/)).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Use this folder' }) as HTMLButtonElement).disabled).toBe(
      true,
    );
  });

  it('closes on Esc without saving, in the dialog shell', async () => {
    serve({ folder: null, recent: [] });
    const onClose = vi.fn();
    wrap(<ProjectFolderDialog notebookId={NB} onClose={onClose} />);
    const input = await screen.findByLabelText('Folder');
    fireEvent.keyDown(input, { key: 'Escape' });
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(mocked.put).not.toHaveBeenCalled();
  });

  it('has a titled dialog', async () => {
    serve({ folder: null, recent: [] });
    wrap(<ProjectFolderDialog notebookId={NB} onClose={() => undefined} />);
    expect(await screen.findByRole('dialog', { name: 'Project folder' })).toBeTruthy();
  });
});

describe('the header line', () => {
  it('shows nothing while there is no folder or it is ready', async () => {
    serve({ folder: null, recent: [] });
    const { container, unmount } = wrap(<ProjectFolderHint notebookId={NB} />);
    await waitFor(() => expect(mocked.get).toHaveBeenCalled());
    expect(container.textContent).toBe('');
    unmount();
    queryClient.clear();
    serve({ folder: folder(), recent: [] });
    const again = wrap(<ProjectFolderHint notebookId={NB} />);
    await waitFor(() => expect(mocked.get).toHaveBeenCalled());
    expect(again.container.textContent).toBe('');
  });

  it('says so once, with Choose folder, when the folder is not there', async () => {
    serve({ folder: folder({ state: 'missing' }), recent: [] });
    wrap(<ProjectFolderHint notebookId={NB} />);
    expect(await screen.findByText('The project folder is not there. Choose another folder.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Choose folder' }));
    expect(useEditors.getState().open).toEqual({ kind: 'project-folder', notebookId: NB });
  });

  it("says it for a folder outside the notebook's allowed folders", async () => {
    serve({ folder: folder({ state: 'outside_scope' }), recent: [] });
    wrap(<ProjectFolderHint notebookId={NB} />);
    expect(await screen.findByText(/Outside this notebook's allowed folders/)).toBeTruthy();
  });
});
