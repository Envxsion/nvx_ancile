/**
 * VB1: how a surface moves. The frame arrives once, bars grow and a line traces, rows fill in turn, a state
 * change settles; in Performance and Reduced motion nothing travels (a fade), in Still nothing moves, and
 * the same host plays all of it as the app mounts it.
 */
import { render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { arriveSurface, growMark, settleElement, traceLine, watchSurface } from '../src/surfaces/motion';

interface Played {
  keyframes: Record<string, unknown>[];
  options: { duration: number; delay?: number };
}

let played: Played[] = [];
let target: Element[] = [];

function install() {
  played = [];
  target = [];
  (Element.prototype as unknown as { animate: unknown }).animate = function (
    this: Element,
    keyframes: Record<string, unknown>[],
    options: Played['options'],
  ) {
    played.push({ keyframes, options });
    target.push(this);
    return { finished: Promise.resolve(), cancel: () => undefined, commitStyles: () => undefined };
  };
}

const root = document.documentElement;
const set = (a: Record<string, string | null>) => {
  for (const [k, v] of Object.entries(a)) v === null ? root.removeAttribute(k) : root.setAttribute(k, v);
};
const transforms = () => played.filter((p) => 'transform' in (p.keyframes[0] ?? {}));
const opacities = () => played.filter((p) => 'opacity' in (p.keyframes[0] ?? {}));

beforeEach(() => {
  install();
  set({ 'data-theme': 'dark', 'data-motion': 'full', 'data-fid': 'balanced' });
});
afterEach(() => {
  (Element.prototype as unknown as { animate?: unknown }).animate = undefined;
  set({ 'data-theme': null, 'data-motion': null, 'data-fid': null });
});

describe('the surface motion helpers', () => {
  it('arrives with a short settle in full motion, and only fades in Performance and Reduced motion', () => {
    const el = document.createElement('figure');
    arriveSurface(el);
    expect(transforms().length).toBe(1);
    expect(opacities().length).toBe(1);

    // A fresh element each time: one already moving is picked up from where it is (interrupt), as in the app.
    played = [];
    set({ 'data-fid': 'performance' });
    arriveSurface(document.createElement('figure'));
    expect(transforms()).toHaveLength(0);
    expect(opacities()).toHaveLength(1);

    played = [];
    set({ 'data-fid': 'balanced', 'data-motion': 'reduced' });
    arriveSurface(document.createElement('figure'));
    expect(transforms()).toHaveLength(0);
    expect(opacities()).toHaveLength(1);
    expect(opacities()[0]?.options.duration).toBeLessThanOrEqual(120);
  });

  it('moves nothing in Still: at most a quick fade', () => {
    set({ 'data-motion': 'still' });
    const el = document.createElement('div');
    arriveSurface(el);
    growMark(el, 'x');
    settleElement(el);
    expect(transforms()).toHaveLength(0);
  });

  it('grows a bar from its own edge, and fades where nothing travels', () => {
    const bar = document.createElement('div');
    growMark(bar, 'x');
    const t = transforms()[0];
    expect(String(t?.keyframes[0]?.transform)).toContain('scale(0');
    played = [];
    set({ 'data-fid': 'performance' });
    growMark(document.createElement('div'), 'y');
    expect(transforms()).toHaveLength(0);
    expect(opacities()).toHaveLength(1);
  });

  it('traces a line with one clip-path, a fade in Reduced motion, and no reveal in Still', () => {
    const line = document.createElement('div');
    traceLine(line);
    expect(played.filter((p) => 'clipPath' in (p.keyframes[0] ?? {}))).toHaveLength(1);
    played = [];
    set({ 'data-motion': 'reduced' });
    traceLine(line);
    expect(played.filter((p) => 'clipPath' in (p.keyframes[0] ?? {}))).toHaveLength(0);
    expect(opacities()).toHaveLength(1);
    played = [];
    set({ 'data-motion': 'still' });
    traceLine(line);
    expect(played.filter((p) => 'clipPath' in (p.keyframes[0] ?? {}))).toHaveLength(0);
    expect(transforms()).toHaveLength(0);
  });
});

describe('watching a surface frame', () => {
  const flush = () => new Promise<void>((r) => setTimeout(r, 0));

  it('plays the frame once per surface, then each mark and row as it appears, and a state change', async () => {
    const frame = document.createElement('figure');
    document.body.append(frame);
    const stop = watchSurface(frame, 'sf_a');
    expect(opacities()).toHaveLength(1);

    // A chart arrives later (its data was asked for): its bars grow, in order.
    const plot = document.createElement('div');
    plot.innerHTML =
      '<svg><rect data-draw="x"></rect><rect data-draw="x"></rect></svg><ul><li data-row></li><li data-row></li></ul>';
    frame.append(plot);
    await flush();
    expect(new Set(target.filter((e) => e.matches('[data-draw]'))).size).toBe(2);
    expect(new Set(target.filter((e) => e.matches('[data-row]'))).size).toBe(2);

    // A step moves from waiting to doing: its mark settles.
    const step = document.createElement('li');
    step.className = 'sf-plan__step';
    step.dataset.state = 'waiting';
    step.innerHTML = '<span class="sf-plan__mark"></span>';
    frame.append(step);
    await flush();
    played = [];
    target = [];
    step.dataset.state = 'doing';
    await flush();
    expect(target.some((e) => e.classList.contains('sf-plan__mark'))).toBe(true);
    stop();

    // The same surface arriving again (scrolled back into view) does not play its frame again.
    played = [];
    const again = document.createElement('figure');
    document.body.append(again);
    watchSurface(again, 'sf_a')();
    expect(played).toHaveLength(0);
  });

  it('is the host that plays it: a stored surface draws and arrives as the app mounts it', async () => {
    const { SurfaceHost } = await import('../src/surfaces/SurfaceHost');
    const surface = {
      id: 'sf_motion_host',
      thread_id: 'thr_1',
      notebook_id: null,
      run_id: 'run_1',
      kind: 'choices',
      spec: {
        ask: 'Which one?',
        options: [
          { id: 'a', label: 'A' },
          { id: 'b', label: 'B' },
        ],
        default: 'a',
        wait: true,
      },
      catalog: 0,
      source: 'model',
      private: false,
      tainted: false,
      status: 'waiting',
      wait: true,
      deadline: null,
      behind_gate: false,
      answer: null,
      created_at: '2026-11-25T00:00:00.000Z',
      answered_at: null,
    } as never;
    const { container } = render(<SurfaceHost surface={surface} />);
    expect(container.querySelector('figure.sf')).not.toBeNull();
    expect(target.some((e) => e.matches('figure.sf'))).toBe(true);
    vi.restoreAllMocks();
  });
});
