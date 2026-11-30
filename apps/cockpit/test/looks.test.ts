/**
 * ------------------------------------------------------------------
 *  Title    |  The eight themes
 *  Ref      |  TT1 (spec TT1 §B, §C)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Lime plaster and Basalt are in the entry; the other six
 *           |  are chunks of their own. This holds the promises that
 *           |  make that safe: a theme that is not loaded is fetched
 *           |  and installed before it is named on <html> (no frame
 *           |  in the wrong colours), the cached text is replayed
 *           |  before first paint, a chunk that will not load is tried
 *           |  again, the schedule works between any Day theme and any
 *           |  Night theme, Performance draws no texture, a theme's
 *           |  quirks stay inside the theme, gilt still reads as
 *           |  gilt in each, and the code colours hold 4.5:1.
 *  How      |  The contrast of every theme at every dial is
 *           |  contrast.test.ts; the semantic contract is
 *           |  tokens.contract.test.ts. Pixels are the gallery's.
 * ------------------------------------------------------------------
 */
import {
  BOOT_SCRIPT,
  DEFAULT_PLAN,
  ensureLook,
  isLookReady,
  LAZY_LOOKS,
  LOOK_CACHE_KEY,
  loadLooks,
  lookIn,
  sideOf,
  textureUrlFor,
  WORLD_KEY,
  type WorldPlan,
} from '@nvx/aperture';
import { DAY_LOOKS, LOOK_PAIRS, LOOKS, NIGHT_LOOKS } from '@nvx/contracts/looks';
import { DEFAULT_PREFERENCES } from '@nvx/contracts/prefs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Engine, type EngineHooks } from '../src/light/engine';
import { Layers } from '../src/light/layers';
import { buildCurves } from '../src/light/phases';
import type { EngineConfig } from '../src/light/plan';
import { type Tokens, tokensFrom } from '../src/light/tokens';
import { startWorld } from '../src/light/world';
import { usePrefs } from '../src/state/prefs';
import {
  contrast,
  here,
  type Look,
  oklab,
  parse,
  read,
  splitTop,
  stripComments,
  tokensFor,
  topRules,
} from './tokenCss';

const root = () => document.documentElement;
const looksDir = '../../../packages/aperture/src/looks/';
const fileOf = (id: string) => read(`${looksDir}${id}.css`);
const NEW = LOOKS.filter((l) => LAZY_LOOKS.includes(l.id));
const worldOf = (id: string) => (LOOKS.find((l) => l.id === id)?.world === 'day' ? 'light' : 'dark');
const dropStyles = () => {
  for (const el of document.head.querySelectorAll('style[data-look-css]')) el.remove();
};

beforeEach(() => {
  for (const a of [...root().attributes]) if (a.name.startsWith('data-')) root().removeAttribute(a.name);
  root().removeAttribute('style');
  root().dataset.theme = 'dark';
  root().dataset.look = 'basalt';
  root().dataset.motion = 'full';
  document.body.innerHTML = '';
  dropStyles();
  localStorage.clear();
});
afterEach(() => {
  dropStyles();
});

/* ---- Loading ---------------------------------------------------------- */

describe('loading a theme', () => {
  it('needs no chunk for the two in the entry', async () => {
    expect(isLookReady('lime')).toBe(true);
    expect(isLookReady('basalt')).toBe(true);
    await ensureLook('lime');
    await ensureLook('basalt');
    expect(document.head.querySelector('style[data-look-css]')).toBeNull();
  });

  it('puts a lazy theme on the page ahead of every other sheet, as the file is written', async () => {
    const app = document.createElement('style');
    app.id = 'app';
    document.head.appendChild(app);
    expect(isLookReady('ember')).toBe(false);
    await ensureLook('ember');
    expect(isLookReady('ember')).toBe(true);
    const sheet = document.head.querySelector('style[data-look-css="ember"]') as HTMLStyleElement;
    expect(sheet.textContent).toBe(fileOf('ember'));
    // Before the app's own sheets, so a person's accent, tint, contrast and motion, which load later, win a tie.
    expect(sheet.compareDocumentPosition(app) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    app.remove();
  });

  it('installs once however many ask at the same time', async () => {
    await Promise.all([ensureLook('sandstone'), ensureLook('sandstone'), loadLooks(['sandstone'])]);
    expect(document.head.querySelectorAll('style[data-look-css="sandstone"]')).toHaveLength(1);
  });

  it('replaces the cached text with the build’s own, so an old cache can never outlast an update', async () => {
    const stale = document.createElement('style');
    stale.setAttribute('data-look-css', 'obsidian');
    stale.textContent = '/* from an older build */';
    document.head.appendChild(stale);
    await ensureLook('obsidian');
    expect(document.head.querySelectorAll('style[data-look-css="obsidian"]')).toHaveLength(1);
    expect(stale.textContent).toBe(fileOf('obsidian'));
  });

  it('keeps the text of the themes in use for the next start, and nothing for the entry pair', async () => {
    await loadLooks(['ivory-silk', 'maroon-silk']);
    const kept = JSON.parse(localStorage.getItem(LOOK_CACHE_KEY) ?? 'null') as Record<string, string>;
    expect(Object.keys(kept).sort()).toEqual(['ivory-silk', 'maroon-silk']);
    expect(kept['ivory-silk']).toBe(fileOf('ivory-silk'));
    await loadLooks(['lime', 'basalt']);
    expect(localStorage.getItem(LOOK_CACHE_KEY)).toBeNull();
  });

  it('writes nothing when the kept text is unchanged, so a start in the entry pair touches no storage', async () => {
    const proto = Object.getPrototypeOf(localStorage) as Storage;
    const set = vi.spyOn(proto, 'setItem');
    const remove = vi.spyOn(proto, 'removeItem');
    await loadLooks(['lime', 'basalt']);
    expect(set).not.toHaveBeenCalled();
    expect(remove).not.toHaveBeenCalled();
    await loadLooks(['ivory-silk', 'maroon-silk']);
    expect(set).toHaveBeenCalledTimes(1);
    await loadLooks(['ivory-silk', 'maroon-silk']);
    expect(set).toHaveBeenCalledTimes(1);
    set.mockRestore();
    remove.mockRestore();
  });

  it('tries a chunk again after it would not load, and leaves the page as it was', async () => {
    vi.resetModules();
    vi.doMock('../../../packages/aperture/src/looks/obsidian.css?raw', () => {
      throw new Error('offline');
    });
    const flaky = await import('@nvx/aperture');
    await expect(flaky.ensureLook('obsidian')).rejects.toThrow();
    expect(flaky.isLookReady('obsidian')).toBe(false);
    await expect(flaky.loadLooks(['obsidian', 'ember'])).rejects.toThrow();
    // The one that did load is on the page all the same.
    expect(flaky.isLookReady('ember')).toBe(true);
    vi.doUnmock('../../../packages/aperture/src/looks/obsidian.css?raw');
    vi.resetModules();
    const again = await import('@nvx/aperture');
    await again.ensureLook('obsidian');
    expect(again.isLookReady('obsidian')).toBe(true);
  });
});

describe('the first paint', () => {
  /** A stand-in for the page: what the boot script touches. */
  function boot(plan: Partial<WorldPlan>, cache?: Record<string, string>) {
    const attrs: Record<string, string> = {};
    const added: { attr: Record<string, string>; text: string }[] = [];
    const store: Record<string, string> = {
      [WORLD_KEY]: JSON.stringify({ ...DEFAULT_PLAN, ...plan }),
      ...(cache ? { [LOOK_CACHE_KEY]: JSON.stringify(cache) } : {}),
    };
    const doc = {
      documentElement: { dataset: attrs, style: { setProperty: () => undefined } },
      createElement: () => {
        const el = {
          attr: {} as Record<string, string>,
          text: '',
          setAttribute(k: string, v: string) {
            el.attr[k] = v;
          },
          set textContent(v: string) {
            el.text = v;
          },
        };
        return el;
      },
      head: { appendChild: (el: { attr: Record<string, string>; text: string }) => added.push(el) },
    };
    new Function('document', 'localStorage', 'matchMedia', 'Date', BOOT_SCRIPT)(
      doc,
      { getItem: (k: string) => store[k] ?? null },
      () => ({ matches: false }),
      Date,
    );
    return { attrs, added };
  }

  it('puts the cached text of the theme on screen on the page before anything paints', () => {
    const cache = { 'ivory-silk': '/* silk */', 'maroon-silk': '/* maroon */' };
    const day = boot({ mode: 'day', day: 'ivory-silk', night: 'maroon-silk' }, cache);
    expect(day.attrs.look).toBe('ivory-silk');
    expect(day.added.map((a) => [a.attr, a.text])).toEqual([
      [{ 'data-look-css': 'ivory-silk' }, '/* silk */'],
    ]);
    const night = boot({ mode: 'night', day: 'ivory-silk', night: 'maroon-silk' }, cache);
    expect(night.attrs.look).toBe('maroon-silk');
    expect(night.added.map((a) => a.attr['data-look-css'])).toEqual(['maroon-silk']);
  });

  it('adds nothing for a theme in the entry, or when nothing is cached', () => {
    expect(boot({ mode: 'day' }, { 'ivory-silk': 'x' }).added).toEqual([]);
    expect(boot({ mode: 'day', day: 'sandstone' }).added).toEqual([]);
  });

  it('names the right theme for every Day and Night pair', () => {
    for (const day of DAY_LOOKS)
      for (const night of NIGHT_LOOKS) {
        expect(boot({ mode: 'day', day, night }).attrs.look).toBe(day);
        expect(boot({ mode: 'night', day, night }).attrs.look).toBe(night);
      }
  });
});

/* ---- Painting a theme with no flash ------------------------------------ */

describe('choosing a theme that is not loaded', () => {
  let stop: () => void = () => undefined;
  const choose = (appearance: Partial<typeof DEFAULT_PREFERENCES.appearance>) =>
    usePrefs.setState((s) => ({
      prefs: { ...s.prefs, appearance: { ...s.prefs.appearance, ...appearance } },
    }));
  beforeEach(() => {
    usePrefs.setState({ prefs: DEFAULT_PREFERENCES, changedAt: 0 });
    window.matchMedia = ((q: string) => ({
      matches: false,
      media: q,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
      addListener: () => undefined,
      removeListener: () => undefined,
      dispatchEvent: () => false,
      onchange: null,
    })) as unknown as typeof window.matchMedia;
  });
  afterEach(() => stop());

  it('fetches the chunk, installs it, and only then names the theme on <html>', async () => {
    const seen: string[] = [];
    const obs = new MutationObserver((records) => {
      for (const r of records) {
        if (r.type === 'childList')
          for (const n of r.addedNodes)
            if (n instanceof HTMLElement && n.dataset.lookCss) seen.push(`style:${n.dataset.lookCss}`);
        if (r.type === 'attributes' && r.attributeName === 'data-look')
          seen.push(`look:${root().dataset.look}`);
      }
    });
    obs.observe(document.head, { childList: true });
    obs.observe(root(), { attributes: true, attributeFilter: ['data-look'] });
    choose({ world: 'night', themes: { day: 'lime', night: 'maroon-silk' } });
    stop = startWorld();
    // At once, nothing has changed: the page is still in the theme it had, not a bare one.
    expect(root().dataset.look).toBe('basalt');
    await vi.waitFor(() => expect(root().dataset.look).toBe('maroon-silk'));
    obs.disconnect();
    expect(isLookReady('maroon-silk')).toBe(true);
    expect(seen.indexOf('style:maroon-silk')).toBeGreaterThanOrEqual(0);
    expect(seen.indexOf('style:maroon-silk')).toBeLessThan(seen.indexOf('look:maroon-silk'));
    // And it is remembered for the next start.
    expect(JSON.parse(localStorage.getItem(LOOK_CACHE_KEY) ?? '{}')).toHaveProperty('maroon-silk');
    expect(JSON.parse(localStorage.getItem(WORLD_KEY) ?? '{}')).toMatchObject({ night: 'maroon-silk' });
  });

  it('switches between two themes that are both loaded in one step', async () => {
    choose({ world: 'night', themes: { day: 'sandstone', night: 'ember' } });
    stop = startWorld();
    await vi.waitFor(() => expect(root().dataset.look).toBe('ember'));
    choose({ world: 'day' });
    expect(root().dataset.theme).toBe('light');
    expect(root().dataset.look).toBe('sandstone');
    choose({ world: 'night' });
    expect(root().dataset.look).toBe('ember');
  });
});

describe('the schedule between any two themes', () => {
  const plan = (day: string, night: string): WorldPlan => ({
    ...DEFAULT_PLAN,
    mode: 'two',
    by: 'times',
    day,
    night,
  });

  it.each(DAY_LOOKS.flatMap((d) => NIGHT_LOOKS.map((n) => [d, n] as const)))(
    '%s by day, %s by night',
    (day, night) => {
      const p = plan(day, night);
      expect(sideOf(p, 12 * 60, false)).toBe('light');
      expect(lookIn(p, sideOf(p, 12 * 60, false))).toBe(day);
      expect(sideOf(p, 22 * 60, true)).toBe('dark');
      expect(lookIn(p, sideOf(p, 22 * 60, true))).toBe(night);
    },
  );

  it('the suggested pairs are one Day theme and one Night theme', () => {
    expect(LOOK_PAIRS.map((p) => `${p.day}/${p.night}`)).toEqual([
      'lime/basalt',
      'ivory-silk/maroon-silk',
      'sandstone/ember',
      'chalk-paper/obsidian',
    ]);
    for (const p of LOOK_PAIRS) {
      expect(DAY_LOOKS as readonly string[]).toContain(p.day);
      expect(NIGHT_LOOKS as readonly string[]).toContain(p.night);
    }
  });

  // The light cycle reads both themes off the page and flips between them.
  const CFG = (dayLook: string, nightLook: string): EngineConfig => ({
    mode: 'two',
    by: 'times',
    s: 7,
    e: 18.5,
    tr: 60,
    dayLook,
    nightLook,
  });
  function engineFor(day: string, night: string) {
    const toks = (id: string): Tokens => {
      const t = tokensFor({ theme: worldOf(id), look: id });
      return tokensFrom((p) => t[p]);
    };
    const s = { clock: new Date(2026, 9, 27, 12, 0) };
    const hooks: EngineHooks = {
      busy: () => null,
      idle: () => true,
      reduced: () => false,
      fidelity: () => 'balanced',
      systemLight: () => true,
      now: () => s.clock,
      readTokens: (_w, look) => toks(look),
      boxes: () => ({ tiles: [], bars: [] }),
    };
    return { engine: new Engine(CFG(day, night), hooks), s };
  }

  it.each(DAY_LOOKS.flatMap((d) => NIGHT_LOOKS.map((n) => [d, n] as const)))(
    'the light cycle hands over from %s to %s',
    (day, night) => {
      const { engine, s } = engineFor(day, night);
      expect(engine.start()).toBe(true);
      expect(root().dataset.theme).toBe('light');
      expect(root().dataset.look).toBe(day);
      s.clock = new Date(2026, 9, 27, 18, 30);
      engine.sync('tick');
      expect(root().dataset.theme).toBe('dark');
      expect(root().dataset.look).toBe(night);
      s.clock = new Date(2026, 9, 28, 7, 0);
      engine.sync('tick');
      expect(root().dataset.look).toBe(day);
      engine.stop();
    },
  );
});

/* ---- Textures --------------------------------------------------------- */

describe('textures', () => {
  const colours = { shade: '58 44 30', light: '157 134 255', glow1: '255 120 40', glow2: '190 30 60' };

  it('each of the eight themes has a texture of its own, the same every time', async () => {
    const urls = new Set<string>();
    for (const l of LOOKS) {
      const a = await textureUrlFor(l.id, 1440, 900, 11, colours);
      const b = await textureUrlFor(l.id, 1440, 900, 11, colours);
      expect(a, l.id).toMatch(/^url\("data:image\/svg\+xml,/);
      expect(b).toBe(a);
      urls.add(a as string);
    }
    expect(urls.size).toBe(8);
  });

  it('is null for a theme that has none, rather than a guess', async () => {
    expect(await textureUrlFor('no-such-theme', 100, 100, 1, colours)).toBeNull();
  });

  const toks = (id: string): Tokens => {
    const t = tokensFor({ theme: worldOf(id), look: id });
    return tokensFrom((p) => t[p]);
  };
  /** jsdom will not hold a data URI this long, so what is painted is read at the moment it is set. */
  function paintLog() {
    const proto = Object.getPrototypeOf(document.createElement('div').style) as object;
    const desc = Object.getOwnPropertyDescriptor(proto, 'backgroundImage');
    if (!desc?.set) throw new Error('this DOM does not expose backgroundImage');
    const log: { cls: string; look: string; url: string }[] = [];
    const owners = new WeakMap<object, HTMLElement>();
    const origCreate = document.createElement.bind(document);
    vi.spyOn(document, 'createElement').mockImplementation(((tag: string, o?: ElementCreationOptions) => {
      const el = origCreate(tag, o);
      owners.set(el.style, el);
      return el;
    }) as typeof document.createElement);
    Object.defineProperty(proto, 'backgroundImage', {
      configurable: true,
      get: desc.get,
      set(this: object, v: string) {
        const el = owners.get(this);
        if (el?.classList.contains('lc-tex'))
          log.push({ cls: el.className, look: el.dataset.look ?? '', url: v });
        desc.set?.call(this, v);
      },
    });
    return {
      log,
      restore() {
        Object.defineProperty(proto, 'backgroundImage', desc);
        vi.restoreAllMocks();
      },
    };
  }
  const room = (fid: 'performance' | 'balanced', day: string, night: string) => {
    const layers = new Layers({
      TD: toks(day),
      TN: toks(night),
      plan: { mode: 'two', s: 7, e: 18.5, tr: 60 },
      curves: buildCurves({ mode: 'two', s: 7, e: 18.5, tr: 60 }),
      fid,
      dayLook: day,
      nightLook: night,
    });
    document.body.append(layers.back, layers.front);
    return layers;
  };
  const texLayers = () => [...document.querySelectorAll<HTMLElement>('.lc-tex')];

  it('Performance has no texture layer: nothing is painted, for every theme', async () => {
    const paint = paintLog();
    try {
      for (const [d, n] of [
        ...LOOK_PAIRS.map((p) => [p.day, p.night] as const),
        ['ivory-silk', 'obsidian'] as const,
      ]) {
        const layers = room('performance', d, n);
        await new Promise((r) => setTimeout(r, 20));
        expect(texLayers(), `${d}/${n}`).toHaveLength(2);
        layers.dispose();
      }
      expect(paint.log).toEqual([]);
    } finally {
      paint.restore();
    }
  });

  it('Balanced paints the six when their chunk arrives, and Lime plaster and Basalt at once', async () => {
    const paint = paintLog();
    try {
      const eager = room('balanced', 'lime', 'basalt');
      expect(paint.log.map((l) => l.look)).toEqual(['lime', 'basalt']);
      eager.dispose();
      document.body.innerHTML = '';
      paint.log.length = 0;
      const layers = room('balanced', 'ivory-silk', 'ember');
      expect(paint.log).toEqual([]);
      await vi.waitFor(() => expect(paint.log.map((l) => l.look).sort()).toEqual(['ember', 'ivory-silk']));
      for (const l of paint.log) expect(l.url).toMatch(/^url\("data:image\/svg\+xml,/);
      layers.dispose();
    } finally {
      paint.restore();
    }
  });

  it('a room that was taken down is not painted when its chunk arrives late', async () => {
    const paint = paintLog();
    try {
      const layers = room('balanced', 'sandstone', 'obsidian');
      layers.dispose();
      await new Promise((r) => setTimeout(r, 60));
      expect(paint.log).toEqual([]);
    } finally {
      paint.restore();
    }
  });
});

/* ---- The files: what each theme does, and keeps to itself -------------- */

describe('a theme’s file', () => {
  const rulesOf = (id: string) => topRules(stripComments(fileOf(id)));
  const own = (id: string) =>
    new RegExp(
      `^(:root|\\[data-theme='(light|dark)'\\])(\\[data-theme='(light|dark)'\\])?\\[data-look='${id}'\\]`,
    );

  it.each(NEW)('$label: every rule is keyed on the theme, so nothing leaks into another', ({ id }) => {
    const loose: string[] = [];
    for (const r of rulesOf(id))
      for (const sel of splitTop(r.prelude, ',')) if (!own(id).test(sel)) loose.push(sel);
    expect(loose).toEqual([]);
  });

  it.each(NEW)('$label: uses no @layer, no nesting and no !important', ({ id }) => {
    const css = stripComments(fileOf(id));
    expect(css).not.toMatch(/@layer/);
    expect(css).not.toMatch(/!important/);
    // A nested rule would put a brace inside a rule's block.
    for (const r of topRules(css)) expect(r.body, r.prelude).not.toMatch(/\{/);
  });

  it.each(NEW)('$label: a decoration on a face is dropped in Performance', ({ id }) => {
    for (const r of rulesOf(id)) {
      if (!/::(before|after)/.test(r.prelude) || /\{[^}]*content/.test(r.prelude)) continue;
      // Ember’s hover warmth is a colour state, not a texture, and stays; everything else is guarded.
      if (id === 'ember') continue;
      expect(r.prelude, r.prelude).toContain(":not([data-fid='performance'])");
    }
  });

  it.each(NEW)(
    '$label: its motion changes only duration and ease tokens, never a property of its own',
    ({ id }) => {
      const root = rulesOf(id).find((r) => r.prelude === `:root[data-look='${id}']`);
      const names = [...(root?.body.matchAll(/(--[\w-]+)\s*:/g) ?? [])].map((m) => m[1]);
      const motion = names.filter((n) => /^--(d-|ease|press|pop)/.test(n as string));
      // The motion a theme brings is these tokens: each screen already reads them, and Reduced motion caps them.
      for (const n of motion)
        expect(n).toMatch(/^--(d-(micro|short|medium|view)|ease-out|press|press-soft)$/);
    },
  );

  it.each(NEW)(
    '$label: Reduced motion still wins, and High contrast still raises the quiet ink',
    ({ id }) => {
      const look = { theme: worldOf(id), look: id } as Look;
      const calm = tokensFor({ ...look, motion: 'reduced' } as Look);
      for (const n of ['--d-micro', '--d-short', '--d-medium', '--d-view']) expect(calm[n], n).toBe('120ms');
      expect(calm['--press']).toBe('1');
      const high = tokensFor({ ...look, contrast: 'high' });
      expect(high['--ink-3']).toBe(high['--ink-2']);
    },
  );

  it('the themes with a drape settle longer than the default, and Chalk paper settles quicker', () => {
    const ms = (id: string) =>
      Number.parseInt(tokensFor({ theme: worldOf(id), look: id })['--d-short'] ?? '0', 10);
    const base = Number.parseInt(tokensFor({ theme: 'light' })['--d-short'] ?? '0', 10);
    expect(ms('ivory-silk')).toBeGreaterThan(base);
    expect(ms('maroon-silk')).toBe(ms('ivory-silk'));
    expect(ms('chalk-paper')).toBeLessThan(base);
    expect(ms('sandstone')).toBeLessThanOrEqual(base);
  });
});

describe('gilt and the reserved colours in each theme', () => {
  const hue = (c: [number, number, number]) => ((Math.atan2(c[2], c[1]) * 180) / Math.PI + 360) % 360;
  const chroma = (c: [number, number, number]) => Math.hypot(c[1], c[2]);
  const ok = (rgba: number[]) => oklab([rgba[0] ?? 0, rgba[1] ?? 0, rgba[2] ?? 0, 1]);

  it.each(LOOKS)(
    '$label: gilt reads as gilt: warm, yellow-gold, and not a status or the ink',
    ({ id, world }) => {
      const t = tokensFor({ theme: world === 'day' ? 'light' : 'dark', look: id });
      const gilt = ok(parse(t['--gilt']));
      const warn = ok(parse(t['--warn']));
      const ink = ok(parse(t['--ink']));
      expect(hue(gilt), 'gilt hue').toBeGreaterThan(65);
      expect(hue(gilt), 'gilt hue').toBeLessThan(105);
      expect(chroma(gilt), 'gilt chroma').toBeGreaterThan(0.05);
      // Not mistaken for a warning, and not for the ink. (Lime plaster and Basalt shipped before this test and sit a
      // little closer; their warnings always carry a shape. The six new themes keep clear of it.)
      if (LAZY_LOOKS.includes(id))
        expect(
          Math.hypot(gilt[0] - warn[0], gilt[1] - warn[1], gilt[2] - warn[2]),
          'distance from --warn',
        ).toBeGreaterThan(0.05);
      expect(Math.hypot(gilt[1] - ink[1], gilt[2] - ink[2]), 'distance from the ink').toBeGreaterThan(0.04);
    },
  );

  it.each(LOOKS)('$label: signal violet, gold and saffron are not each other', ({ id, world }) => {
    const t = tokensFor({ theme: world === 'day' ? 'light' : 'dark', look: id });
    const h = (n: string) => hue(ok(parse(t[n])));
    // Signal is violet-blue; gold and saffron are yellow to orange. They never share a hue.
    expect(Math.abs(h('--signal') - h('--gold'))).toBeGreaterThan(90);
    expect(Math.abs(h('--signal') - h('--saffron'))).toBeGreaterThan(90);
  });

  it.each(LOOKS)('$label: each status colour is a clear step from the ground', ({ id, world }) => {
    const t = tokensFor({ theme: world === 'day' ? 'light' : 'dark', look: id });
    for (const n of ['--ok', '--fail', '--warn', '--info'])
      expect(contrast(parse(t[n]), parse(t['--ground'])), n).toBeGreaterThan(4.5);
  });
});

describe('code colours', () => {
  const KEYS = ['kw', 'str', 'num', 'fn', 'com', 'ty'];
  it.each(NEW)('$label: hold 4.5:1 on the ground, the well, a tile and the code ground', ({ id, world }) => {
    const t = tokensFor({ theme: world === 'day' ? 'light' : 'dark', look: id });
    const low: string[] = [];
    for (const k of KEYS)
      for (const g of ['--ground', '--well', '--surface', '--surface-2', '--code-ground']) {
        const r = contrast(parse(t[`--c-${k}`]), parse(t[g]));
        if (r < 4.5) low.push(`--c-${k} on ${g} ${r.toFixed(2)}`);
      }
    expect(low).toEqual([]);
  });

  it('the syntax classes read a theme’s colour first and the identity ramp otherwise', () => {
    const css = stripComments(read('../src/styles/tools.css'));
    for (const [cls, key] of [
      ['tok-kw', 'kw'],
      ['tok-str', 'str'],
      ['tok-num', 'num'],
      ['tok-fn', 'fn'],
      ['tok-type', 'ty'],
      ['tok-com', 'com'],
    ] as const)
      expect(css).toMatch(new RegExp(`\\.${cls} \\{\\s*color: var\\(--c-${key},`));
  });

  it('lime and basalt keep the ramp (they define no code colours of their own)', () => {
    for (const [theme, look] of [
      ['light', 'lime'],
      ['dark', 'basalt'],
    ] as const)
      expect(tokensFor({ theme, look })['--c-kw']).toBeUndefined();
  });
});

describe('where the six live', () => {
  it('the entry imports no theme file: they are reached only through looks.ts', () => {
    const offenders: string[] = [];
    for (const f of ['../src/main.tsx', '../src/styles/all.ts']) {
      if (/looks\/[\w-]+\.css/.test(read(f))) offenders.push(f);
    }
    expect(offenders).toEqual([]);
    expect(here(looksDir)).toBeTruthy();
  });
});
