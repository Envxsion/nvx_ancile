/**
 * ------------------------------------------------------------------
 *  Title    |  Size classes, targets and what scales with a pane
 *  Ref      |  UR1 · runtime/sizeClass.ts · runtime/fit.ts ·
 *           |  aperture/context.css · docs/layout.md
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  One list, in step everywhere: the size classes and
 *           |  their CSS, the gallery's tile widths, the shell's
 *           |  window breakpoints; a pane at its minimum gives way in
 *           |  its declared order; the target tokens per input mode
 *           |  and with large targets, as the person sets them.
 *  How      |  context.css is read as text and its custom properties
 *           |  are resolved for an element with a small cascade
 *           |  (selector match by the DOM, specificity, source
 *           |  order, inheritance from <html>), because the test
 *           |  window applies no stylesheets.
 * ------------------------------------------------------------------
 */

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { act, render } from '@testing-library/react';
import { useRef } from 'react';
import { describe, expect, it } from 'vitest';
import { PANE_SCALE } from '../src/runtime/fit';
import {
  atLeast,
  below,
  checkSizeDecl,
  DEFAULT_GIVE_WAY,
  givenWay,
  HEIGHT_CLASSES,
  heightClassOf,
  observePane,
  Pane,
  rangeOf,
  SHELL_BREAKS,
  SIZE_CLASSES,
  SIZE_NAMES,
  type SizeDecl,
  sizeClassOf,
  sizeQuery,
  useGiveWay,
  usePaneSize,
  useSizeClass,
} from '../src/runtime/sizeClass';
import { TILE_WIDTHS } from '../testbed/gallery/dims';

const ROOT = resolve(__dirname, '..', '..', '..');
const CONTEXT_CSS = readFileSync(resolve(ROOT, 'packages/aperture/src/context.css'), 'utf8');
const SHELL_CSS = readFileSync(resolve(ROOT, 'apps/cockpit/src/styles/shell.css'), 'utf8');

describe('the size classes', () => {
  it('cover every width once, narrowest first', () => {
    expect(SIZE_NAMES).toEqual(['folded', 'slim', 'narrow', 'medium', 'wide', 'vast']);
    const at = (w: number) => sizeClassOf(w);
    expect([0, 239, 240, 359, 360, 559, 560, 899, 900, 1279, 1280, 5120].map(at)).toEqual([
      'folded',
      'folded',
      'slim',
      'slim',
      'narrow',
      'narrow',
      'medium',
      'medium',
      'wide',
      'wide',
      'vast',
      'vast',
    ]);
    expect(rangeOf('narrow')).toEqual([360, 559]);
    expect(rangeOf('vast')).toEqual([1280, Number.POSITIVE_INFINITY]);
    expect(sizeQuery('medium')).toBe('(min-width: 560px)');
    expect(atLeast('wide', 'medium') && below('slim', 'narrow') && !below('vast', 'wide')).toBe(true);
    expect(HEIGHT_CLASSES.map((c) => c.min)).toEqual([0, 480, 900]);
    expect([479, 480, 899, 900].map(heightClassOf)).toEqual(['short', 'regular', 'regular', 'tall']);
  });

  it('are the widths the CSS documents, and the gallery draws each class at its narrowest', () => {
    for (const [i, c] of SIZE_CLASSES.entries()) {
      const next = SIZE_CLASSES[i + 1];
      const words = next
        ? `${c.name}\\s+${c.min === 0 ? `under ${next.min}` : `${c.min} to ${next.min - 1}`}`
        : `${c.name}\\s+${c.min} and over`;
      expect(CONTEXT_CSS, `context.css lists ${c.name}`).toMatch(new RegExp(words));
    }
    for (const w of TILE_WIDTHS) expect(SIZE_CLASSES.map((c) => c.min)).toContain(w);
  });

  it('put the shell chrome on the same window breakpoints as shell.css', () => {
    for (const px of Object.values(SHELL_BREAKS)) expect(SHELL_CSS).toContain(`@media (max-width: ${px}px)`);
  });

  it('scale texture, light and motion per pane with the numbers the CSS sets', () => {
    for (const name of SIZE_NAMES) {
      const block =
        name === 'medium'
          ? /\[data-pane\]\[data-size\] \{([^}]*)\}/.exec(CONTEXT_CSS)?.[1]
          : new RegExp(`\\[data-pane\\]\\[data-size='${name}'\\] \\{([^}]*)\\}`).exec(CONTEXT_CSS)?.[1];
      expect(block, name).toBeTruthy();
      const v = (prop: string) =>
        Number.parseFloat(new RegExp(`--pane-${prop}:\\s*([\\d.]+)`).exec(block ?? '')?.[1] ?? 'NaN');
      expect(
        { travel: v('travel'), time: v('time'), contour: v('contour'), contact: v('contact') },
        name,
      ).toEqual(PANE_SCALE[name]);
    }
    // The direction's ends: an arrival travels 4 px when slim and 16 when vast; contours 48 to 96.
    expect([PANE_SCALE.slim.travel, PANE_SCALE.vast.travel]).toEqual([4, 16]);
    expect([PANE_SCALE.slim.contour, PANE_SCALE.vast.contour]).toEqual([48, 96]);
  });
});

describe('what gives way first (a pane at its minimum)', () => {
  const card: SizeDecl = {
    min: [240, 160],
    ideal: [560, 400],
    giveWay: [
      { part: 'meta', form: 'hover', below: 'medium' },
      { part: 'meta', form: 'hide', below: 'narrow' },
      { part: 'labels', form: 'icon', below: 'narrow' },
      { part: 'actions', form: 'menu', below: 'narrow' },
      { part: 'body', form: 'hide', below: 'slim' },
    ],
    keep: ['title', 'close'],
  };

  it('gives way in the declared order and never touches what is kept', () => {
    expect(checkSizeDecl(card)).toEqual([]);
    expect([...givenWay(card, 'wide')]).toEqual([]);
    expect(Object.fromEntries(givenWay(card, 'narrow'))).toEqual({ meta: 'hover' });
    expect(Object.fromEntries(givenWay(card, 'slim'))).toEqual({
      meta: 'hide',
      labels: 'icon',
      actions: 'menu',
    });
    const folded = givenWay(card, 'folded');
    expect(folded.get('body')).toBe('hide');
    for (const k of card.keep) expect(folded.has(k)).toBe(false);
  });

  it('refuses an order that gives way out of turn, a kept part that gives way, or an ideal below the minimum', () => {
    expect(
      checkSizeDecl({
        min: [240, 100],
        ideal: [200, 100],
        giveWay: [
          { part: 'labels', form: 'icon', below: 'narrow' },
          { part: 'meta', form: 'hover', below: 'wide' },
          { part: 'close', form: 'menu', below: 'slim' },
        ],
        keep: ['close'],
      }),
    ).toHaveLength(3);
    expect(checkSizeDecl({ min: [240, 160], giveWay: DEFAULT_GIVE_WAY, keep: ['title'] })).toEqual([]);
  });

  it('reads the nearest pane in a component', () => {
    function Card() {
      const way = useGiveWay(card);
      const { size } = usePaneSize();
      return (
        <div data-testid="card" data-size-seen={size}>
          <h3>Title</h3>
          {way.get('meta') === 'hide' ? null : <small>Meta</small>}
          {way.get('actions') === 'menu' ? (
            <button type="button">More</button>
          ) : (
            <button type="button">Rename</button>
          )}
        </div>
      );
    }
    const rect = Element.prototype.getBoundingClientRect;
    // A pane squeezed below its smallest class.
    Element.prototype.getBoundingClientRect = () => ({ width: 200, height: 300 }) as DOMRect;
    try {
      const r = render(
        <Pane as="section" aria-label="A pane">
          <Card />
        </Pane>,
      );
      const pane = r.container.querySelector('[data-pane]') as HTMLElement;
      expect(pane.dataset.size).toBe('folded');
      expect(pane.className).toContain('pane');
      expect(r.getByTestId('card').dataset.sizeSeen).toBe('folded');
      expect(r.queryByText('Meta')).toBeNull();
      expect(r.getByText('More')).toBeTruthy();
      expect(r.getByText('Title')).toBeTruthy();
    } finally {
      Element.prototype.getBoundingClientRect = rect;
    }
  });
});

describe('the pane observer', () => {
  it('writes the class on a pane, nothing on a measured element, and holds a class that flaps', () => {
    const observers: { cb: ResizeObserverCallback }[] = [];
    const RO = globalThis.ResizeObserver;
    const raf = globalThis.requestAnimationFrame;
    globalThis.ResizeObserver = class {
      constructor(cb: ResizeObserverCallback) {
        observers.push({ cb });
      }
      observe() {}
      disconnect() {}
      unobserve() {}
    } as unknown as typeof ResizeObserver;
    globalThis.requestAnimationFrame = ((cb: FrameRequestCallback) => {
      cb(0);
      return 0;
    }) as typeof requestAnimationFrame;
    try {
      const el = document.createElement('div');
      el.getBoundingClientRect = () => ({ width: 600, height: 500 }) as DOMRect;
      const seen: string[] = [];
      const stop = observePane(el, (s) => seen.push(s.size));
      expect(el.dataset).toMatchObject({ pane: '', size: 'medium', height: 'regular' });
      const resize = (w: number) =>
        observers[0]?.cb(
          [{ contentRect: { width: w, height: 500 } } as ResizeObserverEntry],
          {} as ResizeObserver,
        );
      resize(400);
      expect(el.dataset.size).toBe('narrow');
      // A scrollbar chasing the width: medium, narrow, medium inside a blink. The narrower one holds.
      resize(570);
      resize(555);
      resize(570);
      expect(el.dataset.size).toBe('narrow');
      stop();

      const measured = document.createElement('div');
      measured.getBoundingClientRect = () => ({ width: 950, height: 200 }) as DOMRect;
      let got = '';
      observePane(measured, (s) => (got = s.size), { write: false })();
      expect(got).toBe('wide');
      expect(measured.dataset.size).toBeUndefined();
      expect(seen[0]).toBe('medium');
    } finally {
      globalThis.ResizeObserver = RO;
      globalThis.requestAnimationFrame = raf;
    }
  });

  it('gives a component its own width class', () => {
    function Probe() {
      const ref = useRef<HTMLDivElement>(null);
      const { size } = useSizeClass(ref);
      return (
        <div ref={ref} data-testid="probe">
          {size}
        </div>
      );
    }
    const rect = HTMLElement.prototype.getBoundingClientRect;
    HTMLElement.prototype.getBoundingClientRect = () => ({ width: 300, height: 40 }) as DOMRect;
    try {
      const r = render(<Probe />);
      act(() => undefined);
      expect(r.getByTestId('probe').textContent).toBe('slim');
    } finally {
      HTMLElement.prototype.getBoundingClientRect = rect;
    }
  });
});

// ---- Targets per input mode ------------------------------------------------

interface Rule {
  selectors: string[];
  decls: Record<string, string>;
  media: string | null;
  order: number;
}

/** context.css as rules, with the media query each sits in. */
function parseCss(css: string): Rule[] {
  const text = css.replace(/\/\*[\s\S]*?\*\//g, '');
  const out: Rule[] = [];
  let order = 0;
  const walk = (src: string, media: string | null) => {
    let i = 0;
    while (i < src.length) {
      const open = src.indexOf('{', i);
      if (open < 0) break;
      const head = src.slice(i, open).trim();
      let depth = 1;
      let j = open + 1;
      while (j < src.length && depth) {
        if (src[j] === '{') depth++;
        else if (src[j] === '}') depth--;
        j++;
      }
      const body = src.slice(open + 1, j - 1);
      if (head.startsWith('@media')) walk(body, head.slice(6).trim());
      else {
        const decls: Record<string, string> = {};
        for (const d of body.split(';')) {
          const k = d.indexOf(':');
          if (k > 0) decls[d.slice(0, k).trim()] = d.slice(k + 1).trim();
        }
        out.push({ selectors: head.split(',').map((s) => s.trim()), decls, media, order: order++ });
      }
      i = j;
    }
  };
  walk(text, null);
  return out;
}

const RULES = parseCss(CONTEXT_CSS);
const specificity = (sel: string) => (sel.match(/\[/g) ?? []).length + (sel.match(/:root/g) ?? []).length;

/** The value of a custom property on `el`: its own best rule, else inherited from its parent. */
function token(el: Element, prop: string, coarse: boolean): string | undefined {
  let best: { spec: number; order: number; value: string } | undefined;
  for (const r of RULES) {
    if (r.media && !(r.media === '(pointer: coarse)' && coarse)) continue;
    const value = r.decls[prop];
    if (value === undefined) continue;
    for (const sel of r.selectors) {
      if (!el.matches(sel)) continue;
      const spec = specificity(sel);
      if (!best || spec > best.spec || (spec === best.spec && r.order > best.order))
        best = { spec, order: r.order, value };
    }
  }
  if (best) return best.value;
  return el.parentElement ? token(el.parentElement, prop, coarse) : undefined;
}

function scene(root: Record<string, string>, layer?: Record<string, string>) {
  const html = document.documentElement;
  const before = { ...html.dataset };
  for (const k of Object.keys(html.dataset)) delete html.dataset[k];
  Object.assign(html.dataset, root);
  const el = document.createElement('div');
  Object.assign(el.dataset, layer ?? {});
  document.body.append(el);
  const read = (coarse = false) => ({
    hit: token(el, '--hit', coarse),
    hitPri: token(el, '--hit-pri', coarse),
    ctl: token(el, '--ctl', coarse),
    ctlPri: token(el, '--ctl-pri', coarse),
  });
  return {
    read,
    done: () => {
      el.remove();
      for (const k of Object.keys(html.dataset)) delete html.dataset[k];
      Object.assign(html.dataset, before);
    },
  };
}

/** A target size: never under its size on screen when the interface is zoomed out (UO1b). */
const onScreen = (n: number) => `max(${n}px, ${n} * var(--zpx))`;
const px = (min: number, pri: number) => ({
  hit: onScreen(min),
  hitPri: onScreen(pri),
  ctl: onScreen(min),
  ctlPri: onScreen(pri),
});

describe('targets per input mode', () => {
  it('24, or 32 for primary controls, with a mouse or trackpad; 44 on touch; 44 and 48 with large targets', () => {
    const cases: [Record<string, string>, ReturnType<typeof px>][] = [
      [{ hit: 'fine', sizedFor: 'fine', targets: 'standard' }, px(24, 32)],
      [{ hit: 'touch', sizedFor: 'touch', targets: 'standard' }, px(44, 44)],
      [{ hit: 'fine', sizedFor: 'fine', targets: 'large' }, px(44, 44)],
      [{ hit: 'touch', sizedFor: 'touch', targets: 'large' }, px(48, 48)],
    ];
    for (const [root, want] of cases) {
      const s = scene(root);
      expect(s.read(), JSON.stringify(root)).toEqual(want);
      s.done();
    }
  });

  it('grows hit areas at once and drawn sizes later: a finger arrives on a screen drawn for the mouse', () => {
    const s = scene({ hit: 'touch', sizedFor: 'fine', targets: 'standard' });
    expect(s.read()).toEqual({
      hit: onScreen(44),
      hitPri: onScreen(44),
      ctl: onScreen(24),
      ctlPri: onScreen(32),
    });
    s.done();
  });

  it('a touch screen is a touch screen before the engine has written anything', () => {
    let s = scene({});
    expect(s.read(false)).toEqual(px(24, 32));
    expect(s.read(true)).toEqual(px(44, 44));
    s.done();
    s = scene({ targets: 'large' });
    expect(s.read(true)).toEqual(px(48, 48));
    expect(s.read(false)).toEqual(px(44, 44));
    s.done();
  });

  it('a layer opened by touch on a mouse-drawn screen is drawn for touch, and the reverse', () => {
    let s = scene(
      { hit: 'fine', sizedFor: 'fine', targets: 'standard' },
      { hit: 'touch', sizedFor: 'touch' },
    );
    expect(s.read()).toEqual(px(44, 44));
    s.done();
    s = scene({ hit: 'fine', sizedFor: 'fine', targets: 'large' }, { hit: 'touch', sizedFor: 'touch' });
    expect(s.read()).toEqual(px(48, 48));
    s.done();
    s = scene({ hit: 'touch', sizedFor: 'touch', targets: 'large' }, { hit: 'fine', sizedFor: 'fine' });
    expect(s.read()).toEqual(px(44, 44));
    s.done();
    s = scene({ hit: 'touch', sizedFor: 'touch', targets: 'standard' }, { hit: 'fine', sizedFor: 'fine' });
    expect(s.read()).toEqual(px(24, 32));
    s.done();
    // A preview of large targets in its own scope (the gallery, a sample in Settings).
    s = scene(
      { hit: 'fine', sizedFor: 'fine', targets: 'standard' },
      { targets: 'large', hit: 'touch', sizedFor: 'touch' },
    );
    expect(s.read()).toEqual(px(48, 48));
    s.done();
  });

  it('the help mark and the object menu are drawn from the tokens, not from their own touch rules', () => {
    const settings = readFileSync(resolve(ROOT, 'apps/cockpit/src/styles/settings.css'), 'utf8');
    const menus = readFileSync(resolve(ROOT, 'apps/cockpit/src/styles/menus.css'), 'utf8');
    expect(/\.st-help \{[^}]*width: max\(30px, var\(--ctl\)\)/.test(settings)).toBe(true);
    expect(/\.omenu__item \{[^}]*min-height: max\(var\(--row-sm\), 31px, var\(--ctl\)\)/.test(menus)).toBe(
      true,
    );
    expect(/\.omenu__quick \{[^}]*height: max\(34px, var\(--ctl-pri\)\)/.test(menus)).toBe(true);
    // No rule of their own for touch or large targets remains.
    expect(settings).not.toMatch(/\.st-help \{\s*width: 44px/);
    expect(menus).not.toMatch(/\.omenu__(item|quick) \{\s*(min-)?height: 4\dpx/);
  });
});
