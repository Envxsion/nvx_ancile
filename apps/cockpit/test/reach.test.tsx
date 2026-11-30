/**
 * RP2b, the Cockpit half: the link card (the one-tap fix and its three answers), the folders list (a read only
 * folder says so in words, the mode can change, a folder can be unlinked or linked by its path), the wording
 * helpers, and quiet by default: no card and no words when nothing waits.
 */
import type { LinkedFolder, NotebookFolders, ReachOffer } from '@nvx/contracts/reach';
import { QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('../src/lib/api', async (importOriginal) => {
  const real = await importOriginal<typeof import('../src/lib/api')>();
  return { ...real, api: { get: vi.fn(), post: vi.fn(), put: vi.fn(), patch: vi.fn(), del: vi.fn() } };
});

import { api } from '../src/lib/api';
import { queryClient } from '../src/lib/query';
import { MODE_WORDS, offerQuestion } from '../src/lib/reach';
import { FoldersBody } from '../src/reach/FoldersView';
import { LinkCard, Offers } from '../src/reach/LinkCard';

const mocked = api as unknown as Record<'get' | 'post' | 'del', ReturnType<typeof vi.fn>>;
const wrap = (ui: ReactNode) => render(<QueryClientProvider client={queryClient}>{ui}</QueryClientProvider>);

const offer = (over: Partial<ReachOffer> = {}): ReachOffer => ({
  id: 'ofr_1',
  notebook_id: 'nb1',
  thread_id: null,
  path: 'C:/code/payments-api',
  label: 'payments-api',
  mode: 'read',
  origin: 'blocked',
  reason: 'A tool needed payments-api.',
  how: 'card',
  state: 'offered',
  created_at: '2026-11-23T09:00:00.000Z',
  ...over,
});
const link = (label: string, mode: 'read' | 'write'): LinkedFolder => ({
  id: `lnk_${label}`,
  notebook_id: 'nb1',
  path: `C:/code/${label}`,
  label,
  mode,
  origin: 'manual',
  created_at: '2026-11-23T09:00:00.000Z',
});
const data = (over: Partial<NotebookFolders> = {}): NotebookFolders => ({
  notebook_id: 'nb1',
  main: { path: 'C:/code/app', label: 'app' },
  linked: [],
  offers: [],
  scratch: null,
  ...over,
});

afterEach(() => {
  vi.clearAllMocks();
  queryClient.clear();
});

describe('the wording', () => {
  it('a blocked reach is the one-tap fix; other offers say why they are offered', () => {
    expect(offerQuestion(offer())).toEqual({
      title: "I can't reach payments-api yet. Link it?",
      detail: null,
    });
    expect(offerQuestion(offer({ mode: 'write' })).title).toBe(
      "I can't change files in payments-api yet. Link it for writing?",
    );
    expect(
      offerQuestion(offer({ origin: 'message', reason: 'You named payments-api in your message.' })),
    ).toEqual({
      title: 'Link payments-api?',
      detail: 'You named payments-api in your message.',
    });
    expect(MODE_WORDS).toEqual({ read: 'Read only', write: 'Read and write' });
  });
});

describe('the link card', () => {
  it('Link it, Read and write and Not now each answer once, with what they mean', async () => {
    const onAnswer = vi.fn().mockResolvedValue(undefined);
    render(<LinkCard offer={offer()} onAnswer={onAnswer} />);
    expect(screen.getByRole('group', { name: "I can't reach payments-api yet. Link it?" })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Link it' }));
    await waitFor(() =>
      expect(onAnswer).toHaveBeenLastCalledWith(expect.objectContaining({ id: 'ofr_1' }), 'yes', undefined),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Read and write' }));
    await waitFor(() => expect(onAnswer).toHaveBeenLastCalledWith(expect.anything(), 'yes', 'write'));
    fireEvent.click(screen.getByRole('button', { name: 'Not now' }));
    await waitFor(() => expect(onAnswer).toHaveBeenLastCalledWith(expect.anything(), 'no', undefined));
  });

  it('an offer that is already for writing has no second "Read and write" button, and the path is never shown', () => {
    render(<LinkCard offer={offer({ mode: 'write' })} onAnswer={vi.fn()} />);
    expect(screen.queryByRole('button', { name: 'Read and write' })).toBeNull();
    expect(screen.queryByText(/C:\/code/)).toBeNull();
  });

  it('quiet by default: no card and no words when nothing is waiting', async () => {
    mocked.get.mockResolvedValue(data());
    const { container } = wrap(<Offers notebookId="nb1" />);
    await waitFor(() => expect(mocked.get).toHaveBeenCalled());
    expect(container.textContent).toBe('');
  });

  it('shows every waiting card and answers through the API', async () => {
    mocked.get.mockResolvedValue(
      data({ offers: [offer(), offer({ id: 'ofr_2', label: 'billing', path: 'C:/code/billing' })] }),
    );
    mocked.post.mockResolvedValue({});
    wrap(<Offers notebookId="nb1" />);
    const yes = await screen.findAllByRole('button', { name: 'Link it' });
    expect(yes.length).toBe(2);
    fireEvent.click(yes[0] as HTMLElement);
    await waitFor(() =>
      expect(mocked.post).toHaveBeenCalledWith('/reach/offers/ofr_1/answer', { answer: 'yes' }),
    );
  });
});

describe('the folders list', () => {
  it('names the project folder and each linked folder with its mode in words', () => {
    render(
      <FoldersBody data={data({ linked: [link('payments-api', 'read'), link('shared-lib', 'write')] })} />,
    );
    expect(screen.getByText('app')).toBeTruthy();
    expect(screen.getByText('payments-api')).toBeTruthy();
    expect(screen.getByText('shared-lib')).toBeTruthy();
    expect(screen.getAllByText('Read only').length).toBeGreaterThan(0);
    expect(screen.getAllByRole('button', { name: 'Unlink' }).length).toBe(2);
  });

  it('with no project folder it says what to do', () => {
    render(<FoldersBody data={data({ main: null })} />);
    expect(screen.getByText(/No project folder yet/)).toBeTruthy();
  });

  it('links a folder by its path, then closes the field; a refused one keeps it open', async () => {
    const onLink = vi.fn().mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    render(<FoldersBody data={data()} onLink={onLink} />);
    expect(screen.queryByLabelText(/Folder to link/)).toBeNull(); // behind a button until asked for
    fireEvent.click(screen.getByRole('button', { name: 'Link another folder' }));
    const field = screen.getByLabelText(/Folder to link/);
    fireEvent.change(field, { target: { value: '  C:\\code\\payments-api ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Link folder' }));
    await waitFor(() => expect(onLink).toHaveBeenCalledWith('nb1', 'C:\\code\\payments-api', 'read'));
    expect(screen.queryByLabelText(/Folder to link/)).not.toBeNull(); // refused: the field stays
    fireEvent.click(screen.getByRole('button', { name: 'Link folder' }));
    await waitFor(() => expect(screen.queryByLabelText(/Folder to link/)).toBeNull());
  });

  it('says the thread has a scratch folder only when it has one', () => {
    const { rerender } = render(<FoldersBody data={data()} />);
    expect(screen.queryByText(/scratch folder/)).toBeNull();
    rerender(<FoldersBody data={data({ scratch: 'C:/workspace/scratch/thr_1' })} />);
    expect(screen.getByText(/scratch folder it can always write/)).toBeTruthy();
  });
});
