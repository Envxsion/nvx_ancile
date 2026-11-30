/**
 * ------------------------------------------------------------------
 *  Title    |  canvas: a live page as a card, the third tier
 *  Ref      |  roadmap DI1, GU1 (CMP1b)
 *  ID       |  contracts/test
 * ------------------------------------------------------------------
 *  Purpose  |  A model that wants a picture to move, turn or be explored
 *           |  writes a page of HTML, CSS and JavaScript, and it is a
 *           |  card like any other. Every rule that would leave the card
 *           |  blank (an address to load, fetch, a worker) is refused in
 *           |  one sentence that says what to write instead, a secret
 *           |  field is refused, the first try a model writes is read,
 *           |  the tier is offered only when the person has it on, and
 *           |  three cards fit in one answer.
 * ------------------------------------------------------------------
 */

import { describe, expect, it } from 'vitest';
import {
  AVAILABLE_SURFACE_KINDS,
  CANVAS_INFO,
  CANVAS_LIMITS,
  canvasOffered,
  checkSurface,
  compileSurface,
  estimateTokens,
  lowerSurface,
  normaliseSurfaceCall,
  SURFACE_CATALOG,
  surfaceGuide,
  surfaceIndex,
  surfaceLine,
  surfaceText,
  surfaceToolDescription,
} from '../src';

const PAGE =
  '<canvas id="c" width="300" height="150"></canvas><script>requestAnimationFrame(function f(){requestAnimationFrame(f)})</script>';
const check = (spec: unknown, ctx = {}) =>
  checkSurface(normaliseSurfaceCall({ kind: 'canvas', spec }).call, ctx);
const said = (r: ReturnType<typeof checkSurface>) =>
  r.ok ? '' : r.problems.map((p) => `${p.code}: ${p.message}`).join(' | ');
const refuses = (html: string, code: string) => {
  const r = check({ title: 'A canvas', html });
  expect(r.ok, html).toBe(false);
  if (!r.ok)
    expect(
      r.problems.map((p) => p.code),
      said(r),
    ).toContain(code);
  return said(r);
};

describe('canvas in the catalogue', () => {
  it('is a drawn kind with a guide, a line in the description and an example that passes', () => {
    expect(AVAILABLE_SURFACE_KINDS).toContain('canvas');
    expect(surfaceGuide('canvas')).toContain('Example:');
    expect(checkSurface(CANVAS_INFO.example).ok).toBe(true);
    expect(SURFACE_CATALOG.canvas.use).toMatch(/move, turn or be explored/);
    expect(surfaceToolDescription()).toContain('canvas {title, html, height?}');
    expect(surfaceIndex()).toContain('canvas {');
  });

  it('names every field and says the page has no network, so a model writes it self-contained', () => {
    const g = SURFACE_CATALOG.canvas.guide;
    for (const f of ['title', 'html', 'height', 'note']) expect(g).toContain(f);
    expect(g).toMatch(/no network/);
    expect(g).toMatch(/nothing loaded by address/);
    expect(g).toContain(`${CANVAS_LIMITS.html / 1024} KB`);
    // CMP1c: 400, not 350: the page's colour roles (--a-*) and how a canvas reads one take about fifty tokens, read once.
    expect(estimateTokens(surfaceGuide('canvas'))).toBeLessThanOrEqual(400);
    expect(g).toContain('--a-ink');
    expect(g).toContain('getComputedStyle');
  });

  it('is offered only when the person has it on, and never in Pre-made only', () => {
    expect(canvasOffered('both', true)).toBe(true);
    expect(canvasOffered('custom', true)).toBe(true);
    expect(canvasOffered('both', false)).toBe(false);
    expect(canvasOffered('premade', true)).toBe(false);
    expect(surfaceToolDescription('both', true)).toContain('canvas {');
    expect(surfaceToolDescription('custom', true)).toContain('canvas {');
    expect(surfaceToolDescription('both', false)).not.toMatch(/canvas/);
    expect(surfaceToolDescription('premade', true)).not.toMatch(/canvas/);
    expect(surfaceIndex([], 'both', false)).not.toMatch(/canvas/);
    expect(surfaceToolDescription()).toBe(surfaceToolDescription('both', true));
  });

  it('says to draw, names the three tiers, and never lets a model say it has no map tool', () => {
    const d = surfaceToolDescription();
    expect(d).toMatch(/Show it, do not describe it/);
    expect(d).toMatch(/never say you have no map or drawing tool/);
    expect(d).toMatch(/Pre-made kind first; compose for a still picture; canvas for a live one/);
    expect(d).toMatch(/Up to 3 cards an answer/);
    expect(surfaceToolDescription('both', false)).toMatch(
      /Pre-made kind first, then compose for any picture/,
    );
  });
});

describe('the checker', () => {
  it('draws a page of its own, a bare fragment too, and keeps the spec as written', () => {
    const r = check({ title: 'A turning square', html: PAGE, height: 300, note: 'Drag to turn it.' });
    expect(r.ok, said(r)).toBe(true);
    if (r.ok)
      expect(r.call).toEqual({
        kind: 'canvas',
        spec: { title: 'A turning square', html: PAGE, height: 300, note: 'Drag to turn it.' },
      });
    expect(
      check({ title: 'A whole page', html: `<!doctype html><html><body>${PAGE}</body></html>` }).ok,
    ).toBe(true);
  });

  it('allows what needs no network: data pictures, inline SVG, a link, requestAnimationFrame', () => {
    const html =
      '<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="40" height="40"><use xlink:href="#a"/></svg>' +
      '<img src="data:image/png;base64,AAAA"><a href="https://example.com/spec">the spec</a>' +
      '<style>.a{background:url(data:image/png;base64,AAAA)}</style><script>setTimeout(function(){},10)</script>';
    const r = check({ title: 'Inline only', html });
    expect(r.ok, said(r)).toBe(true);
  });

  it('refuses what would leave the card blank, in one sentence that says what to write instead', () => {
    for (const html of [
      '<script src="https://cdn.jsdelivr.net/npm/three@0.160/build/three.min.js"></script><div id=c></div>',
      '<script src="//cdnjs.cloudflare.com/x.js"></script>',
      '<link rel="stylesheet" href="https://fonts.googleapis.com/css?family=Inter">',
      '<style>@import url("https://fonts.googleapis.com/css");</style>',
      '<style>.a{background:url(https://example.com/a.png)}</style>',
      '<img src="https://example.com/a.png">',
      '<script type="module">import * as T from "https://unpkg.com/three";</script>',
      '<script>fetch("/data.json").then(r=>r.json())</script>',
      '<script>const s=new WebSocket("wss://x")</script>',
      '<script>const w=new Worker("w.js")</script>',
    ]) {
      const s = refuses(`<div id=c></div>${html}`, 'canvas_external');
      expect(s).toMatch(/runs with no network, so it cannot load/);
      expect(s).toMatch(/draw with canvas, SVG or CSS 3D/);
    }
    expect(refuses('<script>fetch("x")</script>', 'canvas_external')).toMatch(/fetch, XMLHttpRequest/);
  });

  it('refuses an empty or oversized page, a description of one, a secret field and a height out of range', () => {
    refuses('   ', 'canvas_empty');
    refuses(`<p>${'x'.repeat(CANVAS_LIMITS.html + 10)}</p>`, 'canvas_too_big');
    refuses('A rotating cube of the board', 'canvas_not_html');
    refuses('<input type="password" name="p">', 'canvas_secret');
    // The normaliser holds a height to the limits; the checker still refuses one that reaches it unread.
    const raw = (height: number) =>
      checkSurface({ kind: 'canvas', spec: { title: 'x', html: PAGE, height } });
    expect(said(raw(50))).toMatch(/160 to 900 pixels tall/);
    expect(said(raw(5000))).toMatch(/canvas_height/);
    expect(check({ title: 'x', html: PAGE, height: 50 }).ok).toBe(true);
    expect(said(check({ title: '', html: PAGE }))).toMatch(/title: say in a few words/);
  });

  it('holds the title and note to plain text, and names a field it does not have', () => {
    expect(said(check({ title: 'A <b>bold</b> title', html: PAGE }))).toMatch(/markup/);
    expect(said(checkSurface({ kind: 'canvas', spec: { title: 'x', html: PAGE, js: 'x' } }))).toMatch(
      /no field "js"/,
    );
  });

  it('is not held to the 16 KB of the small kinds, only to its own 128 KB', () => {
    const html = `<div>${'a'.repeat(60_000)}</div>${PAGE}`;
    expect(check({ title: 'Big but fine', html }).ok).toBe(true);
  });
});

describe('the first try a model writes', () => {
  it('reads code, name and a height in words, and takes a Markdown fence off the page', () => {
    const n = normaliseSurfaceCall({
      kind: 'canvas',
      spec: {
        name: 'Pi board',
        code: `\`\`\`html\n${PAGE}\n\`\`\``,
        height: '520px',
        width: 600,
        theme: 'dark',
      },
    });
    expect(n.call).toEqual({ kind: 'canvas', spec: { title: 'Pi board', html: PAGE, height: 520 } });
    const notes = n.notes.join(' | ');
    expect(notes).toMatch(/code read as html/);
    expect(notes).toMatch(/name read as title/);
    expect(notes).toMatch(/Markdown fence around html was taken off/);
    expect(notes).toMatch(/height "520px" read as a number/);
    expect(notes).toMatch(/left out width, theme/);
    expect(checkSurface(n.call).ok).toBe(true);
  });

  it('takes the title from the page’s own <title>, and holds a height to the limits', () => {
    const n = normaliseSurfaceCall({
      kind: 'canvas',
      spec: { html: `<title>Orbits</title>${PAGE}`, height: 5000 },
    });
    expect((n.call as { spec: { title: string; height: number } }).spec).toMatchObject({
      title: 'Orbits',
      height: CANVAS_LIMITS.heightMax,
    });
    expect(n.notes.join(' | ')).toMatch(/title read from the page/);
    expect(n.notes.join(' | ')).toMatch(/height 5000 held to 900/);
  });

  it('is safe to apply again', () => {
    const once = normaliseSurfaceCall({ kind: 'canvas', spec: { name: 'x', code: PAGE, height: '300px' } });
    const twice = normaliseSurfaceCall(once.call);
    expect(twice.call).toEqual(once.call);
    expect(twice.notes).toEqual([]);
  });
});

describe('three cards in one answer, and the text forms', () => {
  const card = { kind: 'canvas', spec: { title: 'Live', html: PAGE } };

  it('a canvas, a sketch and a chart sit together; a fourth is refused', () => {
    expect(checkSurface(card, { earlier: [{ kind: 'compose' }, { kind: 'chart' }] }).ok).toBe(true);
    const r = checkSurface(card, { earlier: [{ kind: 'compose' }, { kind: 'chart' }, { kind: 'canvas' }] });
    expect(r.ok).toBe(false);
    expect(said(r)).toMatch(/too_many_cards: 3 cards an answer at most/);
  });

  it('compiles to a Canvas component whose page is data, never an instruction', () => {
    const m = compileSurface({
      id: 'sf_0123456789abcdef',
      kind: 'canvas',
      spec: card.spec,
      source: 'model',
      run_id: null,
      wait: false,
      private: false,
      tainted: false,
    });
    const root = m.createSurface.components[0] as unknown as Record<string, unknown>;
    expect(root).toMatchObject({ component: 'Canvas', title: 'Live', height: CANVAS_LIMITS.heightDefault });
    expect(root.html).toEqual({ '@path': '/html' });
    expect(m.createSurface.dataModel).toEqual({ html: PAGE });
  });

  it('is said in words for a client that cannot run it, and in one line for history, never the page', () => {
    const checked = checkSurface(card);
    if (!checked.ok) throw new Error(said(checked));
    expect(surfaceText(checked.call)).toMatch(/^Live canvas: Live\nA page that runs in NVX Ancile/);
    expect(surfaceText(checked.call)).not.toContain('requestAnimationFrame');
    expect(surfaceLine(checked.call, '25 Nov')).toBe('Live canvas: Live, as shown on 25 Nov');
  });

  it('lowers to A2UI’s basic catalogue as its text form, so an export never carries a page', () => {
    const msgs = lowerSurface({
      id: 'sf_0123456789abcdef',
      kind: 'canvas',
      spec: card.spec,
      status: 'shown',
      answer: null,
    });
    const json = JSON.stringify(msgs);
    expect(json).toContain('Live canvas: Live');
    expect(json).not.toContain('requestAnimationFrame');
  });
});
