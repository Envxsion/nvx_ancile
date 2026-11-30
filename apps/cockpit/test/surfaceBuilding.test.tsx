/**
 * GEN1: the wireframe a surface is drawn as while it is being built. Mounted the way the app mounts it: the thread's
 * own tool step for a surface_emit call, the surface block's place in a live answer, and the component alone in each
 * motion setting. A recorder stands in for the Web Animations API (jsdom has none) so what moves is checked, not guessed.
 */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { act, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AnswerContext } from '../src/lib/threadContext';
import { buildLevel, loopSeconds, playLoop } from '../src/surfaces/building/motion';
import {
  isBuildCall,
  kindFromArgs,
  peekBuildingKind,
  resetBuilding,
  usePending,
} from '../src/surfaces/building/pending';
import { SurfaceBuilding, SurfaceReveal } from '../src/surfaces/building/SurfaceBuilding';
import { SKELETON_KINDS, skeletonFor } from '../src/surfaces/building/skeletons';
import { SurfacePlaceholder } from '../src/surfaces/SurfaceBlock';
import { loadToolStepCards, ToolStep } from '../src/thread/ToolStepLazy';
import type { ToolCall, ToolResult } from '../src/thread/ToolSteps';

await loadToolStepCards();

const root = document.documentElement;
const setAttrs = (a: Record<string, string | null>) => {
  for (const [k, v] of Object.entries(a)) v === null ? root.removeAttribute(k) : root.setAttribute(k, v);
};
const RESET = { 'data-motion': null, 'data-fid': null, 'data-fx': null } as const;

/** What the recorder saw: every element.animate() call. */
interface Seen {
  el: Element;
  keyframes: Keyframe[];
  opts: KeyframeAnimationOptions;
  cancelled: boolean;
  paused: boolean;
}
let seen: Seen[] = [];
const props = () => new Set(seen.flatMap((s) => s.keyframes.flatMap((k) => Object.keys(k))));

beforeEach(() => {
  seen = [];
  resetBuilding();
  setAttrs({ ...RESET });
  (Element.prototype as unknown as { animate: unknown }).animate = function (
    this: Element,
    keyframes: Keyframe[],
    opts: KeyframeAnimationOptions,
  ) {
    const rec: Seen = { el: this, keyframes, opts, cancelled: false, paused: false };
    seen.push(rec);
    return {
      cancel: () => {
        rec.cancelled = true;
      },
      pause: () => {
        rec.paused = true;
      },
      play: () => {
        rec.paused = false;
      },
      finished: Promise.resolve(),
    };
  };
});
afterEach(() => {
  setAttrs({ ...RESET });
  // jsdom has no animate, and the tests that follow expect none
  delete (Element.prototype as unknown as { animate?: unknown }).animate;
  vi.useRealTimers();
});

const call = (id: string, args: unknown, tool = 'surface_emit'): ToolCall => ({
  type: 'tool_call',
  call_id: id,
  tool,
  args,
});
const result = (id: string, ok: boolean, extra: Partial<ToolResult> = {}): ToolResult => ({
  type: 'tool_result',
  call_id: id,
  ok,
  result: ok ? 'ok' : 'it failed',
  ...extra,
});
const FORM = { kind: 'form', spec: { fields: [] } };
const step = (c: ToolCall, r: ToolResult | undefined, live = true, waiting = false) => (
  <ToolStep call={c} result={r} waiting={waiting} folded live={live} />
);
const building = (c: HTMLElement) => c.querySelector('[data-building]') as HTMLElement | null;

describe('what a surface_emit call names', () => {
  it('reads the kind from the arguments, or from the text so far, only once its closing quote has come', () => {
    expect(kindFromArgs({ kind: 'Chart', spec: {} })).toBe('chart');
    expect(kindFromArgs('{"kind":"form","spec":{"fie')).toBe('form');
    expect(kindFromArgs('{"kind":"fo')).toBeNull();
    expect(kindFromArgs('{"ki')).toBeNull();
    expect(kindFromArgs({ kind: '?' })).toBeNull();
    expect(kindFromArgs(undefined)).toBeNull();
    expect(kindFromArgs({ kind: 'x'.repeat(40) })).toBeNull();
  });

  it('takes a call that only asks how a kind is drawn for no build', () => {
    expect(isBuildCall({ kind: '?' })).toBe(false);
    expect(isBuildCall({ kind: 'chart' })).toBe(false); // no spec: it reads the guide
    expect(isBuildCall({ kind: 'chart', spec: {} })).toBe(true);
    expect(isBuildCall('{"kind":"cha')).toBe(true); // half written: it will build
  });
});

describe('the drawings', () => {
  it('has one for each kind, a generic one for the rest, all inside their own frame', () => {
    expect(SKELETON_KINDS.length).toBeGreaterThanOrEqual(14);
    const ids = new Set<string>();
    for (const kind of [...SKELETON_KINDS, 'nonsense', null, undefined, 'a2ui']) {
      const s = skeletonFor(kind);
      ids.add(s.id);
      expect(s.id).toBe(kind && (SKELETON_KINDS as readonly string[]).includes(kind) ? kind : 'generic');
      expect(s.parts.length).toBeGreaterThan(5);
      for (const p of s.parts) {
        if (p.t === 'path') continue;
        expect(p.x, `${s.id} ${p.t} x`).toBeGreaterThanOrEqual(0);
        expect(p.x + p.w, `${s.id} ${p.t} right edge`).toBeLessThanOrEqual(320);
        expect(p.y + p.h, `${s.id} ${p.t} bottom edge`).toBeLessThanOrEqual(s.height);
      }
      expect(loopSeconds(s)).toBeGreaterThan(3);
      expect(loopSeconds(s)).toBeLessThan(12);
    }
    expect(ids.size).toBe(SKELETON_KINDS.length + 1);
  });

  it('draws the same thing every time: nothing is generated', () => {
    expect(JSON.stringify(skeletonFor('form'))).toBe(JSON.stringify(skeletonFor('form')));
  });
});

describe('each setting', () => {
  it('picks a level from the page: Beautiful, Balanced, Performance, Reduced, Still, and the frame governor', () => {
    const ctx = (motion: string, fidelity: string, effects = 'full') =>
      buildLevel({ motion, fidelity, effects } as never);
    expect(ctx('full', 'beautiful')).toBe('full');
    expect(ctx('full', 'balanced')).toBe('light');
    expect(ctx('full', 'beautiful', 'lite')).toBe('light');
    expect(ctx('full', 'performance')).toBe('pulse');
    expect(ctx('reduced', 'beautiful')).toBe('fade');
    expect(ctx('still', 'beautiful')).toBe('still');
  });

  it('Beautiful: the shapes roll and turn, outlines draw, text grows, bars rise, a panel drops, all on one loop', () => {
    setAttrs({ 'data-fid': 'beautiful' });
    const { container } = render(<SurfaceBuilding kind="form" />);
    expect(building(container)?.dataset.level).toBe('full');
    expect(building(container)?.dataset.kind).toBe('form');
    const names = props();
    expect(names.has('transform')).toBe(true);
    expect(names.has('strokeDashoffset')).toBe(true);
    const rolls = seen.filter((s) => s.el.hasAttribute('data-roll'));
    expect(rolls).toHaveLength(3);
    expect(rolls.every((r) => r.keyframes.some((k) => String(k.transform).includes('rotate(-')))).toBe(true);
    const loop = loopSeconds(skeletonFor('form')) * 1000;
    expect(
      seen.every((s) => s.opts.iterations === Number.POSITIVE_INFINITY && s.opts.duration === loop),
    ).toBe(true);
    // Seamless: every part begins and ends hidden or held under the group's fade, which ends at zero.
    const all = seen.find((s) => s.el.hasAttribute('data-all'));
    expect(all?.keyframes.at(0)?.opacity).toBe(0);
    expect(all?.keyframes.at(-1)?.opacity).toBe(0);
  });

  it('Balanced: lighter, with no turning and fewer parts that travel', () => {
    setAttrs({ 'data-fid': 'balanced' });
    const { container } = render(<SurfaceBuilding kind="chart" />);
    expect(building(container)?.dataset.level).toBe('light');
    const rolls = seen.filter((s) => s.el.hasAttribute('data-roll'));
    expect(rolls.some((r) => r.keyframes.some((k) => String(k.transform).includes('rotate(-')))).toBe(false);
    // The bars of the chart fade in rather than rise.
    const rising = seen.filter(
      (s) =>
        (s.el as SVGElement).dataset.t === 'bar' &&
        s.keyframes.some((k) => String(k.transform).includes('scaleY')),
    );
    expect(rising).toHaveLength(0);
  });

  it('Performance: a still wireframe with one slow opacity pulse, and nothing else', () => {
    setAttrs({ 'data-fid': 'performance' });
    const { container } = render(<SurfaceBuilding kind="table" />);
    expect(building(container)?.dataset.level).toBe('pulse');
    expect(seen).toHaveLength(1);
    expect([...props()]).toEqual(['opacity']);
    expect(Number(seen[0]?.opts.duration)).toBeGreaterThanOrEqual(2000);
    // The finished wireframe is there to be pulsed: every part is drawn.
    expect(container.querySelectorAll('[data-part]').length).toBe(skeletonFor('table').parts.length);
  });

  it('Reduced motion: no travel, only a fade', () => {
    setAttrs({ 'data-motion': 'reduced', 'data-fid': 'beautiful' });
    const { container } = render(<SurfaceBuilding kind="plan" />);
    expect(building(container)?.dataset.level).toBe('fade');
    expect(seen.length).toBeGreaterThan(5);
    expect([...props()].filter((p) => p !== 'offset' && p !== 'easing')).toEqual(['opacity']);
  });

  it('Still: the finished wireframe and nothing moves', () => {
    setAttrs({ 'data-motion': 'still' });
    const { container } = render(<SurfaceBuilding kind="plan" />);
    expect(building(container)?.dataset.level).toBe('still');
    expect(seen).toHaveLength(0);
    expect(container.querySelectorAll('[data-part]').length).toBeGreaterThan(5);
  });

  it('follows a setting changed while it plays: the old loop is stopped, the new one begins', async () => {
    setAttrs({ 'data-fid': 'beautiful' });
    const { container } = render(<SurfaceBuilding kind="form" />);
    const first = seen.length;
    expect(first).toBeGreaterThan(5);
    await act(async () => {
      setAttrs({ 'data-fid': 'performance' });
      await Promise.resolve();
    });
    await waitFor(() => expect(building(container)?.dataset.level).toBe('pulse'));
    expect(seen.slice(0, first).every((s) => s.cancelled)).toBe(true);
    expect(seen.slice(first)).toHaveLength(1);
  });

  it('pauses a drawing nobody can see (a hidden tab) and plays on when it is seen again', () => {
    const { container } = render(<SurfaceBuilding kind="form" />);
    const svg = container.querySelector('svg') as unknown as SVGSVGElement;
    const handle = playLoop(svg, 'full', 6);
    const mine = seen.slice(-handle.tracks.length);
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
    document.dispatchEvent(new Event('visibilitychange'));
    expect(mine.every((s) => s.paused)).toBe(true);
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => false });
    document.dispatchEvent(new Event('visibilitychange'));
    expect(mine.every((s) => !s.paused)).toBe(true);
    handle.stop();
    expect(mine.every((s) => s.cancelled)).toBe(true);
  });

  it('works at the narrowest pane to a wide window: the drawing scales with its container and never has a fixed width', () => {
    const css = readFileSync(join(import.meta.dirname, '../src/surfaces/building/building.css'), 'utf8');
    expect(css).toMatch(/\.sb__svg\s*\{[^}]*width:\s*100%/);
    expect(css).toMatch(/@container \(max-width: 220px\)/);
    expect(css).toMatch(/:root\[data-contrast='high'\]/);
    expect(css).toMatch(/:root\[data-targets='large'\]/);
  });
});

describe('what it says to a screen reader', () => {
  it('says "Building a form…" once, politely, and does not say it again as the loop turns', () => {
    vi.useFakeTimers();
    const { container } = render(<SurfaceBuilding kind="form" />);
    const line = () => container.querySelector('[role="status"]')?.textContent;
    expect(line()).toBe('');
    act(() => {
      vi.advanceTimersByTime(400);
    });
    expect(line()).toBe('Building a form…');
    expect(container.querySelector('[role="status"]')?.getAttribute('aria-live')).toBe('polite');
    act(() => {
      vi.advanceTimersByTime(30_000);
    });
    expect(line()).toBe('Building a form…');
    expect(container.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true');
  });

  it('names the kind that is known after a beat, not the generic one', () => {
    vi.useFakeTimers();
    const { container, rerender } = render(<SurfaceBuilding kind={null} />);
    rerender(<SurfaceBuilding kind="chart" />);
    act(() => {
      vi.advanceTimersByTime(400);
    });
    expect(container.querySelector('[role="status"]')?.textContent).toBe('Building a chart…');
  });
});

describe('in a thread: the surface_emit step', () => {
  const kindIs = (c: HTMLElement, kind: string) =>
    waitFor(() => expect(building(c)?.dataset.kind).toBe(kind));

  it('shows from the moment the call starts, generic until the kind is named, then that kind', async () => {
    const { container, rerender } = render(step(call('c1', '{"ki'), undefined));
    await kindIs(container, 'generic');
    expect(container.querySelector('.tool-step')?.getAttribute('data-state')).toBe('running');
    rerender(step(call('c1', '{"kind":"chart","spec":{"vie'), undefined));
    await kindIs(container, 'chart');
    rerender(step(call('c1', FORM), undefined));
    await kindIs(container, 'form');
  });

  it("stays after the call answers, until the surface's own place is drawn, then hands over in the same box", async () => {
    const { container, rerender } = render(step(call('c1', FORM), undefined));
    await kindIs(container, 'form');
    rerender(step(call('c1', FORM), result('c1', true)));
    await kindIs(container, 'form');
    // The answer's block begins: its place takes the kind over and the step lets go.
    const answer = { messageId: 'm1', streaming: true } as never;
    render(
      <AnswerContext.Provider value={answer}>
        <SurfacePlaceholder note="Preparing the question" />
      </AnswerContext.Provider>,
    );
    await waitFor(() => expect(container.querySelector('[data-building]')).toBeNull());
    const place = document.querySelector('.sf[data-state="loading"] [data-building]') as HTMLElement;
    expect(place.dataset.kind).toBe('form');
  });

  it('ends at once on a call that fails, with no flash and the words standing', () => {
    const { container } = render(step(call('c1', FORM), result('c1', false)));
    expect(building(container)).toBeNull();
    expect(container.querySelector('.tool-step')?.getAttribute('data-state')).toBe('failed');
  });

  it('ends at once on a call that was refused', () => {
    const { container } = render(
      step(call('c1', FORM), result('c1', false, { declined_reason: 'You said no' })),
    );
    expect(building(container)).toBeNull();
    expect(container.querySelector('.tool-step')?.getAttribute('data-state')).toBe('declined');
  });

  it('draws nothing while the call waits on a decision, and begins if it is allowed', async () => {
    const { container, rerender } = render(step(call('c1', FORM), undefined, true, true));
    expect(building(container)).toBeNull();
    rerender(step(call('c1', FORM), undefined, true, false));
    await kindIs(container, 'form');
  });

  it('never draws for a plain answer, another tool, a read of how a kind is drawn, or a message from history', () => {
    const other = render(step(call('c2', { file_path: 'a.ts' }, 'Read'), undefined));
    expect(building(other.container)).toBeNull();
    other.unmount();
    const guide = render(step(call('c3', { kind: '?' }), undefined));
    expect(building(guide.container)).toBeNull();
    guide.unmount();
    const old = render(step(call('c4', FORM), undefined, false));
    expect(building(old.container)).toBeNull();
    old.unmount();
    const plain = render(<p>Here is the answer.</p>);
    expect(building(plain.container)).toBeNull();
  });

  it('lets go when the message stops being live, so a lost event never leaves it turning', async () => {
    const { container, rerender } = render(step(call('c1', FORM), undefined));
    await kindIs(container, 'form');
    rerender(step(call('c1', FORM), result('c1', true)));
    await kindIs(container, 'form');
    rerender(step(call('c1', FORM), result('c1', true), false));
    expect(building(container)).toBeNull();
    expect(peekBuildingKind()).toBeNull();
  });

  it('gives up eight seconds after the call answered if the model never wrote the block', async () => {
    const { container, rerender } = render(step(call('c1', FORM), undefined));
    await kindIs(container, 'form');
    vi.useFakeTimers();
    rerender(step(call('c1', FORM), result('c1', true)));
    expect(building(container)).not.toBeNull();
    act(() => {
      vi.advanceTimersByTime(7000);
    });
    expect(building(container)).not.toBeNull();
    act(() => {
      vi.advanceTimersByTime(1500);
    });
    expect(building(container)).toBeNull();
  });

  it('gives a surface that arrives a place with one fade only when a wireframe was shown first', () => {
    render(
      <SurfaceReveal after={false}>
        <p>fine</p>
      </SurfaceReveal>,
    );
    expect(seen).toHaveLength(0);
    render(
      <SurfaceReveal after>
        <p>arrived</p>
      </SurfaceReveal>,
    );
    expect(seen.length).toBeGreaterThan(0);
    expect(props().has('opacity')).toBe(true);
  });
});

describe('the surface block in a live answer: from waiting to the real surface', () => {
  it('shows the wireframe of the call being built while the surface is read, then the surface arrives in the same frame', async () => {
    const { api } = await import('../src/lib/api');
    const { SurfaceBlock } = await import('../src/surfaces/SurfaceBlock');
    const { QueryClient, QueryClientProvider } = await import('@tanstack/react-query');
    const { SURFACE_CATALOG } = await import('@nvx/contracts');
    const { beginBuilding } = await import('../src/surfaces/building/pending');
    const spec = (SURFACE_CATALOG.choices.example as { spec: Record<string, unknown> }).spec;
    const id = 'sf_0123456789abcdef';
    const surface = {
      id,
      thread_id: 'thr_1',
      notebook_id: null,
      run_id: 'run_1',
      kind: 'choices',
      spec,
      catalog: 0,
      source: 'model',
      private: false,
      tainted: false,
      status: 'shown',
      wait: false,
      deadline: null,
      behind_gate: false,
      answer: null,
      created_at: '2026-11-25T01:00:00.000Z',
      answered_at: null,
    };
    let arrive: (s: unknown) => void = () => undefined;
    const spy = vi.spyOn(api, 'get').mockImplementation(
      () =>
        new Promise((res) => {
          arrive = res;
        }) as never,
    );
    beginBuilding('c9', 'choices');
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const answer = { messageId: 'm1', streaming: true } as never;
    const { container } = render(
      <QueryClientProvider client={client}>
        <AnswerContext.Provider value={answer}>
          <SurfaceBlock body={id} />
        </AnswerContext.Provider>
      </QueryClientProvider>,
    );
    const place = container.querySelector('.sf[data-state="loading"] [data-building]') as HTMLElement;
    expect(place.dataset.kind).toBe('choices');
    expect(container.querySelector('[data-reveal]')).toBeNull();
    // The call's wireframe has handed over to this place: nothing else is left turning.
    expect(peekBuildingKind()).toBeNull();
    await act(async () => {
      arrive(surface);
      await Promise.resolve();
    });
    await waitFor(() => expect(container.querySelector('[data-building]')).toBeNull());
    expect(container.querySelector('[data-reveal] .sf')).not.toBeNull();
    // One arrival: the same fade the bar uses, played once.
    expect(props().has('opacity')).toBe(true);
    spy.mockRestore();
  });

  it('draws no wireframe for a surface that is already there when its block is drawn', async () => {
    const { api } = await import('../src/lib/api');
    const { SurfaceBlock } = await import('../src/surfaces/SurfaceBlock');
    const { QueryClient, QueryClientProvider } = await import('@tanstack/react-query');
    const { SURFACE_CATALOG } = await import('@nvx/contracts');
    const spec = (SURFACE_CATALOG.choices.example as { spec: Record<string, unknown> }).spec;
    const id = 'sf_0123456789abcdef';
    const stored = {
      id,
      thread_id: 'thr_1',
      notebook_id: null,
      run_id: 'run_1',
      kind: 'choices',
      spec,
      catalog: 0,
      source: 'model',
      private: false,
      tainted: false,
      status: 'shown',
      wait: false,
      deadline: null,
      behind_gate: false,
      answer: null,
      created_at: '2026-11-25T01:00:00.000Z',
      answered_at: null,
    };
    const spy = vi.spyOn(api, 'get').mockResolvedValue(stored as never);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    // A message read from history: not streaming, so a quick read never flashes a wireframe.
    const { container } = render(
      <QueryClientProvider client={client}>
        <SurfaceBlock body={id} />
      </QueryClientProvider>,
    );
    await waitFor(() => expect(container.querySelector('.sf [data-kind]')).not.toBeNull());
    expect(container.querySelector('.sb svg')).toBeNull();
    spy.mockRestore();
  });
});

describe('in the Ctrl+K bar', () => {
  it('holds the box its kind reserves with the wireframe of that kind while the host loads, then draws the surface', async () => {
    const { SurfaceAnswer } = await import('../src/keystone/SurfaceAnswer');
    const { QueryClient, QueryClientProvider } = await import('@tanstack/react-query');
    const { SURFACE_CATALOG } = await import('@nvx/contracts');
    const spec = (SURFACE_CATALOG.choices.example as { spec: Record<string, unknown> }).spec;
    const item = {
      surface: {
        id: 'sf_0123456789abcdef',
        thread_id: null,
        notebook_id: null,
        run_id: null,
        kind: 'choices',
        spec,
        catalog: 0,
        source: 'model',
        private: false,
        tainted: false,
        status: 'shown',
        wait: false,
        deadline: null,
        behind_gate: false,
        answer: null,
        created_at: '2026-11-25T01:00:00.000Z',
        answered_at: null,
      },
      box: 'regular',
      rung: 3,
      line: null,
      view: null,
      data: [],
      done: true,
    } as never;
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const { container } = render(
      <QueryClientProvider client={client}>
        <SurfaceAnswer item={item} />
      </QueryClientProvider>,
    );
    const frame = container.querySelector('.keystone__surface') as HTMLElement;
    expect(frame.dataset.box).toBe('regular');
    // The host is a chunk of its own: until it is in, the box holds the choices wireframe.
    const wait = container.querySelector('.sf[data-state="loading"] [data-building]') as HTMLElement;
    expect(wait.dataset.kind).toBe('choices');
    await waitFor(() => expect(container.querySelector('[data-building]')).toBeNull());
    expect(container.querySelector('.keystone__surface .sf')).not.toBeNull();
  });
});

describe('a view that is loading', () => {
  it('holds the plain well back for a blink and then draws the wireframe, so a quick read never flashes', () => {
    vi.useFakeTimers();
    const { container } = render(<SurfaceBuilding kind="chart" delayMs={250} />);
    expect(container.querySelector('.sb__well')).not.toBeNull();
    expect(container.querySelector('svg')).toBeNull();
    act(() => {
      vi.advanceTimersByTime(260);
    });
    expect(container.querySelector('.sb__well')).toBeNull();
    expect(container.querySelector('svg')).not.toBeNull();
  });
});

describe('a data view (Usage, the receipt fold) while it reads', () => {
  it('reserves the view height and draws the wireframe of its own kind after a blink, and an error is still said in words', async () => {
    vi.useFakeTimers();
    const { ViewWait } = await import('../src/surfaces/kinds/ViewWait');
    const { container, rerender } = render(<ViewWait view={undefined} height={160} kind="table" />);
    const wait = container.querySelector('.sf-wait') as HTMLElement;
    expect(wait.style.minHeight).toBe('160px');
    expect(container.querySelector('svg')).toBeNull();
    act(() => {
      vi.advanceTimersByTime(300);
    });
    expect(container.querySelector('[data-building]')?.getAttribute('data-kind')).toBe('table');
    rerender(
      <ViewWait
        view={{ status: 'error', error: 'usage.spend did not answer.', refresh: () => {} } as never}
        height={160}
        kind="table"
      />,
    );
    expect(container.querySelector('[data-building]')).toBeNull();
    expect(screen.getByRole('alert').textContent).toContain('usage.spend did not answer.');
  });
});

describe('building.css', () => {
  const css = readFileSync(join(import.meta.dirname, '../src/surfaces/building/building.css'), 'utf8');
  const rules = [...css.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}@]+)\{([^{}]*)\}/g)].map(
    (m) => [(m[1] as string).trim().replace(/\s+/g, ' '), (m[2] as string).trim()] as const,
  );

  it("is tokens only, casts no shadow and animates nothing itself (motion.ts plays it by the page's setting)", () => {
    expect(css).not.toMatch(/#[0-9a-f]{3,8}\b/i);
    expect(css).not.toMatch(/\b(?:rgba?|hsla?|oklch|color-mix)\(/);
    expect(css).not.toMatch(/font-size:\s*\d/);
    expect(css).not.toMatch(/border-radius:\s*\d/);
    expect(css).not.toMatch(/@keyframes|animation:|transition:|prefers-reduced-motion/);
    expect(rules.filter(([, b]) => /box-shadow|drop-shadow/.test(b))).toEqual([]);
  });

  it("keeps violet for the live accent: the rolling shapes and the toggle's knob, nothing else", () => {
    const violet = rules.filter(([, b]) => b.includes('var(--signal)'));
    expect(violet.length).toBeGreaterThan(0);
    for (const [selector] of violet)
      expect(selector, `violet on ${selector}`).toMatch(/\[data-roll\]|\[data-t='knob'\]/);
  });
});

describe('the pending store', () => {
  it('lists what is being built, in the order it was asked for', async () => {
    const { beginBuilding, endBuilding } = await import('../src/surfaces/building/pending');
    function Probe() {
      return (
        <p data-testid="n">
          {usePending()
            .map((e) => `${e.callId}:${e.kind ?? '-'}`)
            .join(',')}
        </p>
      );
    }
    render(<Probe />);
    act(() => {
      beginBuilding('a', null);
      beginBuilding('b', 'table');
      beginBuilding('a', 'form');
    });
    expect(screen.getByTestId('n').textContent).toBe('a:form,b:table');
    act(() => endBuilding('a'));
    expect(screen.getByTestId('n').textContent).toBe('b:table');
  });
});
