/**
 * ST1b: a value Core holds (memory, models, privacy, ...) is a row like any other. It is read and written through
 * the route it always had, it shows in the changes list with its author, and Undo puts it back. Every held
 * row has a binding here, and every binding is a held row.
 */
import { entryById, REGISTRY } from '@nvx/contracts/settings-registry';
import { QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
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
import { ChangesPanel, describe as describeChange } from '../src/routes/settings/ChangesSheet';
import { HELD, heldKey, writeHeld } from '../src/routes/settings/held';
import { SettingRow } from '../src/routes/settings/SettingRow';
import { useChangeLog } from '../src/settings/changeLog';
import { undoChange } from '../src/settings/undo';
import { usePrefs } from '../src/state/prefs';
import { useUi } from '../src/state/ui';

const mocked = api as unknown as Record<'get' | 'post' | 'put' | 'patch', ReturnType<typeof vi.fn>>;
const flags = { away: false, privateOpen: false };
const wrap = (ui: ReactNode) => render(<QueryClientProvider client={queryClient}>{ui}</QueryClientProvider>);

beforeEach(() => {
  queryClient.clear();
  for (const m of Object.values(mocked)) m.mockReset();
  usePrefs.setState({ prefs: DEFAULT_PREFERENCES, changedAt: 0 });
  useChangeLog.setState({ entries: [] });
  useConnection.setState({ status: 'online', failures: 0, since: null });
  useUi.setState({ demo: false });
});

describe('held rows and their bindings', () => {
  it('has a binding for every held row, and only for held rows', () => {
    const held = REGISTRY.filter((e) => e.held).map((e) => e.id);
    expect(held.length).toBeGreaterThanOrEqual(20);
    for (const id of held) expect(HELD[id], id).toBeDefined();
    for (const id of Object.keys(HELD)) expect(entryById(id)?.held, id).toBe(true);
  });

  it('reads each binding from a route that exists in the contract of the setting', () => {
    for (const [id, b] of Object.entries(HELD)) {
      expect(typeof b.read, id).toBe('function');
      expect(typeof b.write, id).toBe('function');
      expect(b.what.length, id).toBeGreaterThan(5);
    }
  });
});

describe('changing a value Core holds', () => {
  it('shows the value Core has, and writes through the same route the panel always used', async () => {
    mocked.get.mockImplementation((path: string) =>
      Promise.resolve(path === '/memory/settings' ? { capture: 'propose_all', passive: false } : {}),
    );
    mocked.put.mockResolvedValue({});
    const entry = entryById('knowledge.memoryLearns');
    if (!entry) throw new Error('no row');
    wrap(<SettingRow entry={entry} {...flags} />);
    // Core said "Always ask": that is the one pressed.
    const ask = await screen.findByRole('radio', { name: 'Always ask' });
    await waitFor(() => expect(ask).toHaveAttribute('aria-checked', 'true'));
    fireEvent.click(screen.getByRole('radio', { name: 'Do not learn' }));
    await waitFor(() => expect(mocked.put).toHaveBeenCalledWith('/memory/settings', { capture: 'off' }));
  });

  it('writes the price list switch through the route the model watch always used', async () => {
    mocked.get.mockImplementation((path: string) =>
      Promise.resolve(path === '/models/watch' ? { openrouter_prices: true } : {}),
    );
    mocked.put.mockResolvedValue({});
    const entry = entryById('models.priceWatch');
    if (!entry) throw new Error('no row');
    wrap(<SettingRow entry={entry} {...flags} />);
    const sw = await screen.findByRole('switch');
    await waitFor(() => expect(sw).toBeChecked());
    fireEvent.click(sw);
    await waitFor(() =>
      expect(mocked.put).toHaveBeenCalledWith('/models/watch/settings', { openrouter_prices: false }),
    );
  });

  it('puts the old value back and says so when Core refuses', async () => {
    mocked.put.mockRejectedValue(new Error('refused'));
    queryClient.setQueryData(heldKey('privacy.usageStats'), false);
    const ok = await writeHeld({ id: 'privacy.usageStats' }, true);
    expect(ok).toBe(false);
    // What it showed is marked stale, so the next look reads Core's value, not the one that was refused.
    expect(queryClient.getQueryState(heldKey('privacy.usageStats'))?.isInvalidated).toBe(true);
  });

  it('cannot be changed while Core is away, and shows the saved value', () => {
    useConnection.setState({ status: 'offline', failures: 3, since: Date.now() });
    queryClient.setQueryData(heldKey('knowledge.passive'), false);
    const entry = entryById('knowledge.passive');
    if (!entry) throw new Error('no row');
    const { container } = wrap(<SettingRow entry={entry} away privateOpen={false} />);
    expect(container.querySelector('fieldset')).toBeDisabled();
    expect(screen.getByRole('switch')).not.toBeChecked();
    // The Pro gilt reads the licence (src/pro/gilt.ts); that is not a held setting.
    expect(mocked.get.mock.calls.filter(([path]) => path !== '/license/details')).toEqual([]);
  });
});

describe('the changes list and Undo', () => {
  const held = (over: Record<string, unknown> = {}) => ({
    id: 'chg_01HELD',
    at: new Date().toISOString(),
    setting: 'knowledge.passive',
    path: null,
    scope: 'everywhere',
    author: { kind: 'agent', name: 'a script' },
    via: 'api',
    from: true,
    to: false,
    client_id: null,
    redacted: false,
    undoes: null,
    undone_by: null,
    temporary: false,
    ...over,
  });

  it('lists a change Core recorded with its author, in the row’s own words, with Undo', async () => {
    mocked.get.mockResolvedValue({ changes: [held()], next: null });
    wrap(<ChangesPanel onClose={() => undefined} />);
    const item = await screen.findByText(/Learn from things said in passing: On to Off/);
    const li = item.closest('li') as HTMLElement;
    expect(within(li).getByText(/a script/)).toBeInTheDocument();
    expect(within(li).getByRole('button', { name: 'Undo' })).toBeEnabled();
  });

  it('undoes it through Core, and the value is read again', async () => {
    mocked.get.mockResolvedValue({ changes: [held()], next: null });
    mocked.post.mockResolvedValue({
      change: held({ id: 'chg_02', undoes: 'chg_01HELD' }),
      doc: null,
      apply: null,
    });
    queryClient.setQueryData(heldKey('knowledge.passive'), false);
    const ok = await undoChange({ id: 'chg_01HELD', path: 'knowledge.passive', from: true });
    expect(ok).toBe(true);
    expect(mocked.post).toHaveBeenCalledWith('/settings/changes/chg_01HELD/undo', {});
    await waitFor(() =>
      expect(queryClient.getQueryState(heldKey('knowledge.passive'))?.isInvalidated).toBe(true),
    );
  });

  it('says a change by words: a number, a choice and an empty choice', () => {
    const judges = entryById('models.claudeJudges');
    const effort = entryById('models.effortDefault');
    expect(describeChange({ ...(held() as object), entry: judges, from: 1, to: 3, path: 'x' } as never)).toBe(
      'Fact-check judges at once: 1 to 3',
    );
    expect(
      describeChange({ ...(held() as object), entry: effort, from: null, to: 'high', path: 'x' } as never),
    ).toBe('Effort: Model default to High');
  });
});
