/**
 * ------------------------------------------------------------------
 *  Title    |  Surface kind: canvas, a live picture on a card
 *  Ref      |  roadmap DI1, GU1 (CMP1b)
 *  ID       |  contracts
 * ------------------------------------------------------------------
 *  Purpose  |  The third tier of card. A pre-made kind when one fits;
 *           |  compose (with a sketch) for a picture that is laid out or
 *           |  drawn and stays still; a canvas when the picture should
 *           |  move, turn, be explored or be simulated (a 3D part you
 *           |  can rotate, physics, an animation, a diagram to click
 *           |  through, a small tool). A model writes that as a page of
 *           |  HTML, CSS and JavaScript, which is what it writes best.
 *  How      |  `{ title, html, height?, note? }`. The page runs in the
 *           |  Cockpit's artifact sandbox (an iframe with an opaque
 *           |  origin, no network, no same-origin access) inside the
 *           |  usual surface frame; the card can open it larger in the
 *           |  artifact panel. Nothing is drawn by NVX Ancile from the
 *           |  page: Core checks only what would make it fail or leave
 *           |  its box (an address to load, fetch, a worker, a secret
 *           |  field, a page that is not a page) and says so in one
 *           |  sentence, so the model fixes it once.
 *  Note     |  Safety is the artifact sandbox's, unchanged: the page can
 *           |  reach nothing of the Cockpit or Core, copy and download
 *           |  are offers the person accepts, and the network stays off
 *           |  (a canvas has no switch for it). The rules here keep a
 *           |  canvas from being blank, not from being unsafe.
 * ------------------------------------------------------------------
 */

import { z } from 'zod';
import type { SurfaceKindInfo } from '../surface-catalog';
import type { SurfaceProblem } from '../surface-check';
import { type KindRules, type Obj, rename } from './rules';

export const CANVAS_LIMITS = {
  title: 90,
  /** The page, in bytes. */
  html: 131_072,
  note: 240,
  heightMin: 160,
  heightMax: 900,
  heightDefault: 420,
} as const;

const text = (max: number) => z.string().max(max * 8);

export const CanvasSpec = z
  .object({
    title: text(CANVAS_LIMITS.title),
    /** The whole page (or the body of one): the checker holds it to the byte limit. */
    html: z.string().max(CANVAS_LIMITS.html * 4),
    /** The frame's height in pixels. Absent: 420. */
    height: z.number().optional(),
    note: text(CANVAS_LIMITS.note).optional(),
  })
  .strict();
export type CanvasSpec = z.infer<typeof CanvasSpec>;

export type CanvasProblemCode =
  | 'canvas_empty'
  | 'canvas_too_big'
  | 'canvas_not_html'
  | 'canvas_external'
  | 'canvas_secret'
  | 'canvas_height';

/** What a page with no network cannot do. Each hit is one sentence, so a model fixes the page once. */
const EXTERNAL: readonly { re: RegExp; what: string }[] = [
  {
    re: /<(?:script|img|image|audio|video|source|track|iframe|embed|object)\b[^>]*\b(?:src|data|poster|href|xlink:href)\s*=\s*["']?\s*(?:https?:)?\/\//i,
    what: 'a script, image, sound, video or frame by address',
  },
  { re: /<link\b[^>]*\bhref\s*=\s*["']?\s*(?:https?:)?\/\//i, what: 'a style sheet or font by address' },
  { re: /url\(\s*["']?\s*(?:https?:)?\/\//i, what: 'a picture or font by address in CSS' },
  { re: /@import\b/i, what: 'a style sheet with @import' },
  { re: /\bimport\s*(?:\(|[^;]*?\bfrom\s*)["']\s*(?:https?:)?\/\//i, what: 'a module by address' },
  {
    re: /\bfetch\s*\(|\bnew\s+(?:XMLHttpRequest|WebSocket|EventSource)\b|\bsendBeacon\s*\(|\bimportScripts\s*\(/,
    what: 'anything with fetch, XMLHttpRequest, WebSocket or a beacon',
  },
  { re: /\bnew\s+(?:Shared)?Worker\s*\(/, what: 'a worker' },
];

/** The rules of a canvas. Returns how many parts it holds (always 1). */
export function checkCanvas(spec: CanvasSpec, rules: KindRules, out: SurfaceProblem[]): number {
  const L = CANVAS_LIMITS;
  rules.text(out, spec.title, 'title', L.title, true);
  if (!spec.title.trim())
    out.push({
      code: 'canvas_empty',
      where: 'title',
      message: 'title: say in a few words what the canvas shows.',
    });
  rules.text(out, spec.note, 'note', L.note);
  const html = spec.html;
  const bytes = new TextEncoder().encode(html).length;
  if (!html.trim()) {
    out.push({
      code: 'canvas_empty',
      where: 'html',
      message:
        'html: send the page itself (tags, style and script). Call with the kind alone to read the guide.',
    });
  } else if (bytes > L.html) {
    out.push({
      code: 'canvas_too_big',
      where: 'html',
      message: `html: ${Math.ceil(bytes / 1024)} KB, and a canvas page is at most ${L.html / 1024} KB. Cut it to what the picture needs.`,
    });
  } else {
    if (!/<[a-z!][^>]*>/i.test(html) || /^\s*```|```\s*$/.test(html))
      out.push({
        code: 'canvas_not_html',
        where: 'html',
        message:
          'html: send the page itself (tags, style and script), with no Markdown fence or description around it.',
      });
    const seen = new Set<string>();
    for (const e of EXTERNAL) {
      if (!e.re.test(html) || seen.has(e.what)) continue;
      seen.add(e.what);
      out.push({
        code: 'canvas_external',
        where: 'html',
        message: `html: a canvas runs with no network, so it cannot load ${e.what}. Write everything into the page: draw with canvas, SVG or CSS 3D and keep the data in the script.`,
      });
    }
    if (/type\s*=\s*["']?password/i.test(html) || rules.secret.test(spec.title))
      out.push({
        code: 'canvas_secret',
        where: 'html',
        message: 'html: NVX Ancile never asks for a secret in a card. Send the person to Settings, API keys.',
      });
  }
  if (spec.height !== undefined && !(spec.height >= L.heightMin && spec.height <= L.heightMax))
    out.push({
      code: 'canvas_height',
      where: 'height',
      message: `height: ${spec.height}, and a canvas is ${L.heightMin} to ${L.heightMax} pixels tall (${L.heightDefault} when you leave it out).`,
    });
  return 1;
}

/* ---- The names models already use ---------------------------------------------------- */

/**
 * A canvas call with the names models already use read as ours: `code`, `source`, `content` or `page` for `html`;
 * `name` or `heading` for `title`; `description` for `note`; a Markdown fence around the page comes off; a height as
 * "420px" is a number, held to the limits. When there is no title, the page's own <title> is it. Renames and tidies
 * only: every rule stays the checker's.
 */
export function normaliseCanvas(s: Obj, notes: string[]): Obj {
  rename(
    s,
    'html',
    [
      'code',
      'source',
      'content',
      'markup',
      'page',
      'document',
      'body',
      'source_code',
      'sourceCode',
      'html_code',
      'htmlCode',
      'page_html',
      'file',
    ],
    notes,
  );
  rename(s, 'title', ['name', 'label', 'heading', 'headline', 'caption', 'ask'], notes);
  rename(s, 'note', ['description', 'summary', 'explanation', 'subtitle'], notes);
  rename(s, 'height', ['h', 'frame_height', 'frameHeight', 'viewport_height', 'size'], notes);
  if (typeof s.html === 'string') {
    let html: string = s.html;
    const fence = /^\s*```[\w-]*[ \t]*\r?\n([\s\S]*?)\r?\n?```\s*$/.exec(html);
    if (fence?.[1] !== undefined) {
      html = fence[1];
      s.html = html;
      notes.push('the Markdown fence around html was taken off');
    }
    if (typeof s.title !== 'string' || !s.title.trim()) {
      const t = /<title[^>]*>([^<]{1,90})<\/title>/i.exec(html)?.[1]?.trim();
      if (t) {
        s.title = t;
        notes.push('title read from the page’s own <title>');
      }
    }
  }
  if (typeof s.height === 'string') {
    const n = Number.parseFloat(s.height);
    if (Number.isFinite(n)) {
      notes.push(`height ${JSON.stringify(s.height)} read as a number`);
      s.height = n;
    }
  }
  if (typeof s.height === 'number' && Number.isFinite(s.height)) {
    const h = Math.round(Math.min(CANVAS_LIMITS.heightMax, Math.max(CANVAS_LIMITS.heightMin, s.height)));
    if (h !== s.height) notes.push(`height ${s.height} held to ${h}`);
    s.height = h;
  }
  const dropped = [
    'width',
    'w',
    'type',
    'kind',
    'id',
    'theme',
    'interactive',
    'libraries',
    'dependencies',
    'scripts',
    'css',
    'js',
  ].filter((k) => s[k] !== undefined);
  for (const k of dropped) delete s[k];
  if (dropped.length)
    notes.push(
      `left out ${dropped.slice(0, 4).join(', ')}: the page is one html string and the card sets its own width`,
    );
  return s;
}

export const canvasLine = (s: CanvasSpec, at = ''): string =>
  `Live canvas: ${s.title.replace(/\s+/g, ' ').trim().slice(0, 140)}${at}`;

export const canvasText = (s: CanvasSpec): string =>
  [
    `Live canvas: ${s.title.replace(/\s+/g, ' ').trim()}`,
    'A page that runs in NVX Ancile (it moves or reacts to the person), so it has no text form.',
    s.note ? s.note.replace(/\s+/g, ' ').trim() : '',
  ]
    .filter(Boolean)
    .join('\n');

/** The root component and data model of a canvas on the inside wire. */
export function canvasWire(s: CanvasSpec): {
  root: { component: string; [prop: string]: unknown };
  data: Record<string, unknown>;
} {
  return {
    root: {
      component: 'Canvas',
      title: s.title,
      html: { '@path': '/html' },
      height: s.height ?? CANVAS_LIMITS.heightDefault,
      ...(s.note && { note: s.note }),
    },
    data: { html: s.html },
  };
}

/** The line in the tool's description: when the picture should move, turn, be explored or be simulated. */
export const CANVAS_USE =
  'canvas {title, html, height?}: a live page (HTML, CSS, JS; no network) for a picture that should move, turn or be explored: 3D, physics, animation, a diagram to click through, a small tool';

export const CANVAS_INFO: SurfaceKindInfo = {
  available: true,
  use: CANVAS_USE,
  after:
    'Drawn and running. Say in one or two sentences what it shows and how to use it (drag, click, hover); do not paste the page again.',
  guide: [
    'canvas: a live picture on a card, a page of your own HTML, CSS and JavaScript run in a sandbox with no network.',
    'Use it when the picture should move, turn or be explored (3D, physics, an animation, a small tool). A still picture is a compose sketch.',
    `Fields: title (up to ${CANVAS_LIMITS.title}), html (the whole page, up to ${CANVAS_LIMITS.html / 1024} KB), height (${CANVAS_LIMITS.heightMin} to ${CANVAS_LIMITS.heightMax} px, default ${CANVAS_LIMITS.heightDefault}), note (up to ${CANVAS_LIMITS.note}).`,
    'Self-contained: inline style and script, nothing loaded by address (draw with canvas, SVG or CSS 3D). Fill the width; leave the background clear. Bare tags already look like the app. Colours: var(--a-ink, --a-ink-2, --a-surface, --a-well, --a-hair, --a-signal, --a-ok, --a-fail, --a-warn, --a-info) follow Day and Night; canvas code reads one with getComputedStyle(document.documentElement).getPropertyValue("--a-ink"). Label the parts, and let it move on its own when that is the point.',
    'Refused: a script, style, image or font by address, fetch, WebSocket or a worker, a password field, Markdown around the page.',
  ].join('\n'),
  example: {
    kind: 'canvas',
    spec: {
      title: 'A turning square',
      height: 240,
      html: '<canvas id="c" width="480" height="240" style="width:100%"></canvas><script>const x=document.getElementById("c").getContext("2d");let a=0;(function f(){x.clearRect(0,0,480,240);x.save();x.translate(240,120);x.rotate(a+=.02);x.strokeStyle="currentColor";x.strokeRect(-50,-50,100,100);x.restore();requestAnimationFrame(f)})()</script>',
    },
  },
};
