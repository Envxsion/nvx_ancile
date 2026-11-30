/**
 * ST1c: what the person sees. The bad settings file card shows the notice and the difference; the conflict
 * card shows both values and applies the choice; the safe mode banner asks one question at a time and ends
 * with one sentence; the one suggestion says why and is dismissed for good.
 */
import { DEFAULT_PREFERENCES } from '@nvx/contracts/prefs';
import { startBisect } from '@nvx/contracts/settings-recovery';
import { QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../src/lib/api', async (importOriginal) => {
  const real = await importOriginal<typeof import('../src/lib/api')>();
  return { ...real, api: { get: vi.fn(), post: vi.fn(), put: vi.fn(), patch: vi.fn(), del: vi.fn() } };
});

import { api } from '../src/lib/api';
import { queryClient } from '../src/lib/query';
import { useBisect } from '../src/safe/bisect';
import { LastGood, SafeMode } from '../src/safe/RecoveryPanels';
import { SafeBanner } from '../src/safe/SafeBanner';
import { Conflicts, Suggestion } from '../src/safe/SettingsCards';
import { type LocalChange, useChangeLog } from '../src/settings/changeLog';
import { noteSlowFrame } from '../src/settings/measure';
import { usePrefs } from '../src/state/prefs';

const mocked = api as unknown as Record<'get' | 'post', ReturnType<typeof vi.fn>>;

const wrap = (ui: React.ReactElement) =>
  render(<QueryClientProvider client={queryClient}>{ui}</QueryClientProvider>);

const entry = (over: Partial<LocalChange> = {}): LocalChange => ({
  id: 'c1',
  at: new Date().toISOString(),
  path: 'reading.size',
  scope: 'everywhere',
  from: 15.5,
  to: 17,
  author: { kind: 'you' },
  via: 'settings',
  undoes: null,
  temporary: false,
  synced: false,
  ...over,
});

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  mocked.get.mockReset();
  mocked.post.mockReset().mockResolvedValue({ ok: true });
  usePrefs.setState({ prefs: DEFAULT_PREFERENCES, changedAt: 0 });
  useChangeLog.setState({ entries: [] });
  useBisect.setState({ run: null, held: {} });
});
afterEach(() => {
  cleanup();
  queryClient.clear();
});

describe('Last good copy', () => {
  it('says nothing needed recovering when nothing did', async () => {
    mocked.get.mockResolvedValue({ notices: [] });
    wrap(<LastGood />);
    expect(await screen.findByText(/Nothing has needed recovering/)).toBeInTheDocument();
  });

  it('shows the notice and then the difference, and a content row shows no value', async () => {
    mocked.get.mockImplementation(async (url: string) =>
      url.endsWith('/diff')
        ? {
            scope: 'everywhere',
            copy_at: '2026-10-31T09:00:00.000Z',
            rows: [
              { path: 'reading.size', setting: 'reading.textSize', damaged: 'huge', kept: 17 },
              {
                path: 'advanced.css',
                setting: 'look.customCss',
                note: 'Kept on its computer, not shown here.',
              },
            ],
          }
        : {
            notices: [
              {
                scope: 'everywhere',
                copy_at: '2026-10-31T09:00:00.000Z',
                found_at: '2026-10-31T09:30:00.000Z',
                reason: 'reading.size holds a value that setting does not accept',
              },
            ],
          },
    );
    wrap(<LastGood />);
    expect(await screen.findByText('Settings had an error.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Show the difference' }));
    expect(await screen.findByText('huge')).toBeInTheDocument();
    expect(screen.getByText('Kept on its computer, not shown here.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Got it' }));
    await waitFor(() =>
      expect(mocked.post).toHaveBeenCalledWith('/settings/recovery/everywhere/dismiss', {}),
    );
  });
});

describe('a conflict', () => {
  it('shows both values and "Keep mine" sends it again from the other value', () => {
    usePrefs.setState({
      prefs: { ...DEFAULT_PREFERENCES, reading: { ...DEFAULT_PREFERENCES.reading, size: 17 } },
    });
    useChangeLog.setState({
      entries: [
        entry({ queued: true, conflict: { theirs: 19, at: new Date().toISOString(), author: 'Laptop A' } }),
      ],
    });
    render(<Conflicts />);
    expect(screen.getByText(/Yours, made while Ancile’s core was away: 17/)).toBeInTheDocument();
    expect(screen.getByText(/Set by Laptop A later: 19/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Keep mine' }));
    expect(useChangeLog.getState().entries[0]).toMatchObject({ queued: false, from: 19 });
    expect(useChangeLog.getState().entries[0]?.conflict).toBeUndefined();
  });

  it('"Use the other one" takes their value and drops the waiting change', () => {
    useChangeLog.setState({
      entries: [
        entry({ queued: true, conflict: { theirs: 19, at: new Date().toISOString(), author: 'Laptop A' } }),
      ],
    });
    render(<Conflicts />);
    fireEvent.click(screen.getByRole('button', { name: 'Use the other one' }));
    expect(usePrefs.getState().prefs.reading.size).toBe(19);
    expect(useChangeLog.getState().entries.find((e) => e.id === 'c1')).toBeUndefined();
  });
});

describe('safe mode', () => {
  it('offers the two things in plain safe mode, then asks one question per step, then says what it found', () => {
    render(<SafeBanner />);
    expect(screen.getByText(/your look, extensions and custom CSS are off/)).toBeInTheDocument();
    act(() => {
      useBisect.setState({
        run: startBisect([
          { id: 'a', kind: 'setting', label: 'Film grain: off to on' },
          { id: 'b', kind: 'css', label: 'Your custom CSS' },
        ]),
        held: {},
      });
    });
    expect(screen.getByText(/Is it fine now\?/)).toBeInTheDocument();
    expect(screen.getByText(/Film grain: off to on/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Still broken' }));
    expect(screen.getByText('Found it: Film grain: off to on.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Leave safe mode' })).toBeInTheDocument();
  });

  it('offers to start in safe mode from Settings', () => {
    render(<SafeMode />);
    expect(screen.getByRole('button', { name: 'Start in safe mode' })).toBeInTheDocument();
  });
});

describe('the one suggestion', () => {
  it('says why, and once dismissed for good it does not come back', () => {
    for (let i = 0; i < 40; i++) noteSlowFrame();
    const first = render(<Suggestion />);
    expect(screen.getByText('Effects dropped 40 frames today on this computer.')).toBeInTheDocument();
    // One compact row: a sentence, one primary action, a quiet Not now, and a close mark that ends it for good.
    expect(first.container.querySelectorAll('.ap-btn--primary')).toHaveLength(1);
    expect(screen.getByRole('button', { name: 'Not now' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Don’t suggest this again' }));
    expect(first.container.textContent).toBe('');
    first.unmount();
    const again = render(<Suggestion />);
    expect(again.container.textContent).toBe('');
    expect(localStorage.getItem('nvx.ancile.suggest.dismissed')).toContain('effects-slow');
  });
});
