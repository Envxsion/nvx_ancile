/**
 * ST1a: the Settings screen as a person meets it. A new person sees the essentials and nothing else; a
 * section opens and stays open; a change shows its dot, its count and its Undo; search finds a row from
 * plain words; a link lands on its row; Core being away makes follow-you rows read-only; a help mark opens
 * and closes; a private notebook's note shows.
 */
import { groupById, REGISTRY, SETTING_GROUPS, sectionAddress } from '@nvx/contracts/settings-registry';
import * as Tooltip from '@radix-ui/react-tooltip';
import { QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { read } from './tokenCss';

const route = vi.hoisted(() => ({ group: 'look', hash: '' }));
vi.mock('@tanstack/react-router', () => ({
  useNavigate: () => vi.fn(),
  useSearch: () => ({}),
  useParams: () => ({ group: route.group }),
  useRouterState: ({ select }: { select: (s: { location: { hash: string } }) => unknown }) =>
    select({ location: { hash: route.hash } }),
  Link: ({
    children,
    className,
    ...rest
  }: {
    children: ReactNode;
    className?: string;
    'data-active'?: boolean;
  }) => (
    <a href="#x" className={className} data-active={rest['data-active']}>
      {children}
    </a>
  ),
}));
vi.mock('../src/lib/api', async (importOriginal) => {
  const real = await importOriginal<typeof import('../src/lib/api')>();
  const reply = (path: string) =>
    Promise.resolve(path.startsWith('/settings/changes') ? { changes: [], next: null } : {});
  return {
    ...real,
    api: { get: vi.fn(reply), post: vi.fn(reply), put: vi.fn(reply), patch: vi.fn(reply), del: vi.fn(reply) },
  };
});

import { DEFAULT_PREFERENCES } from '@nvx/contracts/prefs';
import { useConnection } from '../src/lib/connection';
import { queryClient } from '../src/lib/query';
import { GroupPage } from '../src/routes/settings/GroupPage';
import { SearchResults } from '../src/routes/settings/SearchResults';
import { SettingsScreen } from '../src/routes/settings/Settings';
import { useChangeLog } from '../src/settings/changeLog';
import { usePrefs } from '../src/state/prefs';
import { CORE_ARTICLES } from './guideCore';
import { Rows } from './settingsRows';

const wrap = (ui: ReactNode) =>
  render(
    <QueryClientProvider client={queryClient}>
      <Tooltip.Provider>{ui}</Tooltip.Provider>
    </QueryClientProvider>,
  );
const flags = { away: false, privateOpen: false };
const page = (id: string, target: Parameters<typeof GroupPage>[0]['target'] = null, f = flags) =>
  wrap(
    <GroupPage
      group={groupById(id) as NonNullable<ReturnType<typeof groupById>>}
      flags={f}
      target={target}
    />,
  );

beforeEach(() => {
  queryClient.clear();
  localStorage.clear();
  route.group = 'look';
  route.hash = '';
  usePrefs.setState({ prefs: DEFAULT_PREFERENCES, changedAt: 0 });
  useChangeLog.setState({ entries: [] });
  useConnection.setState({ status: 'online', failures: 0, since: null });
  Element.prototype.scrollIntoView = vi.fn();
  Element.prototype.scrollTo = vi.fn() as never;
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
});

describe('a new person', () => {
  it('sees the essentials, folded sections and no sign that anything changed', () => {
    const { container } = page('look');
    for (const name of ['World', 'Effects', 'Size']) expect(screen.getByText(name)).toBeInTheDocument();
    expect(container.querySelector('[data-changed]')).toBeNull();
    for (const fold of container.querySelectorAll('.st-fold'))
      expect(fold).toHaveAttribute('aria-expanded', 'false');
    expect(screen.getByRole('button', { name: /Show advanced/ })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Put back the defaults/ })).toBeNull();
  });

  it('shows at most five essentials in every built group', () => {
    for (const id of ['look', 'reading', 'accessibility', 'notifications']) {
      const { container, unmount } = page(id);
      // The essentials are the cards at the head of the stack (each an essential row drawn as a section).
      const first = container.querySelector('.st-sections');
      expect(first?.querySelectorAll(':scope > .st-col > .st-card').length, id).toBeLessThanOrEqual(5);
      unmount();
    }
  });
});

describe('sections and advanced', () => {
  it('opens a section when asked, and keeps it open the next time', () => {
    const first = page('look');
    fireEvent.click(screen.getByRole('button', { name: /Theme details/ }));
    expect(screen.getByRole('button', { name: /Theme details/ })).toHaveAttribute('aria-expanded', 'true');
    first.unmount();
    page('look');
    expect(screen.getByRole('button', { name: /Theme details/ })).toHaveAttribute('aria-expanded', 'true');
  });

  it('adds the advanced rows only on request', () => {
    page('look');
    expect(screen.queryByText('Custom CSS')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /Show advanced/ }));
    expect(screen.getAllByRole('button', { name: /Custom CSS/ }).length).toBeGreaterThan(0);
    expect(screen.getByRole('button', { name: /Hide advanced/ })).toBeInTheDocument();
  });

  it('lands a link on its row: opens the section and advanced, and pulses it once', () => {
    page('look', { rowId: 'look.lamp.clock', token: 1 });
    expect(screen.getByRole('button', { name: /Layout and bars/ })).toHaveAttribute('aria-expanded', 'true');
    const row = document.getElementById('lamp-clock');
    expect(row).not.toBeNull();
    expect(row).toHaveAttribute('data-arrive');
    expect(Element.prototype.scrollIntoView).toHaveBeenCalled();
  });
});

describe('a change', () => {
  it('shows its dot, the day’s count and Undo, and Undo puts it back', async () => {
    route.group = 'look';
    wrap(<SettingsScreen />);
    expect(screen.queryByText(/changes? today/)).toBeNull();
    const slider = screen.getByRole('slider', { name: 'Size' });
    await act(async () => {
      fireEvent.change(slider, { target: { value: '1.2' } });
    });
    expect(usePrefs.getState().prefs.appearance.zoom).toBe(1.2);
    expect(slider.closest('.st-row')).toHaveAttribute('data-changed');
    expect(screen.getByText('1 change today')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Review' }));
    const panel = await screen.findByRole('complementary', { name: 'Changes' });
    expect(within(panel).getByText(/Size: 100% to 120%/)).toBeInTheDocument();
    await act(async () => {
      fireEvent.click(within(panel).getByRole('button', { name: 'Undo' }));
    });
    expect(usePrefs.getState().prefs.appearance.zoom).toBe(1);
  });

  it('says Changed in a word (never a dot), and the row has a Reset that puts only it back', async () => {
    route.group = 'look';
    const { container } = wrap(<SettingsScreen />);
    // Nothing has changed: no badge, no Reset on the row.
    expect(container.querySelector('.st-changed')).toBeNull();
    expect(screen.queryByRole('button', { name: /Put Size back to its default/ })).toBeNull();
    await act(async () => {
      fireEvent.change(screen.getByRole('slider', { name: 'Size' }), { target: { value: '1.2' } });
    });
    const row = container.querySelector('[data-setting="look.size"]') as HTMLElement;
    expect(row.querySelector('.st-changed')).toHaveTextContent('Changed');
    // The old dot was a pseudo-element on the row: it must not come back.
    expect(read('../src/styles/settings.css')).not.toMatch(/\.st-row\[data-changed\]::before/);
    const reset = within(row).getByRole('button', { name: 'Put Size back to its default' });
    expect(reset).toHaveTextContent('Reset');
    await act(async () => {
      fireEvent.click(reset);
    });
    expect(usePrefs.getState().prefs.appearance.zoom).toBe(1);
    expect(container.querySelector('.st-changed')).toBeNull();
  });

  it('draws each essential as a section of its own, with its name and one line as the header', () => {
    route.group = 'look';
    const { container } = wrap(<SettingsScreen />);
    const cards = container.querySelectorAll('.st-sections > .st-col > .st-card');
    expect([...cards].map((c) => c.getAttribute('data-setting'))).toEqual([
      'look.world',
      'look.schedule',
      'look.themes',
      'look.effects',
      'look.size',
    ]);
    const effects = container.querySelector('[data-setting="look.effects"]') as HTMLElement;
    // Its address still works (#effects), and the header is a heading with a caption under it.
    expect(effects.id).toBe('effects');
    expect(within(effects).getByRole('heading', { level: 3, name: /Effects/ })).toBeInTheDocument();
    expect(effects.querySelector('.ap-section__caption')).toHaveTextContent(/How richly blur/);
  });

  it('keeps Put back the defaults in the page header, not floating', async () => {
    route.group = 'look';
    const { container } = wrap(<SettingsScreen />);
    await act(async () => {
      fireEvent.change(screen.getByRole('slider', { name: 'Size' }), { target: { value: '1.2' } });
    });
    const button = screen.getByRole('button', { name: /Put back the defaults/ });
    expect(button.closest('.st-head')).not.toBeNull();
    expect(container.querySelector('.st-head')?.parentElement?.classList.contains('st-page')).toBe(true);
  });
});

describe('search', () => {
  it('finds a row from plain words and shows its control live', () => {
    wrap(<SearchResults q="text is too small at night" flags={flags} onLeave={() => undefined} />);
    expect(screen.getByRole('slider', { name: 'Size' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: /Results for/ })).toBeInTheDocument();
  });

  it('says nothing matches, offers the nearest rows, and offers the guide for a question', () => {
    const none = wrap(<SearchResults q="quantum mode" flags={flags} onLeave={() => undefined} />);
    expect(screen.getByText(/Nothing matches/)).toBeInTheDocument();
    expect(screen.getByText('Closest:')).toBeInTheDocument();
    none.unmount();
    wrap(
      <SearchResults q="why does the text look smaller at night?" flags={flags} onLeave={() => undefined} />,
    );
    expect(screen.getByRole('button', { name: /Look in the guide/ })).toBeInTheDocument();
  });
});

describe('Core away', () => {
  it('keeps a change to a row that follows you and says it applies when Core is back (ST1c)', () => {
    wrap(<Rows ids={['reading.textSize', 'look.size']} away />);
    const follows = screen.getByRole('slider', { name: 'Text size' });
    const device = screen.getByRole('slider', { name: 'Size' });
    expect(follows.closest('fieldset')).not.toBeDisabled();
    expect(device.closest('fieldset')).not.toBeDisabled();
    expect(screen.queryByText('Applies when Ancile’s core is back')).toBeNull();
    act(() => {
      useConnection.setState({ status: 'offline' });
      usePrefs.getState().set('reading', { size: 18 });
    });
    expect(screen.getByText('Applies when Ancile’s core is back')).toBeInTheDocument();
  });

  it('still waits on a privacy or safety row, and on a value Core holds', () => {
    wrap(<Rows ids={['privacy.preset']} away />);
    const row = document.querySelector('[data-setting="privacy.preset"]');
    expect(row?.querySelector('fieldset')).toBeDisabled();
  });

  it('says so once, at the top of the screen', () => {
    useConnection.setState({ status: 'offline' });
    wrap(<SettingsScreen />);
    expect(document.getElementById('st-away')).toHaveTextContent(/core is away/);
  });
});

describe('a private notebook', () => {
  it('is named on the rows it changes, and only while one is in play', () => {
    const { unmount } = wrap(<Rows ids={['notifications.kind.approvals']} privateOpen />);
    expect(screen.getByText(/private notebook needs you/)).toBeInTheDocument();
    unmount();
    wrap(<Rows ids={['notifications.kind.approvals']} />);
    expect(screen.queryByText(/private notebook needs you/)).toBeNull();
  });
});

describe('a help mark', () => {
  it('opens on a click with the quick read and a way into the guide, and closes on Esc', async () => {
    wrap(<Rows ids={['look.surfaces']} />);
    const mark = screen.getByRole('button', { name: 'About Surfaces' });
    fireEvent.click(mark);
    expect(await screen.findByText('Read more in the guide')).toBeInTheDocument();
    expect(screen.getByText(/Glass blurs what is behind a panel/)).toBeInTheDocument();
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
    expect(screen.queryByText('Read more in the guide')).toBeNull();
  });

  it('is on complex rows only', () => {
    wrap(<Rows ids={['look.world', 'look.grain']} />);
    expect(screen.queryByRole('button', { name: 'About World' })).toBeNull();
    expect(screen.getByRole('button', { name: 'About Film grain' })).toBeInTheDocument();
  });
});

describe('the guide behind the help marks', () => {
  it('has the article and the heading for every complex row of every group', () => {
    const built = SETTING_GROUPS.map((g) => g.id);
    for (const e of REGISTRY.filter((r) => built.includes(r.group) && r.complex)) {
      const [article, anchor] = e.guide.split('#');
      const found = CORE_ARTICLES.find((a) => a.id === article);
      expect(found, `${e.id} -> ${e.guide}`).toBeDefined();
      const headings = [...(found?.body ?? '').matchAll(/^###? (.+)$/gm)].map((m) =>
        sectionAddress(m[1] as string),
      );
      expect(headings, `${e.id} -> ${e.guide}`).toContain(anchor);
    }
  });
});
