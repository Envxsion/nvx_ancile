/**
 * CX1b: a chip is a view of a setting. Two views of one setting agree after a change from either; a privacy
 * row is read-only without the window's session; Make default writes Models › Defaults; the quick settings
 * panel is the theme button's new home.
 */
import { DEFAULT_PREFERENCES } from '@nvx/contracts/prefs';
import { QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@tanstack/react-router', () => ({
  useNavigate: () => navigateSpy,
  // TX1b: the Saver row asks which thread is open; none here, so the row is absent.
  useRouterState: () => undefined,
  Link: ({ children }: { children: ReactNode }) => <a href="#link">{children}</a>,
}));
vi.mock('../src/lib/api', async (importOriginal) => {
  const real = await importOriginal<typeof import('../src/lib/api')>();
  return {
    ...real,
    api: {
      get: vi.fn().mockResolvedValue({}),
      post: vi.fn().mockResolvedValue({}),
      put: vi.fn().mockResolvedValue({}),
      patch: vi.fn().mockResolvedValue({}),
      del: vi.fn().mockResolvedValue({}),
    },
  };
});
const navigateSpy = vi.fn();

import { useConnectGate } from '../src/app/connect-state';
import { rights } from '../src/chips/chipModel';
import { QuickRow, QuickSettings } from '../src/chips/QuickSettings';
import { useChipMenus } from '../src/chips/useChipMenus';
import { api } from '../src/lib/api';
import { queryClient } from '../src/lib/query';
import { useChangeLog } from '../src/settings/changeLog';
import { usePrefs } from '../src/state/prefs';
import { useUi } from '../src/state/ui';
import type { MenuEntry } from '../src/ui/Menu';

const mocked = api as unknown as Record<'get' | 'put', ReturnType<typeof vi.fn>>;

const wrap = (ui: ReactNode) => <QueryClientProvider client={queryClient}>{ui}</QueryClientProvider>;

beforeEach(() => {
  usePrefs.setState({ prefs: structuredClone(DEFAULT_PREFERENCES), changedAt: 0 });
  useChangeLog.setState({ entries: [] });
  useConnectGate.setState({ needed: false });
  useUi.setState({ demo: false, quickOpen: false, focusMode: false });
  mocked.put.mockClear();
  navigateSpy.mockClear();
});
afterEach(() => {
  cleanup();
  queryClient.clear();
});

describe('two chips on one setting', () => {
  it('agree after a change from either one, because neither keeps a copy', () => {
    render(
      wrap(
        <>
          <section data-testid="a">
            <QuickRow id="look.effects" />
          </section>
          <section data-testid="b">
            <QuickRow id="look.effects" />
          </section>
        </>,
      ),
    );
    const radio = (which: string, name: string) =>
      within(screen.getByTestId(which)).getByRole('radio', { name });
    expect(radio('a', 'Auto')).toHaveAttribute('aria-checked', 'true');
    expect(radio('b', 'Auto')).toHaveAttribute('aria-checked', 'true');

    fireEvent.click(radio('a', 'Performance'));
    expect(usePrefs.getState().prefs.advanced.performance).toBe('performance');
    expect(radio('a', 'Performance')).toHaveAttribute('aria-checked', 'true');
    expect(radio('b', 'Performance')).toHaveAttribute('aria-checked', 'true');
    expect(radio('b', 'Auto')).toHaveAttribute('aria-checked', 'false');

    fireEvent.click(radio('b', 'Beautiful'));
    expect(usePrefs.getState().prefs.advanced.performance).toBe('beautiful');
    expect(radio('a', 'Beautiful')).toHaveAttribute('aria-checked', 'true');
    // It was recorded as coming from a chip, so the changes list can say so.
    expect(useChangeLog.getState().entries[0]).toMatchObject({ path: 'advanced.performance', via: 'chip' });
  });
});

describe('pressing the choice that is already on (PX3)', () => {
  it('says it is already on, in the row, writes nothing, and keeps the plain selected state', () => {
    render(wrap(<QuickRow id="look.effects" />));
    const auto = screen.getByRole('radio', { name: 'Auto' });
    expect(auto).toHaveAttribute('aria-checked', 'true');
    const before = useChangeLog.getState().entries.length;
    fireEvent.click(auto);
    expect(screen.getByRole('status')).toHaveTextContent('is already on.');
    expect(useChangeLog.getState().entries.length).toBe(before);
    expect(auto).toHaveAttribute('aria-checked', 'true');
    // A different choice still changes, and the line is only for the no-op.
    fireEvent.click(screen.getByRole('radio', { name: 'Performance' }));
    expect(usePrefs.getState().prefs.advanced.performance).toBe('performance');
  });
});

describe('who may change what', () => {
  it('a privacy row is read-only without the window session, and writes nothing', () => {
    useConnectGate.setState({ needed: true });
    render(wrap(<QuickRow id="privacy.presentation" />));
    const sw = screen.getByRole('switch', { name: 'Presentation mode' });
    expect(sw.closest('fieldset')).toBeDisabled();
    expect(sw.closest('fieldset')).toHaveAttribute('title', expect.stringContaining('Ancile window'));
    fireEvent.click(sw);
    expect(usePrefs.getState().prefs.layout.presentation).toBe(false);
  });

  it('the same row changes in the window that holds the session', () => {
    render(wrap(<QuickRow id="privacy.presentation" />));
    fireEvent.click(screen.getByRole('switch', { name: 'Presentation mode' }));
    expect(usePrefs.getState().prefs.layout.presentation).toBe(true);
  });

  it('sample data is not the window’s session either', () => {
    expect(rights({ risk: 'privacy' }, false).canWrite).toBe(false);
    expect(rights({ risk: 'safety' }, false).reason).toMatch(/Ancile window/);
    expect(rights({ risk: 'normal' }, false).canWrite).toBe(true);
    expect(rights({ risk: 'privacy' }, true).canWrite).toBe(true);
  });

  it('an ordinary row is unaffected by a missing session', () => {
    useConnectGate.setState({ needed: true });
    render(wrap(<QuickRow id="look.focusMode" />));
    fireEvent.click(screen.getByRole('switch', { name: 'Focus mode' }));
    expect(useUi.getState().focusMode).toBe(true);
  });
});

/** Shows the rows a chip adds, so a test can choose one. */
function Foot({ value }: { value: unknown }) {
  const menus = useChipMenus('effort', {
    value,
    valueWords: value === 'high' ? 'High' : 'Model default',
    defaultWords: 'Medium',
    reset: () => undefined,
  });
  const show = (list: MenuEntry[]) =>
    list.map((e, i) =>
      e.kind === 'separator' || e.kind === 'sub' ? null : e.kind === 'label' ? (
        // biome-ignore lint/suspicious/noArrayIndexKey: a fixed list in a test
        <p key={i}>{e.label}</p>
      ) : (
        // biome-ignore lint/suspicious/noArrayIndexKey: a fixed list in a test
        <button key={i} type="button" onClick={e.onSelect}>
          {e.label}
        </button>
      ),
    );
  return (
    <>
      <div data-testid="foot">{show(menus.foot)}</div>
      <div data-testid="ctx">
        {menus.context.map((e) =>
          e.kind === 'sub' || e.kind === 'label' || e.kind === 'separator' ? null : (
            <button key={e.label} type="button" disabled={e.disabled} onClick={e.onSelect}>
              {e.label}
            </button>
          ),
        )}
      </div>
    </>
  );
}

describe('a chip’s popover and menu', () => {
  it('says the scope in words and offers Make default, which writes Models › Defaults', async () => {
    render(wrap(<Foot value="high" />));
    const foot = within(screen.getByTestId('foot'));
    expect(foot.getByText('This thread')).toBeTruthy();
    fireEvent.click(foot.getByRole('button', { name: 'Make high the default' }));
    await waitFor(() => expect(mocked.put).toHaveBeenCalledWith('/models/defaults', { effort: 'high' }));
  });

  it('has nothing to make default while the thread follows the default', () => {
    render(wrap(<Foot value={null} />));
    const foot = within(screen.getByTestId('foot'));
    expect(foot.queryByRole('button', { name: /the default$/ })).toBeNull();
    expect(foot.getByRole('button', { name: 'Open in Settings' })).toBeTruthy();
  });

  it('Open in Settings goes to the row and highlights it', () => {
    render(wrap(<Foot value="high" />));
    fireEvent.click(within(screen.getByTestId('foot')).getByRole('button', { name: 'Open in Settings' }));
    expect(navigateSpy).toHaveBeenCalledWith(
      expect.objectContaining({ params: { group: 'models' }, hash: 'effortDefault' }),
    );
  });

  it('right-click: Reset to default is off while nothing is changed, Set for this notebook says why', () => {
    render(wrap(<Foot value={null} />));
    const ctx = within(screen.getByTestId('ctx'));
    expect(ctx.getByRole('button', { name: 'Reset to default' })).toBeDisabled();
    expect(ctx.getByRole('button', { name: /Set for this notebook/ })).toBeDisabled();
  });
});

describe('the quick settings panel', () => {
  it('holds the five controls and the private state, and the theme choice is among them', () => {
    render(wrap(<QuickSettings anchor={{ current: document.body }} />));
    const panel = screen.getByLabelText('Quick settings');
    for (const name of [
      'World',
      'Effects',
      'Focus mode',
      'Presentation mode',
      'Do not disturb',
      'Private notebook',
    ])
      expect(within(panel).getByText(name)).toBeTruthy();
    // The world is the theme button that left the title bar: Day, Night, or Day and night.
    fireEvent.click(within(panel).getByRole('radio', { name: 'Night' }));
    expect(usePrefs.getState().prefs.appearance.world).toBe('night');
    expect(within(panel).getByText('Open a notebook to see it.')).toBeTruthy();
  });
});
