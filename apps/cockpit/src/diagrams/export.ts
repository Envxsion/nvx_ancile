/**
 * ------------------------------------------------------------------
 *  Title    |  Diagram export: SVG, PNG and one self-contained page
 *  Ref      |  roadmap DI1
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Take a diagram out of NVX Ancile as it looks now, in the
 *           |  world and contrast in force, for a document, a message
 *           |  or a page you send.
 *  How      |  exportSvg() draws the laid-out diagram (nudges applied)
 *           |  as one SVG text: the same boxes, lines, glyphs and kind
 *           |  weights as the screen (kinds.ts), with the colours the
 *           |  tokens resolve to right now (readPalette) written in,
 *           |  because a saved file has no stylesheet. exportPng()
 *           |  draws that SVG onto a canvas at twice the size.
 *           |  exportPage() wraps it in a page with no script, a
 *           |  content security policy that allows nothing but its own
 *           |  styles and an outline of what the diagram holds, so it
 *           |  opens anywhere.
 *  Note     |  Every piece of text in a diagram came from a model, a
 *           |  repository or the web: it goes through esc() and into
 *           |  text nodes only, never into markup, a URL or a style.
 *           |  An export is a picture to communicate with, not proof.
 * ------------------------------------------------------------------
 */

import type { DiagramSpec } from '@nvx/contracts';
import { DIAGRAM_GEOMETRY as G, stripUnsafe, textWidth } from '@nvx/contracts';
import { LINK_KINDS, NODE_KINDS } from './kinds';
import { type Placed, type PlacedNode, routeLink } from './layout';

/** The colours an export writes in. In the app they are read from the tokens in force. */
export interface Palette {
  ground: string;
  surface: string;
  well: string;
  ink: string;
  ink2: string;
  ink3: string;
  hair: string;
}

/** Plain named colours for tests and for a page opened before the tokens load (the app reads its tokens). */
export const FALLBACK_PALETTE: Palette = {
  ground: 'white',
  surface: 'whitesmoke',
  well: 'gainsboro',
  ink: 'black',
  ink2: 'dimgray',
  ink3: 'gray',
  hair: 'silver',
};

/** What the tokens resolve to on this element right now (Day or Night, normal or high contrast). */
export function readPalette(el: Element = document.documentElement): Palette {
  const css = getComputedStyle(el);
  const get = (name: string, fallback: string) => css.getPropertyValue(name).trim() || fallback;
  return {
    ground: get('--ground', FALLBACK_PALETTE.ground),
    surface: get('--surface', FALLBACK_PALETTE.surface),
    well: get('--well', FALLBACK_PALETTE.well),
    ink: get('--ink', FALLBACK_PALETTE.ink),
    ink2: get('--ink-2', FALLBACK_PALETTE.ink2),
    ink3: get('--ink-3', FALLBACK_PALETTE.ink3),
    hair: get('--hair-2', FALLBACK_PALETTE.hair),
  };
}

/** Text for an XML text node or an attribute: no markup, no control characters. */
export function esc(s: string): string {
  return stripUnsafe(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

const num = (n: number) => String(Math.round(n * 10) / 10);

/** A line of text whose first strong letter is Hebrew, Arabic or the like reads right to left. */
export const isRtl = (s: string): boolean => {
  const first = /[\p{L}]/u.exec(s)?.[0];
  return !!first && /[֐-ࣿיִ-﷿ﹰ-﻿]/u.test(first);
};

const FONT = 'ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';

function glyph(paths: readonly string[], x: number, y: number, color: string): string {
  return `<g transform="translate(${num(x)} ${num(y)})" fill="none" stroke="${esc(color)}" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round">${paths.map((d) => `<path d="${d}"/>`).join('')}</g>`;
}

function nodeSvg(n: PlacedNode, p: Palette): string {
  const k = NODE_KINDS[n.kind];
  const textX = n.x + G.padX + G.glyphW;
  const top = n.y + (n.h - n.lines.length * G.lineHeight) / 2;
  const lines = n.lines
    .map((line, i) => {
      const rtl = isRtl(line);
      const x = rtl ? n.x + n.w - G.padX : textX;
      return `<text x="${num(x)}" y="${num(top + i * G.lineHeight + G.lineHeight * 0.76)}" font-size="${G.font}" fill="${esc(p.ink)}"${rtl ? ' text-anchor="start" direction="rtl"' : ''}>${esc(line)}</text>`;
    })
    .join('');
  const stack =
    n.holds !== undefined
      ? `<rect x="${num(n.x + 4)}" y="${num(n.y + 4)}" width="${num(n.w)}" height="${num(n.h)}" rx="6" fill="${esc(p.well)}" stroke="${esc(p.hair)}" stroke-width="1"/>`
      : '';
  return `${stack}<rect x="${num(n.x)}" y="${num(n.y)}" width="${num(n.w)}" height="${num(n.h)}" rx="6" fill="${esc(p.surface)}" stroke="${esc(p.ink2)}" stroke-width="${k.weight}"/>${glyph(k.glyph, n.x + G.padX, n.y + (n.h - 16) / 2, p.ink2)}${lines}`;
}

/** The diagram as one SVG text, in the colours of `palette`. */
export function exportSvg(
  placed: Placed,
  spec: Pick<DiagramSpec, 'title'>,
  palette: Palette = FALLBACK_PALETTE,
): string {
  const p = palette;
  const byId = new Map<string, PlacedNode>(placed.nodes.map((n) => [n.id, n]));
  const groups = placed.groups
    .map(
      (g) =>
        `<rect x="${num(g.x)}" y="${num(g.y)}" width="${num(g.w)}" height="${num(g.h)}" rx="10" fill="${esc(p.well)}" stroke="${esc(p.hair)}" stroke-width="1"/><text x="${num(g.x + 14)}" y="${num(g.y + 22)}" font-size="${G.font}" font-weight="600" fill="${esc(p.ink2)}">${esc(g.label)}</text>`,
    )
    .join('');
  const links = placed.links
    .flatMap((l) => {
      const a = byId.get(l.from);
      const b = byId.get(l.to);
      if (!a || !b) return [];
      const style = LINK_KINDS[l.kind];
      const r = routeLink(a, b, a === b);
      const line = `<path d="${r.d}" fill="none" stroke="${esc(p.ink3)}" stroke-width="${style.weight}"${style.dash ? ` stroke-dasharray="${style.dash}"` : ''} marker-end="url(#arrow)"/>`;
      if (!l.label) return [line];
      const w = textWidth(l.label, G.linkFont) + 10;
      return [
        `${line}<rect x="${num(r.mid.x - w / 2)}" y="${num(r.mid.y - 9)}" width="${num(w)}" height="18" rx="4" fill="${esc(p.ground)}" stroke="${esc(p.hair)}" stroke-width="1"/><text x="${num(r.mid.x)}" y="${num(r.mid.y + 4)}" font-size="${G.linkFont}" text-anchor="middle" fill="${esc(p.ink2)}"${isRtl(l.label) ? ' direction="rtl"' : ''}>${esc(l.label)}</text>`,
      ];
    })
    .join('');
  const nodes = placed.nodes.map((n) => nodeSvg(n, p)).join('');
  const w = Math.ceil(placed.width);
  const h = Math.ceil(placed.height);
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" role="img" aria-label="${esc(`Diagram: ${spec.title}`)}" font-family='${FONT}'><title>${esc(spec.title)}</title><defs><marker id="arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="9" markerHeight="9" markerUnits="userSpaceOnUse" orient="auto-start-reverse"><path d="M1 1.5L9 5L1 8.5z" fill="${esc(p.ink3)}"/></marker></defs><rect width="${w}" height="${h}" fill="${esc(p.ground)}"/>${groups}${links}${nodes}</svg>`;
}

/** A file name from a title: letters, digits and hyphens. */
export function fileStem(title: string): string {
  const s = title
    .normalize('NFKD')
    .replace(/[^\p{L}\p{N}]+/gu, '-')
    .replace(/^-+|-+$/g, '')
    .toLowerCase()
    .slice(0, 60);
  return s || 'diagram';
}

/** The diagram as a page that opens anywhere: no script, nothing loaded from outside, an outline for readers. */
export function exportPage(placed: Placed, spec: DiagramSpec, palette: Palette = FALLBACK_PALETTE): string {
  const svg = exportSvg(placed, spec, palette);
  const label = new Map(spec.nodes.map((n) => [n.id, n.label]));
  const pinned = spec.nodes.filter((n) => n.evidence);
  const rows = pinned
    .map((n) => {
      const e = n.evidence as NonNullable<typeof n.evidence>;
      const commit = (e.commit ?? spec.commit ?? '').slice(0, 12);
      return `<li><span>${esc(n.label)}</span> <code>${esc(e.file)}:${e.line}${e.end_line ? `-${e.end_line}` : ''}${commit ? ` @ ${esc(commit)}` : ''}</code></li>`;
    })
    .join('');
  const outline = spec.links
    .slice(0, 300)
    .map(
      (l) =>
        `<li>${esc(label.get(l.from) ?? l.from)} ${esc(LINK_KINDS[l.kind].word)} ${esc(label.get(l.to) ?? l.to)}${l.label ? ` (${esc(l.label)})` : ''}</li>`,
    )
    .join('');
  const p = palette;
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:">
<title>${esc(spec.title)}</title>
<style>
body{margin:0;background:${esc(p.ground)};color:${esc(p.ink)};font:15px/1.5 ${FONT}}
main{max-width:1200px;margin:0 auto;padding:24px 20px}
h1{font-size:20px;margin:0 0 16px}
.d{overflow:auto;border:1px solid ${esc(p.hair)};border-radius:10px}
.d svg{display:block;max-width:none}
details{margin-top:16px;color:${esc(p.ink2)}}
code{font:13px ui-monospace,SFMono-Regular,Consolas,monospace}
footer{margin-top:24px;font-size:13px;color:${esc(p.ink3)}}
</style>
</head>
<body>
<main>
<h1>${esc(spec.title)}</h1>
<div class="d">${svg}</div>
${pinned.length ? `<details open><summary>Where it comes from</summary><ul>${rows}</ul></details>` : ''}
${spec.links.length ? `<details><summary>Links as a list</summary><ul>${outline}</ul></details>` : ''}
<footer>Drawn by NVX Ancile. A picture to explain with, not proof.</footer>
</main>
</body>
</html>
`;
}

/** The SVG as a PNG at twice the size. Rejects, with words a person can read, if the browser cannot draw it. */
export async function exportPng(svg: string, width: number, height: number, scale = 2): Promise<Blob> {
  const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml;charset=utf-8' }));
  try {
    const img = new Image();
    img.decoding = 'async';
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error('The browser could not draw this diagram as an image.'));
      img.src = url;
    });
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(width * scale));
    canvas.height = Math.max(1, Math.round(height * scale));
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('The browser could not make a canvas to draw on.');
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    return await new Promise<Blob>((resolve, reject) =>
      canvas.toBlob(
        (b) => (b ? resolve(b) : reject(new Error('The browser could not save the image.'))),
        'image/png',
      ),
    );
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** Hand a file to the browser's download. */
export function download(name: string, blob: Blob): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.rel = 'noopener';
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
