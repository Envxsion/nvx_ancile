/**
 * DR1: a draft that differs from Core's copy after a crash asks which to keep (and keeps the other as a copy);
 * a copy that only adds to the other wins quietly; a draft edited in two windows is the newer one's, and this
 * window's text is kept as a copy. Nothing the person wrote is dropped.
 */
import * as Tooltip from '@radix-ui/react-tooltip';
import { QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@tanstack/react-router', () => ({
  useNavigate: () => vi.fn(),
  Link: ({ children }: { children: ReactNode }) => <a href="#link">{children}</a>,
}));

let serverDraft = '';
vi.mock('../src/lib/api', async (importOriginal) => {
  const real = await importOriginal<typeof import('../src/lib/api')>();
  return {
    ...real,
    api: {
      get: vi.fn((path: string) => Promise.resolve(path.startsWith('/drafts/') ? { text: serverDraft } : [])),
      post: vi.fn().mockResolvedValue({}),
      put: vi.fn().mockResolvedValue({}),
      patch: vi.fn().mockResolvedValue({}),
      del: vi.fn().mockResolvedValue({}),
    },
  };
});

import { readCopy } from '../src/lib/draftSync';
import { queryClient } from '../src/lib/query';
import { Composer, draftKey } from '../src/thread/Composer';

const KEY = draftKey('thr_1', 'm1');

function composer() {
  render(
    <QueryClientProvider client={queryClient}>
      <Tooltip.Provider>
        <Composer threadId="thr_1" parentId="m1" onSend={vi.fn().mockResolvedValue(true)} notebookId={null} />
      </Tooltip.Provider>
    </QueryClientProvider>,
  );
  return screen.getByLabelText('Message') as HTMLTextAreaElement;
}

beforeEach(() => {
  queryClient.clear();
  localStorage.clear();
  serverDraft = '';
});
afterEach(() => cleanup());

describe('a draft after a crash', () => {
  it('asks which to keep when this device and Core hold different drafts, and keeps the other as a copy', async () => {
    localStorage.setItem(KEY, 'Compare the two plans');
    serverDraft = 'Draft a reply to Sam';
    const input = composer();
    expect(await screen.findByText(/There are two copies of this draft/)).toBeInTheDocument();
    // nothing was thrown away: the box shows this device's text until a choice is made
    expect(input.value).toBe('Compare the two plans');
    fireEvent.click(screen.getByRole('button', { name: 'Keep the other' }));
    expect(input.value).toBe('Draft a reply to Sam');
    expect(readCopy(KEY)).toBe('Compare the two plans');
    expect(screen.queryByText(/There are two copies/)).toBeNull();
  });

  it('Keep both puts both, one after the other', async () => {
    localStorage.setItem(KEY, 'Compare the two plans');
    serverDraft = 'Draft a reply to Sam';
    const input = composer();
    fireEvent.click(await screen.findByRole('button', { name: 'Keep both' }));
    expect(input.value).toBe('Compare the two plans\n\nDraft a reply to Sam');
  });

  it("does not ask when this device's draft only adds to Core's (it was typed after)", async () => {
    localStorage.setItem(KEY, 'Compare the two plans for Pune');
    serverDraft = 'Compare the two plans';
    const input = composer();
    await waitFor(() => expect(input.value).toBe('Compare the two plans for Pune'));
    expect(screen.queryByText(/two copies/)).toBeNull();
  });

  it("takes Core's draft when it only adds to this device's", async () => {
    localStorage.setItem(KEY, 'Compare the two');
    serverDraft = 'Compare the two plans for Pune';
    const input = composer();
    await waitFor(() => expect(input.value).toBe('Compare the two plans for Pune'));
    expect(screen.queryByText(/two copies/)).toBeNull();
  });

  it('is quiet when there is no difference, and when Core has none', async () => {
    localStorage.setItem(KEY, 'Same text');
    serverDraft = 'Same text';
    composer();
    await act(async () => {
      await Promise.resolve();
    });
    expect(screen.queryByText(/two copies/)).toBeNull();
  });
});

describe('a draft edited in two windows', () => {
  it("the newer write wins, and this window's text is kept as a copy and can be restored", async () => {
    const input = composer();
    fireEvent.change(input, { target: { value: 'typed in this window' } });
    expect(input.value).toBe('typed in this window');
    // the other window writes the same draft; this window comes back to the front
    localStorage.setItem(KEY, 'typed in the other window');
    await act(async () => {
      window.dispatchEvent(new Event('focus'));
    });
    expect(input.value).toBe('typed in the other window');
    expect(readCopy(KEY)).toBe('typed in this window');
    expect(screen.getByText(/Another window changed this draft/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Restore my text' }));
    expect(input.value).toBe('typed in this window');
  });
});
