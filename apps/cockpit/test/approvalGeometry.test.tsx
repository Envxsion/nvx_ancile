/**
 * 30 Nov: on the agents board Decline and Approve once were greyed out under "Something is covering this
 * request" when nothing covered it. The visibility check (app/protected.ts) was handed the card's row of
 * buttons, about 28 px high, and refused it against the 60 px a whole request must be (and the buttons carried no
 * mark, so a real cover was never looked for). It also refused a card below the window's fold in a scrolling
 * tile. Real browser, 1440 x 900, the gallery's board at 360 px: the row was 308 x 28, the card 328 x 120, and the
 * buttons went on and off every second.
 *
 * These tests give the check the board's real geometry (measured, not invented) and hold both halves of the
 * promise: the card is clickable when nothing is on it, and a real overlay still stops it, whether a cover over
 * the button, a transparent cover over the card, or the other button moved over it.
 */
import { QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../src/lib/api', async (importOriginal) => {
  const real = await importOriginal<typeof import('../src/lib/api')>();
  return { ...real, api: { get: vi.fn(), post: vi.fn(), put: vi.fn(), patch: vi.fn(), del: vi.fn() } };
});
vi.mock('@tanstack/react-router', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tanstack/react-router')>()),
  useNavigate: () => vi.fn(),
}));

import type { FleetBoard, FleetCard } from '@nvx/contracts';
import { ANSWER_MIN, hiddenReason, REQUEST_MIN } from '../src/app/protected';
import { BoardView, type BoardViewProps } from '../src/fleet/Board';
import { api } from '../src/lib/api';
import { queryClient } from '../src/lib/query';

const post = api.post as unknown as ReturnType<typeof vi.fn>;

/** The board at 360 px as Chromium laid it out (x, y, width, height), window 1440 x 900. */
const REAL = {
  card: { x: 270, y: 150, w: 328, h: 120 },
  row: { x: 280, y: 232, w: 308, h: 28 },
  decline: { x: 280, y: 232, w: 66, h: 28 },
  approve: { x: 352, y: 232, w: 96, h: 28 },
};
type Box = { x: number; y: number; w: number; h: number };
const domRect = (b: Box) => new DOMRect(b.x, b.y, b.w, b.h);
const inside = (b: Box, x: number, y: number) => x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h;

const realRect = Element.prototype.getBoundingClientRect;
const realCheck = (Element.prototype as { checkVisibility?: unknown }).checkVisibility;

/** Lay the card out as the browser did: jsdom has no layout, so each part is given its measured box. */
function layout(over: Partial<typeof REAL> = {}, win = { w: 1440, h: 900 }) {
  const g = { ...REAL, ...over };
  Object.defineProperty(window, 'innerWidth', { value: win.w, configurable: true });
  Object.defineProperty(window, 'innerHeight', { value: win.h, configurable: true });
  (Element.prototype as { checkVisibility?: () => boolean }).checkVisibility = () => true;
  Element.prototype.getBoundingClientRect = function (this: Element) {
    if (this.matches('li.fl-need')) return domRect(g.card);
    if (this.matches('.fl-act')) return domRect(g.row);
    if (this.textContent === 'Decline' && this.matches('button')) return domRect(g.decline);
    if (this.textContent === 'Approve once' && this.matches('button')) return domRect(g.approve);
    return new DOMRect(0, 0, 0, 0);
  };
  return g;
}

/** What is on top at a point: a stand-in for document.elementFromPoint, which jsdom lacks. */
function topmost(pick: (x: number, y: number) => Element | null) {
  (document as { elementFromPoint?: unknown }).elementFromPoint = pick;
}

const need = (over: Partial<NonNullable<FleetCard['need']>> = {}) =>
  ({
    kind: 'approval',
    approval_id: 'apr_1',
    tier: 'gated',
    tool: 'fs_write',
    action: 'fs.write',
    resource: 'fs:/workspace/team/launch-actions.md',
    why: null,
    expires_at: null,
    more: 0,
    ...over,
  }) as FleetCard['need'];

const approvalCard = (): FleetCard => ({
  run_id: 'run_1',
  kind: 'agent',
  engine: 'gateway',
  models: ['anthropic/claude-sonnet-4.5'],
  column: 'needs_you',
  state: 'approval',
  title: 'Kick-off actions',
  notebook_id: 'nb_a',
  notebook_name: 'Fernway',
  notebook_gone: false,
  thread_id: 'thr_1',
  private: false,
  extension_id: null,
  at: new Date().toISOString(),
  active_ms: 1000,
  burst: null,
  need: need(),
});

const board = (): FleetBoard =>
  ({
    columns: (['needs_you', 'working', 'done', 'idle'] as const).map((id) => ({
      id,
      total: id === 'needs_you' ? 1 : 0,
      items: id === 'needs_you' ? [{ type: 'run', card: approvalCard() }] : [],
      more: false,
    })),
    facets: { notebooks: [], engines: [], models: [], kinds: [] },
    capped: false,
  }) as unknown as FleetBoard;

const props = (): BoardViewProps =>
  ({
    phase: 'ready',
    board: board(),
    filters: {},
    onFilters: () => undefined,
    presenting: false,
    now: Date.now(),
    canMore: false,
    onMore: () => undefined,
    onOpen: () => undefined,
    onDismiss: () => undefined,
    onRetry: () => undefined,
  }) as unknown as BoardViewProps;

const show = () =>
  render(
    <QueryClientProvider client={queryClient}>
      <BoardView {...props()} />
    </QueryClientProvider>,
  );

/** Let the first check (250 ms) and a few of the every-second ones run. */
const settle = (ms = 3500) => act(() => void vi.advanceTimersByTime(ms));

const decline = () => screen.getByRole('button', { name: 'Decline' }) as HTMLButtonElement;
const approve = () => screen.getByRole('button', { name: 'Approve once' }) as HTMLButtonElement;

beforeEach(() => {
  vi.useFakeTimers();
  post.mockReset();
  post.mockResolvedValue({ status: 'approved' });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  Element.prototype.getBoundingClientRect = realRect;
  (Element.prototype as { checkVisibility?: unknown }).checkVisibility = realCheck;
  delete (document as { elementFromPoint?: unknown }).elementFromPoint;
  document.body.innerHTML = '';
});

describe('the check was judging the wrong thing', () => {
  it('a row of buttons is never as tall as a request: that is the fault, shown on the measured geometry', () => {
    const g = layout();
    const env = {
      innerWidth: 1440,
      innerHeight: 900,
      elementFromPoint: () => document.body,
      getComputedStyle: () => ({ display: 'block', visibility: 'visible', opacity: '1' }) as never,
    };
    show();
    const row = document.querySelector('.fl-act') as HTMLElement;
    const card = document.querySelector('li.fl-need') as HTMLElement;
    // Asked of the row (what the board did): too small, whatever stands on it.
    expect(g.row.h).toBeLessThan(REQUEST_MIN.height);
    expect(hiddenReason(row, env)).toBe('too_small');
    // Asked of the request, the card: fine.
    expect(g.card.h).toBeGreaterThanOrEqual(REQUEST_MIN.height);
    expect(hiddenReason(card, { ...env, elementFromPoint: (x, y) => elementAt(x, y) ?? card })).toBeNull();
  });
});

/** The buttons as the browser would hit them. */
function elementAt(x: number, y: number): Element | null {
  if (inside(REAL.decline, x, y)) return screen.queryByRole('button', { name: 'Decline' });
  if (inside(REAL.approve, x, y)) return screen.queryByRole('button', { name: 'Approve once' });
  return null;
}

describe('the board card, at its real size, with nothing on it', () => {
  it('leaves Decline and Approve once clickable, and says nothing about a cover', async () => {
    layout();
    topmost((x, y) => elementAt(x, y) ?? document.body);
    show();
    settle();
    expect(decline().disabled).toBe(false);
    expect(approve().disabled).toBe(false);
    expect(screen.queryByRole('alert')).toBeNull();
    fireEvent.click(approve());
    await vi.waitFor(() =>
      expect(post).toHaveBeenCalledWith('/approvals/apr_1', { decision: 'approve', scope: 'once' }),
    );
  });

  it('stays that way for as long as it is looked at: no blinking every second', () => {
    layout();
    topmost((x, y) => elementAt(x, y) ?? document.body);
    show();
    for (let i = 0; i < 6; i++) {
      settle(1000);
      expect(approve().disabled).toBe(false);
      expect(screen.queryByRole('alert')).toBeNull();
    }
  });

  it('marks both answers, so the check looks for what is on top of them', () => {
    layout();
    show();
    expect(decline()).toHaveAttribute('data-protected-action');
    expect(approve()).toHaveAttribute('data-protected-action');
  });

  it('is not refused for sitting below the window, in a tile that scrolls', () => {
    // The tile scrolls as a whole: a card under the fold is simply not in view, as in the gallery's stacked cells.
    layout({
      card: { x: 270, y: 1300, w: 328, h: 120 },
      row: { x: 280, y: 1382, w: 308, h: 28 },
      decline: { x: 280, y: 1382, w: 66, h: 28 },
      approve: { x: 352, y: 1382, w: 96, h: 28 },
    });
    // Whatever is at those points is the window's own end: nothing of the card is there to be covered.
    topmost(() => document.body);
    show();
    settle();
    expect(approve().disabled).toBe(false);
    expect(screen.queryByRole('alert')).toBeNull();
  });
});

describe('a real overlay still stops it', () => {
  const COVERED = /Something is covering this request/;

  it('something drawn over Approve once', () => {
    layout();
    const stray = document.createElement('div');
    topmost((x, y) => (inside(REAL.approve, x, y) ? stray : (elementAt(x, y) ?? document.body)));
    show();
    settle(300);
    expect(approve().disabled).toBe(true);
    expect(decline().disabled).toBe(true);
    expect(screen.getByRole('alert')).toHaveTextContent(COVERED);
    fireEvent.click(approve());
    expect(post).not.toHaveBeenCalled();
  });

  it('a transparent cover over the whole card', () => {
    layout();
    const glass = document.createElement('div');
    topmost(() => glass);
    show();
    settle(300);
    expect(approve().disabled).toBe(true);
    expect(screen.getByRole('alert')).toHaveTextContent(COVERED);
  });

  it('the other answer moved over this one, under the pointer', () => {
    layout();
    // Decline has slid to where Approve once is: a press meant for one would land on the other.
    topmost((x, y) =>
      inside(REAL.approve, x, y)
        ? screen.queryByRole('button', { name: 'Decline' })
        : (elementAt(x, y) ?? document.body),
    );
    show();
    settle(300);
    expect(approve().disabled).toBe(true);
    expect(screen.getByRole('alert')).toHaveTextContent(COVERED);
  });

  it('a cover that arrives later pauses the answers, and they come back when it goes', () => {
    layout();
    let covered = false;
    const stray = document.createElement('div');
    topmost((x, y) => (covered ? stray : (elementAt(x, y) ?? document.body)));
    show();
    settle(1000);
    expect(approve().disabled).toBe(false);
    covered = true;
    settle(1000);
    expect(approve().disabled).toBe(true);
    covered = false;
    settle(1000);
    expect(approve().disabled).toBe(false);
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('a request squeezed to a sliver, or an answer shrunk to a speck', () => {
    layout({ card: { x: 270, y: 150, w: 90, h: 40 } });
    topmost((x, y) => elementAt(x, y) ?? document.body);
    show();
    settle(300);
    expect(approve().disabled).toBe(true);
    cleanup();
    layout({ approve: { x: 352, y: 232, w: 8, h: 8 } });
    show();
    settle(300);
    expect(approve().disabled).toBe(true);
    expect(ANSWER_MIN).toBeLessThanOrEqual(19);
  });
});

describe('the rule itself', () => {
  const make = () => {
    const request = document.createElement('div');
    const area = document.createElement('div');
    const btn = document.createElement('button');
    btn.dataset.protectedAction = '';
    area.appendChild(request);
    request.appendChild(btn);
    document.body.appendChild(area);
    return { area, request, btn };
  };
  /** Every element the button sits in gets reaStyle (the page's own scrolling area is the one that clips). */
  const env = (
    btn: Element,
    areaStyle: Record<string, string>,
    hit: (x: number, y: number) => Element | null,
  ) => ({
    innerWidth: 1000,
    innerHeight: 800,
    elementFromPoint: hit,
    getComputedStyle: (el: Element) => ({
      display: 'block',
      visibility: 'visible',
      opacity: '1',
      ...(el !== btn && el.contains(btn) && el !== document.body ? areaStyle : {}),
    }),
  });
  const box = (b: Box) => () => domRect(b);

  it('a request scrolled out of its area is not shown, so there is nothing to refuse; shown, it is judged', () => {
    const { area, request, btn } = make();
    request.getBoundingClientRect = box({ x: 100, y: 500, w: 300, h: 100 });
    btn.getBoundingClientRect = box({ x: 110, y: 560, w: 90, h: 28 });
    area.getBoundingClientRect = box({ x: 0, y: 0, w: 600, h: 300 });
    const cover = document.createElement('div');
    const scrolling = { overflowY: 'auto', overflowX: 'visible' };
    // Scrolled away (y 500 is under the area's 300): a cover where it would be does not matter.
    expect(
      hiddenReason(
        request,
        env(btn, scrolling, () => cover),
        { scrolls: true },
      ),
    ).toBeNull();
    // The same card scrolled into view, with a cover on its button.
    request.getBoundingClientRect = box({ x: 100, y: 100, w: 300, h: 100 });
    btn.getBoundingClientRect = box({ x: 110, y: 160, w: 90, h: 28 });
    expect(
      hiddenReason(
        request,
        env(btn, scrolling, () => cover),
        { scrolls: true },
      ),
    ).toBe('covered');
    expect(
      hiddenReason(
        request,
        env(btn, scrolling, () => btn),
        { scrolls: true },
      ),
    ).toBeNull();
  });

  it('a button half scrolled out is judged where it can still be pressed', () => {
    const { area, request, btn } = make();
    area.getBoundingClientRect = box({ x: 0, y: 0, w: 600, h: 200 });
    request.getBoundingClientRect = box({ x: 100, y: 120, w: 300, h: 100 });
    // The button spans y 190..218: only its top 10 px are inside the area, so its middle for the check is y 195.
    btn.getBoundingClientRect = box({ x: 110, y: 190, w: 90, h: 28 });
    const seen: number[] = [];
    const hit = (_x: number, y: number) => {
      seen.push(y);
      return btn;
    };
    expect(hiddenReason(request, env(btn, { overflowY: 'hidden' }, hit), { scrolls: true })).toBeNull();
    expect(seen).toEqual([195]);
  });

  it('a dialog does not scroll away: below the window it is refused, as before', () => {
    const { request, btn } = make();
    request.getBoundingClientRect = box({ x: 100, y: 900, w: 300, h: 100 });
    btn.getBoundingClientRect = box({ x: 110, y: 960, w: 90, h: 28 });
    expect(
      hiddenReason(
        request,
        env(btn, {}, () => btn),
      ),
    ).toBe('off_screen');
    expect(
      hiddenReason(
        request,
        env(btn, {}, () => btn),
        { scrolls: true },
      ),
    ).toBeNull();
  });
});
