/**
 * PF1: in a private notebook's scope editor, each tool server away from this computer has a switch
 * that allows it for that notebook; servers on this computer are not listed; the summary line names
 * the allowed ones.
 */
import type { PrivateMcpView } from '@nvx/contracts';
import { QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../src/lib/api', async (importOriginal) => {
  const real = await importOriginal<typeof import('../src/lib/api')>();
  return { ...real, api: { get: vi.fn(), post: vi.fn(), put: vi.fn(), patch: vi.fn(), del: vi.fn() } };
});

import { api } from '../src/lib/api';
import { queryClient } from '../src/lib/query';
import { allowedWords, PrivateToolServers } from '../src/scopes/PrivateToolServers';

const mocked = api as unknown as Record<'get' | 'put', ReturnType<typeof vi.fn>>;
const view = (allowed: string[]): PrivateMcpView => ({
  servers: [
    { name: 'files', remote: false, allowed: false },
    { name: 'linear', remote: true, allowed: allowed.includes('linear') },
    { name: 'notion', remote: true, allowed: allowed.includes('notion') },
  ],
});

beforeEach(() => {
  queryClient.clear();
  mocked.get.mockReset();
  mocked.put.mockReset();
});

const wrap = () =>
  render(
    <QueryClientProvider client={queryClient}>
      <PrivateToolServers notebookId="nbk_1" />
    </QueryClientProvider>,
  );

describe('tool servers in a private notebook', () => {
  it('lists only the servers away from this computer, off until allowed', async () => {
    mocked.get.mockResolvedValue(view([]));
    wrap();
    const linear = await screen.findByRole('switch', { name: 'Allow linear in this notebook' });
    expect(linear).toHaveAttribute('aria-checked', 'false');
    expect(screen.getByRole('switch', { name: 'Allow notion in this notebook' })).toBeInTheDocument();
    expect(screen.queryByText('files')).toBeNull();
    expect(mocked.get).toHaveBeenCalledWith('/privacy/mcp/nbk_1');
  });

  it('allows one server for the notebook, keeping the others as they were', async () => {
    mocked.get.mockResolvedValue(view(['notion']));
    mocked.put.mockResolvedValue(view(['linear', 'notion']));
    wrap();
    fireEvent.click(await screen.findByRole('switch', { name: 'Allow linear in this notebook' }));
    await waitFor(() =>
      expect(mocked.put).toHaveBeenCalledWith('/privacy/mcp/nbk_1', { allowed: ['notion', 'linear'] }),
    );
    await waitFor(() =>
      expect(screen.getByRole('switch', { name: 'Allow linear in this notebook' })).toHaveAttribute(
        'aria-checked',
        'true',
      ),
    );
  });

  it('shows nothing when no server is away from this computer', async () => {
    mocked.get.mockResolvedValue({ servers: [{ name: 'files', remote: false, allowed: false }] });
    const { container } = wrap();
    await waitFor(() => expect(mocked.get).toHaveBeenCalled());
    expect(container).toBeEmptyDOMElement();
  });

  it('names the allowed servers for the summary line', () => {
    expect(allowedWords(view([]))).toBeNull();
    expect(allowedWords(view(['linear']))).toBe('Tool servers allowed here: linear');
    expect(allowedWords(view(['linear', 'notion']))).toBe('Tool servers allowed here: linear and notion');
  });
});
