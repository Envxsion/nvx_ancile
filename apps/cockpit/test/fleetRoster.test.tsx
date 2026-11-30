/**
 * ------------------------------------------------------------------
 *  Title    |  The usage roster in the status bar (AB1 item 5)
 *  Ref      |  apps/cockpit/src/fleet/Roster.tsx
 *  ID       |  cockpit/test
 * ------------------------------------------------------------------
 *  Purpose  |  The plans you use, with what is left, quiet at rest:
 *           |  nothing without a plan, at most two in the bar, the
 *           |  rest and the detail in a popover, 12-hour times, a word
 *           |  when a figure is only NVX Ancile's own count, and the
 *           |  plan cards read from the one request Plans already makes.
 * ------------------------------------------------------------------
 */

import type { PlanCardList } from '@nvx/contracts';
import { rosterOf } from '@nvx/contracts';
import { QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../src/lib/api', async (importOriginal) => {
  const real = await importOriginal<typeof import('../src/lib/api')>();
  return { ...real, api: { get: vi.fn(), post: vi.fn(), put: vi.fn(), patch: vi.fn(), del: vi.fn() } };
});
vi.mock('@tanstack/react-router', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tanstack/react-router')>()),
  Link: ({ children, className }: { children: React.ReactNode; className?: string }) => (
    <a href="/settings/models" className={className}>
      {children}
    </a>
  ),
}));

import { planLine, RosterSegment, RosterView, resetWords } from '../src/fleet/Roster';
import { api } from '../src/lib/api';
import { queryClient } from '../src/lib/query';

const get = api.get as unknown as ReturnType<typeof vi.fn>;
const NOW = Date.parse('2026-11-23T10:00:00.000Z');

const quota = (used: number | null, over: Record<string, unknown> = {}) => ({
  id: 'q',
  window: 'session',
  label: null,
  used,
  resets_at: '2026-11-23T12:30:00.000Z',
  state: 'healthy',
  from: 'vendor_report',
  read_at: '2026-11-23T09:59:00.000Z',
  stale: false,
  may_be_lower: false,
  ...over,
});
const card = (id: string, short: string, state: string, quotas: unknown[]) =>
  ({ plan: { id, short, name: `${short} plan` }, state, quotas }) as unknown as PlanCardList['items'][number];

const list = (items: PlanCardList['items']): PlanCardList =>
  ({ items, verdicts: { last_check: null, last_outcome: null } }) as unknown as PlanCardList;

beforeEach(() => {
  get.mockReset();
  queryClient.clear();
});
afterEach(() => cleanup());

describe('the words', () => {
  it('writes a reset time in 12 hours, with the day when it is not today', () => {
    const tz = (iso: string) => resetWords(iso, NOW);
    expect(tz('2026-11-23T12:30:00.000Z')).toMatch(/^\d{1,2}:\d{2} (am|pm)$/);
    expect(tz('2026-11-26T12:30:00.000Z')).toMatch(/^[A-Z][a-z]{2} \d{1,2}:\d{2} (am|pm)$/);
    expect(tz('2026-11-23T12:30:00.000Z')).not.toMatch(/AM|PM|:\d{2}:\d{2}/);
    expect(resetWords(null)).toBeNull();
  });

  it('says what is left, of which window, when it resets, and when the figure may be low', () => {
    const [p] = rosterOf([
      card('claude', 'Claude', 'approaching', [quota(0.85, { window: 'week', may_be_lower: true })]),
    ]);
    const words = planLine(p as never, NOW);
    expect(words).toContain('Claude: 15% of the week left');
    expect(words).toContain('nearly used up');
    expect(words).toContain('may be lower: use outside NVX Ancile is not counted');
  });

  it('never invents a figure', () => {
    const [p] = rosterOf([card('kimi', 'Kimi', 'connected', [])]);
    expect(planLine(p as never, NOW)).toBe('Kimi: no figure yet');
  });
});

describe('the segment', () => {
  it('draws nothing when no plan is in use', () => {
    const { container } = render(<RosterView plans={[]} />);
    expect(container.textContent).toBe('');
  });

  it('shows the two tightest in the bar and the rest only in the popover', () => {
    const plans = rosterOf([
      card('claude', 'Claude', 'connected', [quota(0.38)]),
      card('codex', 'Codex', 'approaching', [quota(0.9)]),
      card('kimi', 'Kimi', 'connected', [quota(0.1, { window: 'day' })]),
    ]);
    render(<RosterView plans={plans} now={NOW} />);
    const seg = screen.getByRole('button', { name: /Plans: Codex: 10%/ });
    expect(seg.textContent).toContain('Codex');
    expect(seg.textContent).toContain('10%');
    expect(seg.textContent).toContain('Claude');
    expect(seg.textContent).not.toContain('Kimi');
    expect(seg.textContent).toContain('+1');
    expect(seg.getAttribute('aria-label')).toContain('Kimi: 90% of the day left');
    fireEvent.click(seg);
    expect(screen.getByText('Plans you use')).toBeTruthy();
    expect(screen.getAllByRole('img', { name: /% used/ })).toHaveLength(3);
    expect(screen.getByText('Open plan limits')).toBeTruthy();
  });

  it('marks a plan that is nearly or wholly used up in words, and one waiting for a report', () => {
    const plans = rosterOf([
      card('claude', 'Claude', 'exhausted', [quota(1)]),
      card('codex', 'Codex', 'waiting', [quota(0.5, { stale: true })]),
    ]);
    render(<RosterView plans={plans} now={NOW} />);
    fireEvent.click(screen.getByRole('button', { name: /Plans:/ }));
    expect(screen.getAllByText(/used up/).length).toBeGreaterThan(0);
    expect(screen.getByText('No figure yet')).toBeTruthy();
  });

  it('reads the plan cards Plans already reads, once, with no timer of its own', async () => {
    const interval = vi.spyOn(globalThis, 'setInterval');
    get.mockResolvedValue(
      list([
        card('claude', 'Claude', 'connected', [quota(0.4)]),
        card('x', 'Sleeper', 'signed_out', [quota(0.2)]),
      ]),
    );
    render(
      <QueryClientProvider client={queryClient}>
        <RosterSegment />
      </QueryClientProvider>,
    );
    await waitFor(() => expect(screen.getByRole('button', { name: /Plans: Claude: 60%/ })).toBeTruthy());
    expect(get).toHaveBeenCalledTimes(1);
    expect(get.mock.calls[0]?.[0]).toBe('/plans');
    expect(screen.queryByText('Sleeper')).toBeNull();
    interval.mockRestore();
  });
});
