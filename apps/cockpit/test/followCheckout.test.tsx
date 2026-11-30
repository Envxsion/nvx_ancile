/**
 * Follow a checkout (BA1), seen from the Cockpit: the setting is off until it is asked for, a folder is saved
 * only when Core accepts it and Core's words show under the field, the one button says what a restart does,
 * a build that failed says what failed and shows the end of its output, and the status bar names the branch
 * and commit while a checkout runs, so a followed build is never taken for a release.
 */
import { DEFAULT_PREFERENCES, Preferences } from '@nvx/contracts/prefs';
import { entryById } from '@nvx/contracts/settings-registry';
import * as Tooltip from '@radix-ui/react-tooltip';
import { QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@tanstack/react-router', async (importOriginal) => {
  const real = await importOriginal<typeof import('@tanstack/react-router')>();
  return {
    ...real,
    useNavigate: () => vi.fn(),
    useRouter: () => ({ navigate: vi.fn() }),
    useParams: () => ({}),
    useRouterState: () => '/',
    Link: ({
      children,
      to,
      params: _params,
      search: _search,
      hash,
      preload: _preload,
      ...rest
    }: {
      children: ReactNode;
      to: string;
      params?: unknown;
      search?: unknown;
      hash?: string;
      preload?: unknown;
      [k: string]: unknown;
    }) => (
      <a href={`${to}#${hash ?? ''}`} {...rest}>
        {children}
      </a>
    ),
  };
});
vi.mock('../src/lib/api', async (importOriginal) => {
  const real = await importOriginal<typeof import('../src/lib/api')>();
  return { ...real, api: { get: vi.fn(), post: vi.fn(), put: vi.fn(), patch: vi.fn(), del: vi.fn() } };
});

import type { FollowState, FollowStatus } from '@nvx/contracts';
import { followLine } from '@nvx/contracts';
import { FollowCheckout, FollowCheckoutView } from '../src/desktop/FollowCheckout';
import {
  followKeys,
  type Pending,
  pendingOf,
  rebuiltLine,
  restartWords,
  runningLine,
  saveFollow,
  UPDATES_PAUSED,
} from '../src/desktop/follow';
import { FollowSegment } from '../src/desktop/Pills';
import { ApiCallError, api, localError, OfflineError } from '../src/lib/api';
import { queryClient } from '../src/lib/query';
import { PANELS } from '../src/routes/settings/panels';
import { StatusBar } from '../src/shell/StatusBar';
import { usePrefs } from '../src/state/prefs';
import { useUi } from '../src/state/ui';

const mocked = api as unknown as Record<'get' | 'post' | 'put', ReturnType<typeof vi.fn>>;
const wrap = (ui: ReactNode) =>
  render(
    <QueryClientProvider client={queryClient}>
      <Tooltip.Provider>{ui}</Tooltip.Provider>
    </QueryClientProvider>,
  );

const setDesktop = (on: boolean) => {
  (window as unknown as { __NVX_DESKTOP__?: unknown }).__NVX_DESKTOP__ = on
    ? { version: '0.1.2' }
    : undefined;
};

const ROOT = 'C:\\work\\nvx_ancile';

const status = (over: Partial<FollowStatus> = {}): FollowStatus => ({
  mode: 'following',
  path: ROOT,
  branch: 'integrate-1125b',
  hash: '703f9209',
  steps: [],
  problem: null,
  at: 1_790_000_000,
  ...over,
});
const state = (over: Partial<FollowState> = {}): FollowState => ({
  enabled: false,
  path: '',
  status: null,
  ...over,
});

/** Core answers GET with whatever `current` is, and PUT by applying the change to it (as Core does). */
function serve(initial: FollowState) {
  let current = initial;
  mocked.get.mockImplementation(async (path: string) => {
    if (path === '/system/desktop/follow') return current;
    // The rest of the status bar's questions, answered as a Core with nothing going on would.
    if (path === '/claude-code/plan-limits') return { available: false, windows: [] };
    if (path === '/system/health') return { services: [] };
    if (path.startsWith('/fabric')) throw new Error('not here');
    return { items: [] };
  });
  mocked.put.mockImplementation(async (_path: string, patch: { enabled?: boolean; path?: string }) => {
    current = { ...current, enabled: patch.enabled ?? current.enabled, path: patch.path ?? current.path };
    return current;
  });
  mocked.post.mockResolvedValue({});
  return () => current;
}

const refusedBy = (title: string, hint: string, reason: string) =>
  new ApiCallError(422, {
    error: {
      ...localError('desktop.follow_folder_refused', title, hint, 'trace').error,
      context: { reason },
    },
  });

beforeEach(() => {
  queryClient.clear();
  for (const m of Object.values(mocked)) m.mockReset();
  setDesktop(true);
});
afterEach(() => {
  setDesktop(false);
  vi.restoreAllMocks();
});

describe('what a restart would do, in words', () => {
  it('names the button for what changes, and has none when nothing would', () => {
    const cases: [boolean, FollowStatus['mode'] | null, Pending, string | null][] = [
      [false, null, 'none', null],
      [false, 'off', 'none', null],
      [false, 'fallback', 'none', null],
      [true, null, 'start', 'Restart to follow the checkout'],
      [true, 'off', 'start', 'Restart to follow the checkout'],
      [true, 'following', 'again', 'Restart on the latest checkout'],
      // It was on and could not be used: fix it, then try again on the latest.
      [true, 'fallback', 'again', 'Restart on the latest checkout'],
      [false, 'following', 'stop', 'Restart on the installed version'],
    ];
    for (const [enabled, mode, pending, words] of cases) {
      const s = { enabled, status: mode ? { mode } : null };
      expect(pendingOf(s), `${enabled} ${mode}`).toBe(pending);
      expect(restartWords(pending)).toBe(words);
    }
  });

  it('says what was rebuilt, and nothing when nothing was', () => {
    const step = (name: string, state: 'fresh' | 'built' | 'failed', seconds: number | null = null) => ({
      name,
      state,
      seconds,
    });
    expect(rebuiltLine([step('the Cockpit', 'fresh'), step('Core', 'fresh')])).toBeNull();
    expect(rebuiltLine([step('the Cockpit', 'built', 41)])).toBe('Rebuilt the Cockpit (41 s).');
    expect(
      rebuiltLine([step('the Cockpit', 'built', 41), step('Core', 'built', 12), step('Knowledge', 'built')]),
    ).toBe('Rebuilt the Cockpit (41 s), Core (12 s) and Knowledge.');
  });

  it('says what runs only while the checkout is what runs', () => {
    expect(runningLine(status())).toBe('Running integrate-1125b at 703f9209.');
    expect(runningLine(status({ mode: 'fallback' }))).toBeNull();
    expect(runningLine(status({ mode: 'off' }))).toBeNull();
    expect(runningLine(null)).toBeNull();
  });

  it('writes in the house style: plain, British, no em dashes', () => {
    const words = [
      UPDATES_PAUSED,
      ...(['start', 'stop', 'again'] as const).map((p) => restartWords(p) ?? ''),
      entryById('computer.followCheckout')?.line ?? '',
      entryById('computer.followCheckout')?.help ?? '',
    ];
    for (const w of words) {
      expect(w).not.toMatch(/[\u2014–]/);
      expect(w).not.toMatch(/!/);
    }
  });
});

describe('the setting', () => {
  it('is one advanced row for the desktop app, a panel with a component of its own', () => {
    const row = entryById('computer.followCheckout');
    expect(row).toMatchObject({
      group: 'computer',
      section: 'Desktop',
      level: 'advanced',
      desktopOnly: true,
      control: { kind: 'panel', id: 'followCheckout' },
    });
    expect(PANELS.followCheckout).toBeDefined();
  });

  it('is quiet while it is off: a switch and a folder field, and nothing else', async () => {
    serve(state());
    wrap(<FollowCheckout />);
    const sw = await screen.findByRole('switch', { name: 'Follow a checkout' });
    expect(sw.getAttribute('aria-checked')).toBe('false');
    expect((screen.getByLabelText('Checkout folder') as HTMLInputElement).value).toBe('');
    expect(screen.queryByRole('button')).toBeNull();
    expect(screen.queryByRole('status')).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('saves a typed folder only when asked, and then shows it as saved', async () => {
    const now = serve(state());
    wrap(<FollowCheckout />);
    const field = (await screen.findByLabelText('Checkout folder')) as HTMLInputElement;
    expect(screen.queryByRole('button', { name: 'Use this folder' })).toBeNull();
    fireEvent.change(field, { target: { value: `  ${ROOT}  ` } });
    fireEvent.click(await screen.findByRole('button', { name: 'Use this folder' }));
    await waitFor(() => expect(mocked.put).toHaveBeenCalledWith('/system/desktop/follow', { path: ROOT }));
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Use this folder' })).toBeNull());
    expect(now().path).toBe(ROOT);
    expect((screen.getByLabelText('Checkout folder') as HTMLInputElement).value).toBe(ROOT);
    // Saving a folder does not turn anything on.
    expect(screen.getByRole('switch', { name: 'Follow a checkout' }).getAttribute('aria-checked')).toBe(
      'false',
    );
  });

  it('turns on with the folder typed, in one step, and offers the restart that follows it', async () => {
    serve(state());
    wrap(<FollowCheckout />);
    const field = (await screen.findByLabelText('Checkout folder')) as HTMLInputElement;
    fireEvent.change(field, { target: { value: ROOT } });
    fireEvent.click(screen.getByRole('switch', { name: 'Follow a checkout' }));
    await waitFor(() =>
      expect(mocked.put).toHaveBeenCalledWith('/system/desktop/follow', { enabled: true, path: ROOT }),
    );
    expect(await screen.findByRole('button', { name: 'Restart to follow the checkout' })).toBeDefined();
    expect(screen.getByRole('switch', { name: 'Follow a checkout' }).getAttribute('aria-checked')).toBe(
      'true',
    );
  });

  it('turns off without touching the folder', async () => {
    serve(state({ enabled: true, path: ROOT, status: status() }));
    wrap(<FollowCheckout />);
    fireEvent.click(await screen.findByRole('switch', { name: 'Follow a checkout' }));
    await waitFor(() =>
      expect(mocked.put).toHaveBeenCalledWith('/system/desktop/follow', { enabled: false }),
    );
    // Still running the checkout until it restarts, so the button says how to leave it.
    expect(await screen.findByRole('button', { name: 'Restart on the installed version' })).toBeDefined();
  });

  it("shows Core's words when it refuses the folder, and keeps the switch where it was", async () => {
    serve(state());
    mocked.put.mockRejectedValueOnce(
      refusedBy(
        'That folder is not an nvx_ancile checkout',
        'Choose the top folder of the checkout: its package.json is named nvx-ancile and services/core is inside it.',
        'not_nvx_ancile',
      ),
    );
    wrap(<FollowCheckout />);
    const field = (await screen.findByLabelText('Checkout folder')) as HTMLInputElement;
    fireEvent.change(field, { target: { value: 'C:\\work' } });
    fireEvent.click(screen.getByRole('switch', { name: 'Follow a checkout' }));
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('That folder is not an nvx_ancile checkout.');
    expect(alert.textContent).toContain('package.json is named nvx-ancile');
    expect(field.getAttribute('aria-invalid')).toBe('true');
    expect(screen.getByRole('switch', { name: 'Follow a checkout' }).getAttribute('aria-checked')).toBe(
      'false',
    );
    // What was typed stays, to be corrected; typing again clears the complaint.
    expect(field.value).toBe('C:\\work');
    fireEvent.change(field, { target: { value: ROOT } });
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('says plainly when Core never answered', async () => {
    serve(state());
    mocked.put.mockRejectedValueOnce(new TypeError('network'));
    wrap(<FollowCheckout />);
    fireEvent.click(await screen.findByRole('switch', { name: 'Follow a checkout' }));
    expect((await screen.findByRole('alert')).textContent).toContain('The setting was not saved.');
  });

  it('says so when the setting could not be read, and reads it again on Try again', async () => {
    mocked.get.mockRejectedValue(new OfflineError(new TypeError('network')));
    wrap(<FollowCheckout />);
    // It showed Loading for good: a failed read has no data, and that was all the panel looked at.
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('This setting could not be read.');
    expect(alert.textContent).toContain('Check that NVX Ancile is running, then try again.');
    expect(screen.queryByRole('switch')).toBeNull();
    // Core is back.
    serve(state({ path: ROOT }));
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(((await screen.findByLabelText('Checkout folder')) as HTMLInputElement).value).toBe(ROOT);
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('sends the folder once when Enter is pressed again while the save is on its way', async () => {
    serve(state());
    let answer: (s: FollowState) => void = () => undefined;
    mocked.put.mockImplementationOnce(
      () =>
        new Promise<FollowState>((resolve) => {
          answer = resolve;
        }),
    );
    wrap(<FollowCheckout />);
    const field = (await screen.findByLabelText('Checkout folder')) as HTMLInputElement;
    fireEvent.change(field, { target: { value: ROOT } });
    fireEvent.keyDown(field, { key: 'Enter' });
    fireEvent.keyDown(field, { key: 'Enter' });
    expect(mocked.put).toHaveBeenCalledTimes(1);
    expect(mocked.put).toHaveBeenCalledWith('/system/desktop/follow', { path: ROOT });
    await act(async () => answer(state({ path: ROOT })));
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Use this folder' })).toBeNull());
    expect(mocked.put).toHaveBeenCalledTimes(1);
  });

  it('says where the code comes from, what was rebuilt, and that updates are paused', async () => {
    serve(
      state({
        enabled: true,
        path: ROOT,
        status: status({
          steps: [
            { name: 'the Cockpit', state: 'built', seconds: 41 },
            { name: 'Core', state: 'fresh', seconds: null },
          ],
        }),
      }),
    );
    wrap(<FollowCheckout />);
    const note = (await screen.findByText('Running integrate-1125b at 703f9209.')).closest('[role="status"]');
    expect(note).not.toBeNull();
    if (!note) return;
    expect(note.textContent).toContain('Running integrate-1125b at 703f9209.');
    expect(note.textContent).toContain('Rebuilt the Cockpit (41 s).');
    expect(note.textContent).toContain(UPDATES_PAUSED);
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('shows what failed, the end of the output, and how to switch back, when the checkout could not be used', async () => {
    serve(
      state({
        enabled: true,
        path: ROOT,
        status: status({
          mode: 'fallback',
          steps: [{ name: 'the Cockpit', state: 'failed', seconds: 9 }],
          problem: {
            title: 'Building the Cockpit failed',
            hint: 'Run `pnpm --filter @nvx/ancile-cockpit exec vite build` in C:\\work\\nvx_ancile to see the whole error. NVX Ancile is running the installed version instead. To switch back for good, turn off Follow a checkout in Settings, This computer, Desktop.',
            tail: ['error TS2304: Cannot find name "x".', 'build failed'],
          },
        }),
      }),
    );
    wrap(<FollowCheckout />);
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('Building the Cockpit failed.');
    expect(alert.textContent).toContain('NVX Ancile is running the installed version instead');
    expect(alert.textContent).toContain('turn off Follow a checkout');
    expect((screen.getByLabelText("The end of the build's output") as HTMLTextAreaElement).value).toBe(
      'error TS2304: Cannot find name "x".\nbuild failed',
    );
    // It is not following, so it does not say it is.
    expect(screen.queryByText(/^Running /)).toBeNull();
    expect(await screen.findByRole('button', { name: 'Restart on the latest checkout' })).toBeDefined();
  });

  it('restarts through the desktop command, and not while a folder is typed and unsaved', async () => {
    serve(state({ enabled: true, path: ROOT, status: status() }));
    wrap(<FollowCheckout />);
    const restart = await screen.findByRole('button', { name: 'Restart on the latest checkout' });
    fireEvent.change(screen.getByLabelText('Checkout folder'), { target: { value: `${ROOT}2` } });
    expect(
      (screen.getByRole('button', { name: 'Restart on the latest checkout' }) as HTMLButtonElement).disabled,
    ).toBe(true);
    fireEvent.change(screen.getByLabelText('Checkout folder'), { target: { value: ROOT } });
    expect(restart).toBeDefined();
    fireEvent.click(screen.getByRole('button', { name: 'Restart on the latest checkout' }));
    await waitFor(() =>
      expect(mocked.post).toHaveBeenCalledWith('/system/desktop/command', { command: 'follow.restart' }),
    );
  });

  it('draws from plain data, so a story or a gallery can show every state', () => {
    const { container } = render(
      <FollowCheckoutView
        state={state({ enabled: true, path: ROOT, status: status() })}
        typed={null}
        refused={null}
      />,
    );
    expect(container.querySelector('.follow')).not.toBeNull();
    expect(saveFollow).toBeTypeOf('function');
    expect(followKeys.state).toEqual(['desktop-follow']);
  });
});

describe('the status bar', () => {
  it('names the branch and commit while a checkout runs', async () => {
    serve(state({ enabled: true, path: ROOT, status: status() }));
    wrap(<FollowSegment />);
    const link = await screen.findByRole('link', { name: 'Version: following integrate-1125b at 703f9209' });
    expect(link.textContent).toBe('following integrate-1125b at 703f9209');
    // It leads to the setting.
    expect(link.getAttribute('href')).toContain('followCheckout');
    expect(followLine(status())).toBe('following integrate-1125b at 703f9209');
  });

  it('says nothing while the installed code runs by choice, whatever was left in the status', async () => {
    for (const s of [
      state(),
      state({ enabled: true, path: ROOT, status: status({ mode: 'off' }) }),
      // It was turned off since: the old failure is not news.
      state({ enabled: false, path: ROOT, status: status({ mode: 'fallback' }) }),
      state({ enabled: true, path: ROOT, status: status({ mode: 'refused' }) }),
    ]) {
      queryClient.clear();
      serve(s);
      const { container, unmount } = wrap(<FollowSegment />);
      await waitFor(() => expect(queryClient.getQueryData(followKeys.state)).toBeDefined());
      expect(container.textContent).toBe('');
      unmount();
    }
  });

  it('says so, in a warning tone, when it is on but the checkout could not be used', async () => {
    serve(
      state({
        enabled: true,
        path: ROOT,
        status: status({
          mode: 'fallback',
          problem: { title: 'Building Core failed', hint: 'Run it by hand.', tail: [] },
        }),
      }),
    );
    const { container } = wrap(<FollowSegment />);
    const link = await screen.findByRole('link', {
      name: 'The checkout is not being followed: open the setting',
    });
    expect(link.textContent).toBe('Checkout not followed');
    expect(container.querySelector('[data-state="fallback"]')).not.toBeNull();
    expect(link.getAttribute('href')).toContain('followCheckout');
  });

  it('says nothing in a browser tab, and does not ask Core', () => {
    setDesktop(false);
    serve(state({ enabled: true, path: ROOT, status: status() }));
    const { container } = wrap(<FollowSegment />);
    expect(container.textContent).toBe('');
    expect(mocked.get).not.toHaveBeenCalled();
  });

  it('is on the real bar, as its first reading', async () => {
    serve(state({ enabled: true, path: ROOT, status: status() }));
    useUi.setState({ demo: false });
    usePrefs.setState({
      prefs: Preferences.parse({
        ...DEFAULT_PREFERENCES,
        appearance: { ...DEFAULT_PREFERENCES.appearance, statusBar: true },
      }),
    });
    window.matchMedia = ((q: string) => ({
      matches: false,
      media: q,
      addEventListener() {},
      removeEventListener() {},
    })) as never;
    const { container } = wrap(<StatusBar />);
    await waitFor(() => expect(container.querySelector('[data-seg="follow"]')).not.toBeNull());
    expect(container.querySelector('[data-seg="follow"]')?.textContent).toBe(
      'following integrate-1125b at 703f9209',
    );
  });
});
