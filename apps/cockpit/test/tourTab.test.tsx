/**
 * H5a: a tour step can open the side panel on a tab (`tab`), because the thing it lights lives in that tab:
 * the Notes tab, the Repo tab, the Branch tree. The engine opens the panel on it, then waits for the target
 * to draw. A step with no `tab` leaves the panel as it is. The anchors the 0.2.0 tours light that are small
 * enough to draw alone are drawn here too, so a renamed attribute fails beside the tour that names it.
 */
import { Dialog, IconButton, TooltipProvider } from '@nvx/aperture';
import * as Tabs from '@radix-ui/react-tabs';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, render, screen } from '@testing-library/react';
import { Command } from 'cmdk';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@tanstack/react-router', async (importOriginal) => {
  const real = await importOriginal<typeof import('@tanstack/react-router')>();
  return {
    ...real,
    useNavigate: () => vi.fn(() => Promise.resolve()),
    useRouterState: ({ select }: { select: (s: { location: { pathname: string } }) => unknown }) =>
      select({ location: { pathname: '/' } }),
  };
});
vi.mock('../src/flows/api', () => ({ useFlows: () => ({ data: [], isError: false }) }));
vi.mock('../src/lib/data', () => ({
  useNotebooks: () => ({ data: [], isError: false }),
  useThreads: () => ({ data: [], isError: false }),
  useModels: () => ({ data: [], isError: false }),
  useApprovals: () => ({ data: [], isError: false }),
}));
vi.mock('../src/lib/api', async (importOriginal) => {
  const real = await importOriginal<typeof import('../src/lib/api')>();
  return { ...real, api: { get: vi.fn(() => Promise.resolve({})), put: vi.fn(() => Promise.resolve()) } };
});
vi.mock('../src/help/useTourFacts', () => ({
  useTourFacts: () => ({
    ready: true,
    experience: null,
    pro: false,
    desktop: false,
    privateOpen: false,
    models: 1,
    approvals: 0,
    notebooks: 0,
    threads: 0,
    paletteOpen: false,
    paletteScope: 'all',
  }),
  offerGates: () => ({ runActive: false, focus: false, dnd: false, hintsOff: false }),
}));

import { PackSeam } from '../src/handoff/PackSeam';
import { cancelHelp, useHelp } from '../src/help/store';
import { TourOverlay } from '../src/help/TourOverlay';
import { TOURS } from '../src/help/tours';
import type { Tour } from '../src/help/tourTypes';
import { PlanBuildSwitch } from '../src/lab/LabStrip';
import { TABS } from '../src/shell/Drawer';
import { useUi } from '../src/state/ui';

const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
const lit = (name: string) => document.querySelector(`[data-tour="${name}"]`);

const lab = (steps: Tour['steps']): Tour => ({
  id: 'lab',
  title: 'Lab tour',
  minutes: 1,
  start: null,
  steps,
});

beforeEach(() => {
  useHelp.getState().resetHelp();
  cancelHelp();
  useUi.setState({ drawerOpen: false, drawerTab: 'sources' });
});
afterEach(() => {
  act(() => useHelp.setState({ tour: null }));
  cleanup();
  for (const el of document.querySelectorAll('[data-tour]')) el.remove();
  delete TOURS.lab;
  cancelHelp();
});

describe('a step that names a tab', () => {
  it('opens the side panel on that tab before it looks for the target', async () => {
    TOURS.lab = lab([
      { target: 'drawer-notes', tab: 'notes', title: 'Every note is a file', body: 'Each is a file in git.' },
    ]);
    // The tab's own button is drawn only once the panel is open on it: stand in for the drawer.
    const unsub = useUi.subscribe((s) => {
      if (s.drawerOpen && s.drawerTab === 'notes' && !lit('drawer-notes')) {
        const el = document.createElement('button');
        el.dataset.tour = 'drawer-notes';
        document.body.appendChild(el);
      }
    });
    render(
      <QueryClientProvider client={client}>
        <TourOverlay />
      </QueryClientProvider>,
    );
    expect(useUi.getState().drawerOpen).toBe(false);
    act(() => useHelp.getState().startTour('lab'));
    expect(await screen.findByRole('dialog')).toHaveTextContent('Every note is a file');
    expect(useUi.getState().drawerOpen).toBe(true);
    expect(useUi.getState().drawerTab).toBe('notes');
    unsub();
  });

  it('leaves the panel alone when the step names no tab', async () => {
    const el = document.createElement('button');
    el.dataset.tour = 'composer';
    document.body.appendChild(el);
    TOURS.lab = lab([{ target: 'composer', title: 'Ask', body: 'Ask.' }]);
    render(
      <QueryClientProvider client={client}>
        <TourOverlay />
      </QueryClientProvider>,
    );
    act(() => useHelp.getState().startTour('lab'));
    expect(await screen.findByRole('dialog')).toHaveTextContent('Ask');
    expect(useUi.getState().drawerOpen).toBe(false);
  });
});

describe('the anchors the 0.2.0 tours light', () => {
  it('the drawer names the tabs the tours open: Notes, Repo and Branch tree', () => {
    const by = Object.fromEntries(TABS.map((t) => [t.id, t.tour]));
    expect(by.notes).toBe('drawer-notes');
    expect(by.repo).toBe('drawer-repo');
    expect(by.branches).toBe('drawer-branches');
  });

  it('every tab a tour opens is a tab the drawer has', () => {
    for (const t of Object.values(TOURS))
      for (const s of t.steps)
        if (s.tab)
          expect(
            TABS.map((x) => x.id),
            `${t.id}: ${s.title}`,
          ).toContain(s.tab);
  });

  it('the Plan and Build switch lights itself', () => {
    render(
      <TooltipProvider>
        <PlanBuildSwitch
          state={{ mode: 'plan', says: 'Plan', running: false, engine: 'builtin' } as never}
          onChange={() => {}}
        />
      </TooltipProvider>,
    );
    expect(lit('plan-build')).not.toBeNull();
  });

  it('the line that names the pack a thread started from lights itself', () => {
    render(<PackSeam seed={{ written_at: '2026-11-22T01:00:00.000Z', stale: null } as never} />);
    expect(lit('pack-seam')).not.toBeNull();
  });

  // Four anchors sit on a component that passes unknown attributes on to its element. Draw each the way the
  // screen does, so a wrapper that swallowed `data-tour` would show here and not as a tour that floats.
  it('the button beside Sync, the Keystone input, a drawer tab and the handoff dialog pass the anchor on', () => {
    render(
      <div>
        <IconButton type="button" size="xs" label="More ways to sync" data-tour="repo-more" />
        <Command label="Keystone">
          <Command.Input value="" onValueChange={() => undefined} data-tour="keystone-input" />
        </Command>
        <Tabs.Root value="notes">
          <Tabs.List>
            <Tabs.Trigger value="notes" data-tour="drawer-notes">
              Notes
            </Tabs.Trigger>
          </Tabs.List>
        </Tabs.Root>
        <Dialog.Root open>
          <Dialog.Portal>
            <Dialog.Content aria-describedby={undefined} data-tour="handoff-dialog">
              <Dialog.Title>Handoffs</Dialog.Title>
            </Dialog.Content>
          </Dialog.Portal>
        </Dialog.Root>
      </div>,
    );
    for (const name of ['repo-more', 'keystone-input', 'drawer-notes', 'handoff-dialog'])
      expect(lit(name), name).not.toBeNull();
  });
});
