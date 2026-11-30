/**
 * SK1: each background job has a row that shows the model or tier it uses and lets you choose. The row writes
 * through /models/jobs/:id, says what Automatic is picking and why (with the signal layer's evidence line when
 * there is one), shows a choice that could not be followed, and waits while Core is away.
 */
import type { JobsStatus } from '@nvx/contracts/jobs';
import { entryById } from '@nvx/contracts/settings-registry';
import { QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@tanstack/react-router', () => ({
  useNavigate: () => vi.fn(),
  useSearch: () => ({}),
  Link: ({ children }: { children: ReactNode }) => <a href="#x">{children}</a>,
}));
vi.mock('../src/lib/api', async (importOriginal) => {
  const real = await importOriginal<typeof import('../src/lib/api')>();
  return { ...real, api: { get: vi.fn(), post: vi.fn(), put: vi.fn(), patch: vi.fn(), del: vi.fn() } };
});

import { DEFAULT_PREFERENCES } from '@nvx/contracts/prefs';
import { api } from '../src/lib/api';
import { useConnection } from '../src/lib/connection';
import { queryClient } from '../src/lib/query';
import { SettingRow } from '../src/routes/settings/SettingRow';
import { useChangeLog } from '../src/settings/changeLog';
import { usePrefs } from '../src/state/prefs';
import { useUi } from '../src/state/ui';

const mocked = api as unknown as Record<'get' | 'post' | 'put' | 'patch', ReturnType<typeof vi.fn>>;
const flags = { away: false, privateOpen: false };
const wrap = (ui: ReactNode) => render(<QueryClientProvider client={queryClient}>{ui}</QueryClientProvider>);

const use = (over: Partial<JobsStatus['jobs'][number]['use']> = {}) => ({
  id: 'anthropic/haiku',
  name: 'Haiku 4.5',
  tier: 'small' as const,
  line: 'Automatic aims at a small model. Right now: Haiku 4.5, a small model.',
  evidence: null,
  fell_back: false,
  ...over,
});

function status(over: Partial<JobsStatus['jobs'][number]> = {}, id = 'memory'): JobsStatus {
  const models = [
    {
      kind: 'model' as const,
      id: 'anthropic/opus',
      name: 'Opus 5.5',
      tier: 'frontier' as const,
      ready: true,
    },
    { kind: 'model' as const, id: 'anthropic/haiku', name: 'Haiku 4.5', tier: 'small' as const, ready: true },
  ];
  return {
    jobs: [{ id: id as 'memory', value: 'auto', use: use(), locked_by: null, ...over }],
    options: { search: models, factcheck: models, titles: models, memory: models, triage: [], web: [] },
  };
}

beforeEach(() => {
  queryClient.clear();
  for (const m of Object.values(mocked)) m.mockReset();
  usePrefs.setState({ prefs: DEFAULT_PREFERENCES, changedAt: 0 });
  useChangeLog.setState({ entries: [] });
  useConnection.setState({ status: 'online', failures: 0, since: null });
  useUi.setState({ demo: false });
});

const row = (id: string) => {
  const entry = entryById(id);
  if (!entry) throw new Error(`no row ${id}`);
  return entry;
};

describe('a background job row', () => {
  it('says what Automatic is picking, and adds the evidence line when there is one', async () => {
    mocked.get.mockResolvedValue(
      status({
        use: use({ evidence: 'Chosen because it passed 94% of checks on fact checks (31 answers).' }),
      }),
    );
    wrap(<SettingRow entry={row('models.job.memory')} {...flags} />);
    expect(await screen.findByText(/Automatic aims at a small model\. Right now: Haiku 4\.5/)).toBeTruthy();
    expect(
      screen.getByText('Chosen because it passed 94% of checks on fact checks (31 answers).'),
    ).toBeTruthy();
    expect(screen.getByRole('combobox', { name: 'Memory learning' })).toHaveValue('auto');
  });

  it('offers Automatic, the four tiers and every ready model for a model job', async () => {
    mocked.get.mockResolvedValue(status());
    wrap(<SettingRow entry={row('models.job.memory')} {...flags} />);
    await screen.findByText(/Right now/);
    const labels = screen.getAllByRole('option').map((o) => o.textContent);
    expect(labels).toEqual([
      'Automatic (by tier)',
      'Frontier models',
      'Standard models',
      'Small models',
      'Tiny models',
      'Opus 5.5, frontier',
      'Haiku 4.5, small',
    ]);
  });

  it('writes the choice through the job’s route', async () => {
    mocked.get.mockResolvedValue(status());
    mocked.put.mockResolvedValue({});
    wrap(<SettingRow entry={row('models.job.memory')} {...flags} />);
    const select = await screen.findByRole('combobox', { name: 'Memory learning' });
    await screen.findByText(/Right now/);
    fireEvent.change(select, { target: { value: 'tier:best' } });
    await waitFor(() =>
      expect(mocked.put).toHaveBeenCalledWith('/models/jobs/memory', { value: 'tier:best' }),
    );
  });

  it('shows a choice that could not be followed, with what is used until it can', async () => {
    mocked.get.mockResolvedValue(
      status({
        value: 'model:anthropic/gone',
        use: use({
          line: 'Gone is not ready, so Automatic is used until it is: Haiku 4.5, a small model.',
          fell_back: true,
        }),
      }),
    );
    wrap(<SettingRow entry={row('models.job.memory')} {...flags} />);
    const note = await screen.findByText(/is not ready, so Automatic is used until it is/);
    expect(note).toHaveAttribute('data-fell-back', 'true');
    // The saved choice is still in the list, marked, so it is not silently replaced.
    expect(screen.getByRole('option', { name: 'anthropic/gone (not available)' })).toBeTruthy();
  });

  it('offers routes, not tiers, for triage and decisions', async () => {
    const s = status(
      { use: use({ id: null, name: null, tier: null, line: 'Automatic uses free allowances first.' }) },
      'triage',
    );
    s.options.triage = [
      { kind: 'route', id: 'cf_clef_flash', name: 'Clef-flash', tier: null, ready: true },
      { kind: 'route', id: 'local_jev', name: 'Jev on this computer', tier: null, ready: false },
    ];
    mocked.get.mockResolvedValue(s);
    wrap(<SettingRow entry={row('models.job.triage')} {...flags} />);
    await screen.findByText(/free allowances first/);
    expect(screen.getAllByRole('option').map((o) => o.textContent)).toEqual([
      'Automatic (by tier)',
      'Clef-flash',
      'Jev on this computer (not ready)',
    ]);
  });

  it('shows who set a locked row and leaves it alone', async () => {
    mocked.get.mockResolvedValue(status({ locked_by: 'the team owner' }));
    wrap(<SettingRow entry={row('models.job.memory')} {...flags} />);
    expect(await screen.findByText('Set by the team owner. Only they can change it.')).toBeTruthy();
    expect(screen.getByRole('combobox', { name: 'Memory learning' })).toBeDisabled();
  });

  it('asks Core nothing while it is away, and shows Automatic', async () => {
    useConnection.setState({ status: 'offline', failures: 3, since: Date.now() - 60_000 });
    wrap(<SettingRow entry={row('models.job.memory')} {...flags} away />);
    expect(await screen.findByRole('combobox', { name: 'Memory learning' })).toHaveValue('auto');
    expect(mocked.get.mock.calls.map((c) => c[0])).not.toContain('/models/jobs');
  });
});
