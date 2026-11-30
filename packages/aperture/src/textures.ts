/**
 * ------------------------------------------------------------------
 *  Title    |  Textures (layer 1)
 *  Ref      |  DX3 (spec DX3 §5)
 *  ID       |  aperture
 * ------------------------------------------------------------------
 *  Purpose  |  The texture under the tiles: lime plaster grain by Day,
 *           |  basalt contours by Night. The other six themes' textures
 *           |  (TT1) are in textures-more.ts, a chunk of its own, and
 *           |  come through textureUrlFor().
 *  How      |  textureUrl() builds an SVG, once per look, size, seed and
 *           |  colour set, and returns it as a CSS url("data:...").
 *           |  Results are cached. Colours come in as rgb triples
 *           |  ("58 44 30") because a data URI cannot read custom
 *           |  properties; the caller reads --shade-rgb and --light-rgb.
 *  Note     |  Ported from the approved studies' tex.js (the
 *           |  approved reference). Deterministic: the same seed gives
 *           |  the same paths.
 * ------------------------------------------------------------------
 */

export type TextureLook = 'lime' | 'basalt';

export interface TextureColours {
  /** --shade-rgb (Day contours) */
  shade: string;
  /** --light-rgb (Night contours) */
  light: string;
  /** --glow-1-rgb and --glow-2-rgb, for the themes whose texture is lit by them (textures-more.ts) */
  glow1?: string;
  glow2?: string;
}

function rnd(seed: number): () => number {
  let s = seed;
  return () => {
    s = (s * 16807) % 2147483647;
    return s / 2147483647;
  };
}

/** Closed, wobbling rings round a few centres: the contour lines of a surface. */
export function contourPaths(w: number, h: number, seed: number, step = 34, centres = 3): string[] {
  const r0 = rnd(seed);
  const cs = Array.from({ length: centres }, () => [r0() * w, r0() * h, 0.6 + r0() * 0.8] as const);
  const out: string[] = [];
  for (const [cx, cy, k] of cs) {
    const ph = [r0() * 6.28, r0() * 6.28, r0() * 6.28] as const;
    for (let r = 60; r < Math.max(w, h) * 0.5; r += step + r0() * 10) {
      let d = '';
      for (let i = 0; i <= 72; i++) {
        const a = (i / 72) * Math.PI * 2;
        const rr =
          r *
          k *
          (1 +
            0.12 * Math.sin(3 * a + ph[0]) +
            0.07 * Math.sin(5 * a + ph[1] + r / 90) +
            0.04 * Math.sin(9 * a + ph[2]));
        d += `${i ? 'L' : 'M'}${(cx + Math.cos(a) * rr * 1.35).toFixed(1)} ${(cy + Math.sin(a) * rr).toFixed(1)}`;
      }
      out.push(`${d}Z`);
    }
  }
  return out;
}

const GRAIN =
  "<filter id='n'><feTurbulence type='fractalNoise' baseFrequency='.9' numOctaves='2' stitchTiles='stitch'/><feColorMatrix values='0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 .55 0'/></filter><rect width='100%' height='100%' filter='url(#n)' opacity='.07'/>";

/** The texture as an SVG document. Pure. */
export function textureSvg(look: TextureLook, w: number, h: number, seed: number, c: TextureColours): string {
  const paths = contourPaths(w, h, seed);
  const open = `<svg xmlns='http://www.w3.org/2000/svg' width='${w}' height='${h}' viewBox='0 0 ${w} ${h}' preserveAspectRatio='none'>`;
  if (look === 'lime') {
    // Plaster: faint shaded contours, each with a pale lip one pixel below, over fine grain.
    const lines = paths
      .map(
        (d) =>
          `<path d='${d}' transform='translate(0 1)' fill='none' stroke='rgb(255 255 255)' stroke-opacity='.55'/><path d='${d}' fill='none' stroke='rgb(${c.shade})' stroke-opacity='.09'/>`,
      )
      .join('');
    return `${open}${lines}${GRAIN}</svg>`;
  }
  // Basalt: contours that catch the lamp, over grain
  const lines = paths
    .map((d) => `<path d='${d}' fill='none' stroke='rgb(${c.light})' stroke-opacity='.07'/>`)
    .join('');
  return `${open}${lines}${GRAIN}</svg>`;
}

const cache = new Map<string, string>();

/** A CSS `url("data:...")` for the texture. Cached per look, size, seed and colours. */
export function textureUrl(look: TextureLook, w: number, h: number, seed: number, c: TextureColours): string {
  const key = `${look}|${w}|${h}|${seed}|${c.shade}|${c.light}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const url = `url("data:image/svg+xml,${encodeURIComponent(textureSvg(look, w, h, seed, c))}")`;
  cache.set(key, url);
  return url;
}

/**
 * The texture for any theme. Lime plaster and Basalt are built here at once; the other six load
 * textures-more.ts first (a chunk of its own). Null where a theme has no texture of its own.
 */
export async function textureUrlFor(
  look: string,
  w: number,
  h: number,
  seed: number,
  c: TextureColours,
): Promise<string | null> {
  if (look === 'lime' || look === 'basalt') return textureUrl(look, w, h, seed, c);
  const key = `${look}|${w}|${h}|${seed}|${c.shade}|${c.light}|${c.glow1 ?? ''}|${c.glow2 ?? ''}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const { moreTextureSvg } = await import('./textures-more');
  const svg = moreTextureSvg(look, w, h, seed, c);
  if (!svg) return null;
  const url = `url("data:image/svg+xml,${encodeURIComponent(svg)}")`;
  cache.set(key, url);
  return url;
}

/** For tests: how many textures are held. */
export function textureCacheSize(): number {
  return cache.size;
}
