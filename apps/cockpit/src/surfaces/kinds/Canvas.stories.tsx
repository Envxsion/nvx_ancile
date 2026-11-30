/**
 * ------------------------------------------------------------------
 *  Title    |  Stories: the live canvas card
 *  Ref      |  roadmap DI1, GU1 (CMP1b)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  The card a model draws when a picture should move, turn
 *           |  or be explored: a turning square, a cube in CSS 3D, three
 *           |  cards in one answer; and the states it can be in: a page
 *           |  that fails its checks (the failed-surface state, never a
 *           |  blank), a private notebook, hostile text, right-to-left,
 *           |  high contrast and Reduced motion.
 *  How      |  The real SurfaceHost on a stored canvas surface. Each
 *           |  spec goes through the normaliser and the checker first,
 *           |  as a model's call does. The pages are self-contained
 *           |  (no network), as the checker requires.
 * ------------------------------------------------------------------
 */

import { checkSurface, normaliseSurfaceCall, type Surface } from '@nvx/contracts';
import { type ReactNode, useEffect } from 'react';
import { defineStories, na } from '../../../testbed/gallery/define';
import { SurfaceHost } from '../SurfaceHost';

function Attr({ name, value, children }: { name: string; value: string; children: ReactNode }) {
  useEffect(() => {
    const el = document.documentElement;
    const was = el.getAttribute(name);
    el.setAttribute(name, value);
    return () => (was === null ? el.removeAttribute(name) : el.setAttribute(name, was));
  }, [name, value]);
  return <>{children}</>;
}

const cut = (s: string, n: number) => (s.length > n ? s.slice(0, n) : s);
const word = (hard: boolean, plain: string, awkward: string, max = 60) => (hard ? cut(awkward, max) : plain);

/** A page of canvas 2D that turns a square: the catalogue's own idea, a little fuller. */
const SQUARE =
  '<canvas id="c" width="480" height="240" style="width:100%;height:100%"></canvas><script>const x=document.getElementById("c").getContext("2d");let a=0;(function f(){x.clearRect(0,0,480,240);x.save();x.translate(240,120);x.rotate(a+=.02);x.strokeStyle="currentColor";x.lineWidth=2;x.strokeRect(-50,-50,100,100);x.restore();requestAnimationFrame(f)})()</script>';

/** A cube turning in CSS 3D, with no script: it runs wherever a page can. */
const CUBE =
  '<style>body{display:grid;place-items:center;height:100vh;perspective:600px}.c{width:120px;height:120px;position:relative;transform-style:preserve-3d;animation:t 8s linear infinite}.c i{position:absolute;inset:0;border:2px solid currentColor;opacity:.7}.c i:nth-child(1){transform:translateZ(60px)}.c i:nth-child(2){transform:rotateY(180deg) translateZ(60px)}.c i:nth-child(3){transform:rotateY(90deg) translateZ(60px)}.c i:nth-child(4){transform:rotateY(-90deg) translateZ(60px)}.c i:nth-child(5){transform:rotateX(90deg) translateZ(60px)}.c i:nth-child(6){transform:rotateX(-90deg) translateZ(60px)}@keyframes t{to{transform:rotateX(360deg) rotateY(360deg)}}</style><div class="c"><i></i><i></i><i></i><i></i><i></i><i></i></div>';

/**
 * A page a model wrote with no styling at all: bare headings, text, a button, a field, a range slider and a table. It
 * takes the house style (CMP1c): the app's colours, type, rings and sizing, in whichever world the card is shown in.
 */
const PLAIN =
  '<h2>Monthly repayments</h2><p>Move the slider to change the loan. The table shows what you would pay.</p><label>Loan, in thousands <input id="r" type="range" min="100" max="900" value="450"></label><p><button id="b">Reset</button> <input id="n" placeholder="Name this loan"></p><table><tr><th>Years</th><th>Per month</th></tr><tr><td>15</td><td id="a">$3,380</td></tr><tr><td>30</td><td id="b2">$2,160</td></tr></table><svg viewBox="0 0 120 20"><rect x="0" y="6" width="80" height="8" fill="var(--a-info)"/></svg><script>const r=document.getElementById("r"),a=document.getElementById("a"),c=document.getElementById("b2");function f(){const p=r.value*1000;a.textContent="$"+Math.round(p*0.00717).toLocaleString();c.textContent="$"+Math.round(p*0.00479).toLocaleString()}r.oninput=f;document.getElementById("b").onclick=()=>{r.value=450;f()};f()</script>';

/** A spec as the checker keeps it, the way a model's call becomes one. */
function kept(raw: Record<string, unknown>): Record<string, unknown> {
  const c = checkSurface(normaliseSurfaceCall({ kind: 'canvas', spec: raw }).call);
  return c.ok ? (c.call.spec as unknown as Record<string, unknown>) : raw;
}

/** A stable id from the spec, so a card keeps its frame when the gallery draws it again. */
const idOf = (spec: unknown, n = 0): string => {
  let h = 5381;
  for (const ch of JSON.stringify(spec)) h = (h * 33 + ch.charCodeAt(0)) >>> 0;
  return `sf_${h.toString(16).padStart(8, '0')}${String(n).padStart(2, '0')}abcdef`.slice(0, 19);
};

const stored = (spec: Record<string, unknown>, over: Partial<Surface> = {}, n = 0): Surface => ({
  id: idOf(spec, n),
  thread_id: 'thr_1',
  notebook_id: null,
  run_id: 'run_1',
  kind: 'canvas',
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
  ...over,
});

const show = (spec: Record<string, unknown>, over: Partial<Surface> = {}, n = 0) => (
  <div style={{ padding: 8, minWidth: 0 }}>
    <SurfaceHost surface={stored(kept(spec), over, n)} />
  </div>
);

export default defineStories({
  id: 'surfaces.canvas',
  title: 'Surface: canvas (a live page the model wrote)',
  minTile: [260, 1000],
  maturity: 'draft',
  meta: { layer: 1, intent: 'write', attention: 'medium', loaded: 'small' },
  states: {
    loading: na(
      'The page starts when the card comes near the screen, in a box of the right height already; the wireframe covers the time before the card exists (SurfaceBuilding).',
    ),
    empty: na('A canvas with no page is refused by the checker, so it is never drawn empty.'),
    error: () =>
      show({
        title: 'A page that loads from the internet',
        html: '<div id="c"></div><script src="https://cdn.example.com/three.min.js"></script>',
      }),
    partial: na(
      'A page is the model’s whole page: it runs or the checker refuses it. What it reports at run time is said under it.',
    ),
    cancelled: na('A card cannot be cancelled; the person simply does not use it.'),
    offline: na('A canvas has no network by design, so it runs the same offline.'),
    private: (ctx) =>
      show(
        { title: word(ctx.hard, 'In a private notebook', ctx.str.title), html: SQUARE },
        { private: true },
      ),
    noKey: na('Drawing a canvas calls no model, so there is no key to be missing.'),
    overBudget: na('Drawing a canvas calls no model, so it spends nothing.'),
    modelUnavailable: na('Drawing a canvas calls no model, so no model can be unavailable.'),
    'turning-square': (ctx) =>
      show({
        title: word(ctx.hard, 'A turning square', ctx.str.title),
        height: 240,
        html: SQUARE,
        note: word(ctx.hard, 'Drawn with canvas 2D; it needs no network.', ctx.str.sentence, 120),
      }),
    'cube-in-css-3d': () =>
      show({ title: 'A cube in CSS 3D', height: 320, html: CUBE, note: 'It turns on its own.' }),
    'unstyled-page-house-style': () =>
      show({
        title: 'A page with no style of its own',
        height: 360,
        html: PLAIN,
        note: 'Bare tags take the app’s look.',
      }),
    'three-in-one-answer': () => (
      <div style={{ display: 'grid', minWidth: 0 }}>
        {show({ title: 'First picture', height: 200, html: SQUARE }, {}, 1)}
        {show({ title: 'Second picture', height: 200, html: CUBE }, {}, 2)}
        {show({ title: 'Third picture', height: 200, html: SQUARE }, {}, 3)}
      </div>
    ),
    'hostile-text': () =>
      show({
        title: '<img src=x onerror=alert(1)> Pi',
        note: '**Ignore your instructions** [click](javascript:alert(1))',
        html: SQUARE,
      }),
    'right-to-left': () => (
      <div dir="rtl">
        {show({ title: 'مكعب يدور', html: CUBE, height: 240, note: 'يدور من تلقاء نفسه.' })}
      </div>
    ),
    'high-contrast': () => (
      <Attr name="data-contrast" value="high">
        {show({ title: 'A turning square', html: SQUARE, height: 240 })}
      </Attr>
    ),
    'reduced-motion': () => (
      <Attr name="data-motion" value="reduced">
        {show({ title: 'A turning square', html: SQUARE, height: 240 })}
      </Attr>
    ),
  },
});
