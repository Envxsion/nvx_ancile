/**
 * ------------------------------------------------------------------
 *  Title    |  Textures of the other six themes (layer 1)
 *  Ref      |  TT1 (spec TT1 §A) · DX3 §5
 *  ID       |  aperture
 * ------------------------------------------------------------------
 *  Purpose  |  The ground under the tiles for Ivory silk, Sandstone,
 *           |  Chalk paper, Obsidian, Ember and Maroon silk. Each is
 *           |  made of one material and read only by its light:
 *           |  woven thread, sand with faint strata, paper tooth,
 *           |  glass breaks, ash with a few warm cracks, twill.
 *  How      |  moreTextureSvg() returns an SVG document, pure and
 *           |  deterministic (the same seed gives the same paths).
 *           |  textures.ts loads this file only when one of the six
 *           |  is on screen (textureUrlFor), so it is its own chunk
 *           |  and the entry carries none of it.
 *  Note     |  Colours come in as rgb triples (a data URI cannot read
 *           |  custom properties). Performance mode never asks for a
 *           |  texture: the caller skips the layer.
 * ------------------------------------------------------------------
 */

import type { TextureColours } from './textures';

export type MoreLook = 'ivory-silk' | 'sandstone' | 'chalk-paper' | 'obsidian' | 'ember' | 'maroon-silk';

export const MORE_LOOKS: readonly MoreLook[] = [
  'ivory-silk',
  'sandstone',
  'chalk-paper',
  'obsidian',
  'ember',
  'maroon-silk',
];

function rnd(seed: number): () => number {
  let s = seed;
  return () => {
    s = (s * 16807) % 2147483647;
    return s / 2147483647;
  };
}

/** Fine noise as one rectangle. `rgb` is the grain's colour; the alpha is the strength. */
function grain(rgb: string, opacity: number, freq = 0.9): string {
  const [r, g, b] = rgb.split(' ').map((v) => (Number(v) / 255).toFixed(3));
  return `<filter id='n'><feTurbulence type='fractalNoise' baseFrequency='${freq}' numOctaves='2' stitchTiles='stitch'/><feColorMatrix values='0 0 0 0 ${r} 0 0 0 0 ${g} 0 0 0 0 ${b} 0 0 0 .55 0'/></filter><rect width='100%' height='100%' filter='url(#n)' opacity='${opacity}'/>`;
}

/** A tile of crossing thread, repeated over the whole ground. */
function pattern(id: string, w: number, h: number, body: string): string {
  return `<pattern id='${id}' width='${w}' height='${h}' patternUnits='userSpaceOnUse'>${body}</pattern><rect width='100%' height='100%' fill='url(#${id})'/>`;
}

/** Wavy bedding lines, a few pixels apart, like layers in a cut face. */
function strata(w: number, h: number, seed: number): string[] {
  const r = rnd(seed);
  const out: string[] = [];
  for (let y = 20; y < h; y += 38 + r() * 30) {
    let d = '';
    const p = r() * 6.28;
    const amp = 4 + r() * 10;
    for (let x = 0; x <= w; x += 40)
      d += `${x ? 'L' : 'M'}${x} ${(y + Math.sin(x / 260 + p) * amp + Math.sin(x / 90 + p * 2) * 2).toFixed(1)}`;
    out.push(d);
  }
  return out;
}

/** Shallow arcs, the way glass breaks. */
function breaks(w: number, h: number, seed: number): string[] {
  const r = rnd(seed);
  const out: string[] = [];
  for (let i = 0; i < 12; i++) {
    const cx = r() * w;
    const cy = r() * h;
    const R = 120 + r() * 380;
    const a0 = r() * 6.28;
    const a1 = a0 + 0.6 + r() * 1.2;
    out.push(
      `M${(cx + Math.cos(a0) * R).toFixed(0)} ${(cy + Math.sin(a0) * R).toFixed(0)}A${R.toFixed(0)} ${R.toFixed(0)} 0 0 1 ${(cx + Math.cos(a1) * R).toFixed(0)} ${(cy + Math.sin(a1) * R).toFixed(0)}`,
    );
  }
  return out;
}

/** Hairline cracks that wander and now and then fork. */
function cracks(w: number, h: number, seed: number, n: number): string[] {
  const r = rnd(seed);
  const out: string[] = [];
  for (let i = 0; i < n; i++) {
    let x = r() * w;
    let y = r() * h;
    let a = r() * 6.28;
    let d = `M${x.toFixed(0)} ${y.toFixed(0)}`;
    const len = 14 + Math.floor(r() * 26);
    for (let j = 0; j < len; j++) {
      a += (r() - 0.5) * 0.9;
      x += Math.cos(a) * (10 + r() * 16);
      y += Math.sin(a) * (10 + r() * 16);
      d += `L${x.toFixed(0)} ${y.toFixed(0)}`;
      if (r() < 0.08) {
        let bx = x;
        let by = y;
        let ba = a + (r() < 0.5 ? 1 : -1) * (0.8 + r());
        let bd = `M${bx.toFixed(0)} ${by.toFixed(0)}`;
        for (let k = 0; k < 6; k++) {
          ba += (r() - 0.5) * 0.8;
          bx += Math.cos(ba) * 12;
          by += Math.sin(ba) * 12;
          bd += `L${bx.toFixed(0)} ${by.toFixed(0)}`;
        }
        out.push(bd);
      }
    }
    out.push(d);
  }
  return out;
}

const stroke = (paths: string[], rgb: string, a: number, wd: number) =>
  paths
    .map(
      (d) => `<path d='${d}' fill='none' stroke='rgb(${rgb})' stroke-opacity='${a}' stroke-width='${wd}'/>`,
    )
    .join('');

/** The texture as an SVG document, or null for a look that has none of its own. Pure. */
export function moreTextureSvg(
  look: string,
  w: number,
  h: number,
  seed: number,
  c: TextureColours,
): string | null {
  const open = `<svg xmlns='http://www.w3.org/2000/svg' width='${w}' height='${h}' viewBox='0 0 ${w} ${h}' preserveAspectRatio='none'>`;
  switch (look) {
    case 'ivory-silk':
      // Warp and weft, a faint diagonal weave in the shade colour, over fine grain.
      return `${open}${pattern('wv', 8, 8, `<path d='M-2 2l4-4M0 8l8-8M6 10l4-4' stroke='rgb(${c.shade})' stroke-opacity='.08'/><path d='M0 0l8 8' stroke='rgb(${c.shade})' stroke-opacity='.035'/>`)}${grain(c.shade, 0.06)}</svg>`;
    case 'maroon-silk':
      // The same weave, lit from the side: pale threads on a dark ground.
      return `${open}${pattern('wv', 8, 8, `<path d='M-2 2l4-4M0 8l8-8M6 10l4-4' stroke='rgb(${c.light})' stroke-opacity='.055'/><path d='M0 0l8 8' stroke='rgb(${c.light})' stroke-opacity='.028'/>`)}${grain(c.light, 0.07)}</svg>`;
    case 'sandstone':
      // Sand grain, coarser than plaster, with broad bedding lines.
      return `${open}${stroke(strata(w, h, seed), c.shade, 0.075, 7)}${grain(c.shade, 0.15, 0.7)}</svg>`;
    case 'chalk-paper':
      // Paper tooth: a laid pattern of fine lines, and a little fibre.
      return `${open}${pattern('ld', 44, 4, `<path d='M0 .5h44' stroke='rgb(${c.shade})' stroke-opacity='.045'/><path d='M.5 0v4' stroke='rgb(${c.shade})' stroke-opacity='.065'/>`)}${grain(c.shade, 0.06, 1.4)}</svg>`;
    case 'obsidian': {
      // Glass breaks that catch cool and warm light, over very little grain: it is meant to look smooth.
      const arcs = breaks(w, h, seed);
      const glow1 = c.glow1 ?? c.light;
      const glow2 = c.glow2 ?? c.light;
      return `${open}${stroke(
        arcs.filter((_, i) => i % 2 === 0),
        glow1,
        0.09,
        1.6,
      )}${stroke(
        arcs.filter((_, i) => i % 2 === 1),
        glow2,
        0.07,
        1.6,
      )}${grain(c.light, 0.04)}</svg>`;
    }
    case 'ember': {
      // Ash grain, a few warm cracks, and a low glow along the bottom edge.
      const glow1 = c.glow1 ?? c.light;
      const fis = cracks(w, h, seed, Math.max(6, Math.round((w * h) / 90000)));
      return `${open}<defs><linearGradient id='gl' x1='0' y1='1' x2='0' y2='0'><stop offset='0' stop-color='rgb(${glow1})' stop-opacity='.14'/><stop offset='.45' stop-color='rgb(${glow1})' stop-opacity='0'/></linearGradient></defs><rect width='100%' height='100%' fill='url(#gl)'/>${stroke(fis, glow1, 0.2, 1.1)}${grain(c.light, 0.08)}</svg>`;
    }
    default:
      return null;
  }
}
