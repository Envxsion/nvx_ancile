/**
 * ------------------------------------------------------------------
 *  Title    |  Safety limits: the panel
 *  Ref      |  docs/permissions.md (Harm floors) · SC3 item 5
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  A value is saved when you leave the field and only when
 *           |  it changed and is in range; "Back to" appears only for a
 *           |  value that was moved; a failed read says so with Try
 *           |  again; the last changes are listed.
 * ------------------------------------------------------------------
 */
import { QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const core = vi.hoisted(() => ({
  view: null as unknown,
  put: null as unknown as ReturnType<typeof import('vitest').vi.fn>,
}));

vi.mock('../src/lib/api', async (importOriginal) => {
  const real = await importOriginal<typeof import('../src/lib/api')>();
  core.put = vi.fn((_path: string, patch: Record<string, number>) => {
    const v = core.view as { caps: Record<string, number> };
    core.view = { ...v, caps: { ...v.caps, ...patch } };
    return Promise.resolve(core.view);
  });
  const get = vi.fn(() =>
    core.view instanceof Error ? Promise.reject(core.view) : Promise.resolve(core.view),
  );
  return { ...real, api: { get, post: vi.fn(), put: core.put, patch: vi.fn(), del: vi.fn() } };
});

import { queryClient } from '../src/lib/query';
import { SafetyLimits } from '../src/privacy/SafetyLimits';

const DEFAULTS = {
  rate_per_host_per_min: 120,
  recipients_ask: 20,
  recipients_max: 250,
  auth_failures_per_min: 8,
  compute_usd_per_day: 5,
  compute_nodes_max: 2,
};

const show = () =>
  render(
    <QueryClientProvider client={queryClient}>
      <SafetyLimits />
    </QueryClientProvider>,
  );

beforeEach(() => {
  queryClient.clear();
  core.view = { caps: { ...DEFAULTS }, defaults: DEFAULTS, changes: [] };
});
afterEach(() => vi.clearAllMocks());

describe('Safety limits', () => {
  it('shows the limits with their defaults and no "Back to" button', async () => {
    show();
    expect(await screen.findByLabelText('Requests to one site')).toHaveValue(120);
    expect(screen.getByLabelText('Recipients before it asks')).toHaveValue(20);
    expect(screen.getByLabelText('Most recipients in one send')).toHaveValue(250);
    expect(screen.getByLabelText('Failed sign-ins to one site')).toHaveValue(8);
    expect(screen.getByLabelText('GPU spend a day')).toHaveValue(5);
    expect(screen.getByLabelText('GPU nodes at once')).toHaveValue(2);
    expect(screen.queryByRole('button', { name: /Back to/ })).toBeNull();
  });

  it('saves a changed value when you leave the field, and offers the way back', async () => {
    show();
    const field = await screen.findByLabelText('Requests to one site');
    fireEvent.change(field, { target: { value: '600' } });
    fireEvent.blur(field);
    await waitFor(() =>
      expect(core.put).toHaveBeenCalledWith('/permissions/safety-caps', { rate_per_host_per_min: 600 }),
    );
    const back = await screen.findByRole('button', { name: 'Back to 120' });
    fireEvent.click(back);
    await waitFor(() =>
      expect(core.put).toHaveBeenLastCalledWith('/permissions/safety-caps', { rate_per_host_per_min: 120 }),
    );
  });

  it('saves the GPU spend to the cent and offers the way back with a dollar sign', async () => {
    show();
    const field = await screen.findByLabelText('GPU spend a day');
    fireEvent.change(field, { target: { value: '7.256' } });
    fireEvent.blur(field);
    await waitFor(() =>
      expect(core.put).toHaveBeenCalledWith('/permissions/safety-caps', { compute_usd_per_day: 7.26 }),
    );
    expect(await screen.findByRole('button', { name: 'Back to $5' })).toBeInTheDocument();
  });

  it('does not send a value that did not change, or one out of range', async () => {
    show();
    const field = await screen.findByLabelText('Failed sign-ins to one site');
    fireEvent.blur(field);
    fireEvent.change(field, { target: { value: '2' } });
    fireEvent.blur(field);
    expect(core.put).not.toHaveBeenCalled();
    expect(field).toHaveValue(8);
  });

  it('lists the last changes behind a disclosure', async () => {
    core.view = {
      caps: { ...DEFAULTS, rate_per_host_per_min: 600 },
      defaults: DEFAULTS,
      changes: [{ at: '2026-10-30T09:00:00Z', cap: 'rate_per_host_per_min', from: 120, to: 600 }],
    };
    show();
    expect(await screen.findByText('Recent changes')).toBeInTheDocument();
    expect(screen.getByText(/Requests to one site, 120 to 600/)).toBeInTheDocument();
  });

  it('says so when the limits cannot be read, with a way to try again', async () => {
    core.view = new Error('offline');
    show();
    expect(await screen.findByRole('button', { name: /try again/i })).toBeInTheDocument();
  });
});
