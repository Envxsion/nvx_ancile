/**
 * ------------------------------------------------------------------
 *  Title    |  Tests: PX1's drawn details (needle, lamps, the start, fold)
 *  Ref      |  PX1 §3
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  The needle reads the same value as the bar and says it
 *           |  in words; each lamp is a labelled image that exists
 *           |  only while lit; the start shows every service with its
 *           |  state, a dark one with its reason and what to do, and
 *           |  leaves by itself once all are lit; the fold plays the
 *           |  transform intent, or a fade under Reduced motion.
 * ------------------------------------------------------------------
 */

vi.mock('@tanstack/react-router', () => ({
  useNavigate: () => vi.fn(),
  useRouterState: () => undefined,
  Link: ({ children }: { children: ReactNode }) => <a href="#x">{children}</a>,
}));
vi.mock('../../src/lib/api', async (importOriginal) => {
  const real = await importOriginal<typeof import('../../src/lib/api')>();
  return { ...real, api: { get: vi.fn(), post: vi.fn(), put: vi.fn(), patch: vi.fn(), del: vi.fn() } };
});

import type { ServiceHealthView } from '@nvx/contracts';
import { TooltipProvider } from '@radix-ui/react-tooltip';
import { QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { StartingGate } from '../../src/app/StartingGate';
import { StartingLights } from '../../src/app/StartingLights';
import { rowsOf } from '../../src/app/startingState';
import { api } from '../../src/lib/api';
import { queryClient } from '../../src/lib/query';
import { LampStrip } from '../../src/shell/Lamps';
import { lampsOf } from '../../src/shell/lampState';
import { arcPath, Meter, needleDeg } from '../../src/usage/Meter';
import { flipFrom } from '../../src/workspace/foldMotion';

const get = api.get as unknown as ReturnType<typeof vi.fn>;

/* ---- the needle ------------------------------------------------------------------------------ */

describe('the needle (the instrument, not a second one)', () => {
  it('reads the value as a meter, in words, and turns from -90 to +90 degrees', () => {
    const { container } = render(<Meter form="needle" percent={50} label="Week: 50% used" />);
    const m = screen.getByRole('meter', { name: 'Week: 50% used' });
    expect(m).toHaveAttribute('aria-valuenow', '50');
    expect(container.querySelector<HTMLElement>('.u-needle__hand')?.style.transform).toBe('rotate(0deg)');
    expect(needleDeg(0)).toBe(-90);
    expect(needleDeg(100)).toBe(90);
    expect(needleDeg(250)).toBe(90);
  });

  it('draws a red zone from the "over" line, which is also a thicker arc', () => {
    const { container } = render(<Meter form="needle" percent={95} label="x" />);
    const zone = container.querySelector('.u-needle__zone');
    expect(zone?.getAttribute('d')).toBe(arcPath(90, 100));
    expect(container.querySelector('.u-needle')).toHaveAttribute('data-tone', 'over');
  });

  it('draws no needle, and says so, when nothing is reported', () => {
    const { container } = render(<Meter form="needle" percent={null} label="Week" />);
    expect(screen.queryByRole('meter')).toBeNull();
    expect(container.querySelector('.u-needle__hand')).toBeNull();
    expect(screen.getByText('Week: not reported')).toBeInTheDocument();
  });

  it('keeps the bar for everything that did not ask for a needle', () => {
    const { container } = render(<Meter percent={30} label="Context" />);
    expect(container.querySelector('.u-meter')).not.toBeNull();
    expect(container.querySelector('.u-needle')).toBeNull();
  });
});

/* ---- lamps -------------------------------------------------------------------------------------- */

describe('lamps as drawn', () => {
  const none = {
    agentsRunning: 0,
    cloudModel: null,
    network: 0,
    microphone: 0,
    camera: 0,
    privateHeld: false,
  };

  it('draw nothing at all while nothing is happening', () => {
    const { container } = render(<LampStrip lamps={lampsOf(none)} />);
    expect(container).toBeEmptyDOMElement();
  });

  it('label each lit lamp as an image, in a polite status group', () => {
    render(
      <TooltipProvider>
        <LampStrip lamps={lampsOf({ ...none, microphone: 1, agentsRunning: 2 })} />
      </TooltipProvider>,
    );
    expect(screen.getByRole('status', { name: 'In use now' })).toBeInTheDocument();
    expect(screen.getByRole('img', { name: 'Microphone in use' })).toHaveAttribute('data-lamp', 'microphone');
    expect(screen.getByRole('img', { name: '2 agents running' })).toBeInTheDocument();
    expect(screen.queryByRole('img', { name: 'Camera in use' })).toBeNull();
  });

  it('give every lit lamp a keyboard stop, so its tooltip can be read', () => {
    render(
      <TooltipProvider>
        <LampStrip lamps={lampsOf({ ...none, camera: 1 })} />
      </TooltipProvider>,
    );
    expect(screen.getByRole('img', { name: 'Camera in use' })).toHaveAttribute('tabindex', '0');
  });
});

/* ---- the start ------------------------------------------------------------------------------------ */

const svc = (service: string, over: Partial<ServiceHealthView> = {}): ServiceHealthView => ({
  service,
  status: 'ok',
  consecutive_failures: 0,
  last_ok_at: '2026-11-09T01:00:00.000Z',
  last_error: null,
  needs_attention: false,
  remediation: null,
  restarts: [],
  latency_ms: 12,
  restartable: false,
  ...over,
});
const starting = (service: string) =>
  svc(service, { status: 'down', last_ok_at: null, consecutive_failures: 0, latency_ms: null });

describe('starting as light', () => {
  it('lists Core and every service with a state in words, a dark one with its reason and what to do', () => {
    const open = vi.fn();
    render(
      <StartingLights
        contained
        onOpen={open}
        rows={rowsOf([
          svc('postgres'),
          starting('controller'),
          svc('knowledge', {
            status: 'down',
            last_ok_at: null,
            consecutive_failures: 5,
            last_error: 'Port 8000 is taken.',
            remediation: 'Close the other program, then start again.',
          }),
        ])}
      />,
    );
    const rows = screen.getAllByRole('listitem');
    expect(rows.map((r) => r.getAttribute('data-light'))).toEqual(['lit', 'lit', 'coming', 'dark']);
    expect(screen.getByText('Not running')).toBeInTheDocument();
    expect(screen.getByText(/Port 8000 is taken\. Close the other program/)).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('1 part is not running');
    fireEvent.click(screen.getByRole('button', { name: 'Open NVX Ancile' }));
    expect(open).toHaveBeenCalledOnce();
  });
});

describe('the start gate', () => {
  beforeEach(() => {
    queryClient.clear();
    get.mockReset();
  });
  afterEach(() => vi.useRealTimers());
  const mount = () =>
    render(
      <QueryClientProvider client={queryClient}>
        <StartingGate />
      </QueryClientProvider>,
    );
  const health = (...services: ServiceHealthView[]) => ({
    services,
    restart_adapter: 'process',
    interval_s: 15,
    restart_after: 3,
  });

  it('stays out of the way when every service already answers', async () => {
    get.mockResolvedValue(health(svc('postgres'), svc('knowledge')));
    mount();
    await act(async () => undefined);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('stays out of the way when health cannot be read', async () => {
    get.mockRejectedValue(new Error('away'));
    mount();
    await act(async () => undefined);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('comes up while a service is coming and leaves once all are lit', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    get.mockResolvedValue(health(svc('postgres'), starting('knowledge')));
    mount();
    expect(await screen.findByRole('dialog', { name: 'Starting NVX Ancile' })).toBeInTheDocument();
    get.mockResolvedValue(health(svc('postgres'), svc('knowledge')));
    await act(async () => void vi.advanceTimersByTime(1600));
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('Everything is ready.'));
    await act(async () => void vi.advanceTimersByTime(1000));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });
});

/* ---- fold ---------------------------------------------------------------------------------------------- */

describe('fold and unfold motion', () => {
  const box = (left: number, top: number, width: number, height: number) =>
    ({
      left,
      top,
      width,
      height,
      right: left + width,
      bottom: top + height,
      x: left,
      y: top,
      toJSON: () => ({}),
    }) as DOMRect;

  afterEach(() => {
    document.documentElement.removeAttribute('data-motion');
    document.documentElement.removeAttribute('data-fid');
  });

  function card() {
    const el = document.createElement('button');
    el.getBoundingClientRect = () => box(100, 760, 120, 24);
    const animate = vi.fn(
      (_frames: Keyframe[], _opts?: KeyframeAnimationOptions) =>
        ({ finished: Promise.resolve() }) as unknown as Animation,
    );
    el.animate = animate as unknown as typeof el.animate;
    return { el, animate };
  }

  it('plays the transform intent from the pane’s box to the card with translate and scale', () => {
    const { el, animate } = card();
    expect(flipFrom(el, { left: 300, top: 40, width: 520, height: 700 })).toBe(true);
    const frames = animate.mock.calls[0]?.[0] as Keyframe[];
    expect(frames).toHaveLength(2);
    expect(frames[0]).toHaveProperty('translate');
    expect(frames[0]).toHaveProperty('scale');
    expect(frames[1]).toMatchObject({ translate: '0px 0px', scale: '1 1', opacity: 1 });
  });

  it('is a fade, with no travel, under Reduced motion', () => {
    document.documentElement.dataset.motion = 'reduced';
    const { el, animate } = card();
    expect(flipFrom(el, { left: 300, top: 40, width: 520, height: 700 })).toBe(true);
    const frames = animate.mock.calls[0]?.[0] as Keyframe[];
    expect(frames[0]).not.toHaveProperty('translate');
    expect(frames[0]).toMatchObject({ opacity: 0 });
    expect(frames[1]).toMatchObject({ opacity: 1 });
  });

  it('does nothing where the browser cannot animate', () => {
    const el = document.createElement('div');
    el.getBoundingClientRect = () => box(0, 0, 10, 10);
    (el as { animate?: unknown }).animate = undefined;
    expect(flipFrom(el, { left: 0, top: 0, width: 5, height: 5 })).toBe(false);
  });
});
