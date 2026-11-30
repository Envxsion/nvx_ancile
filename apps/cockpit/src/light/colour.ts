/**
 * ------------------------------------------------------------------
 *  Title    |  Colour for the light cycle
 *  Ref      |  ST1 §13 (ST1e)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  sRGB, OKLab and OKLCH, with a gamut map that gives up
 *           |  chroma before lightness, and the contrast arithmetic
 *           |  WCAG uses. The light cycle mixes every colour in OKLCH
 *           |  so a step between two themes passes through colours
 *           |  that were chosen, not through grey.
 *  How      |  Pure functions over numbers, no DOM. A token is its
 *           |  colour as [L, C, h] and its alpha. Everything the light
 *           |  cycle writes is built here from a theme's own tokens.
 *  Note     |  Ported from the approved light prototype, with its
 *           |  numbers unchanged.
 * ------------------------------------------------------------------
 */

export type Rgb = readonly [number, number, number];
/** OKLCH: lightness 0 to 1, chroma, hue in radians. */
export type Lch = readonly [number, number, number];
/** A colour as the light cycle holds it: OKLCH and alpha. */
export interface Tok {
  lch: Lch;
  a: number;
}

export const clamp = (v: number, lo = 0, hi = 1): number => (v < lo ? lo : v > hi ? hi : v);

const toLinear = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const toGamma = (c: number) => (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055);

/** sRGB (0 to 1 each) to OKLab. */
export function toLab([r, g, b]: Rgb): [number, number, number] {
  const R = toLinear(r);
  const G = toLinear(g);
  const B = toLinear(b);
  const l = Math.cbrt(0.4122214708 * R + 0.5363325363 * G + 0.0514459929 * B);
  const m = Math.cbrt(0.2119034982 * R + 0.6806995451 * G + 0.1073969566 * B);
  const s = Math.cbrt(0.0883024619 * R + 0.2817188376 * G + 0.6299787005 * B);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}

function labToLinear(L: number, a: number, b: number): [number, number, number] {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ];
}

export function toLch(rgb: Rgb): Lch {
  const [L, a, b] = toLab(rgb);
  return [L, Math.hypot(a, b), Math.atan2(b, a)];
}

/** OKLCH to sRGB. A colour outside the gamut loses chroma, never lightness. */
export function fromLch([L0, C0, h]: Lch): [number, number, number] {
  const L = clamp(L0);
  let C = C0;
  const fits = (c: number) =>
    labToLinear(L, c * Math.cos(h), c * Math.sin(h)).every((v) => v >= -0.0005 && v <= 1.0005);
  if (!fits(C)) {
    let lo = 0;
    let hi = C;
    for (let i = 0; i < 9; i++) {
      const mid = (lo + hi) / 2;
      if (fits(mid)) lo = mid;
      else hi = mid;
    }
    C = lo;
  }
  const lin = labToLinear(L, C * Math.cos(h), C * Math.sin(h));
  return lin.map((v) => clamp(toGamma(clamp(v)))) as [number, number, number];
}

const TAU = 2 * Math.PI;
/** The signed distance between two hues the short way round, in radians. */
export const hueDelta = (to: number, from: number): number =>
  ((((to - from + Math.PI) % TAU) + TAU) % TAU) - Math.PI;
export const wrapHue = (h: number): number => ((h % TAU) + TAU) % TAU;

/** A mix in OKLCH along the short hue path. A colour with no chroma takes the other's hue. */
export function mixLch(A: Lch, B: Lch, u: number): Lch {
  let h1 = A[2];
  let h2 = B[2];
  if (A[1] < 0.002) h1 = h2;
  if (B[1] < 0.002) h2 = h1;
  return [A[0] + (B[0] - A[0]) * u, A[1] + (B[1] - A[1]) * u, h1 + hueDelta(h2, h1) * u];
}

/** WCAG relative luminance of an sRGB colour. */
export function luminance(rgb: Rgb): number {
  const [r, g, b] = rgb.map(toLinear) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
export const luminanceOf = (lch: Lch): number => luminance(fromLch(lch));

/** The WCAG contrast ratio of two luminances. */
export const contrastY = (y1: number, y2: number): number =>
  (Math.max(y1, y2) + 0.05) / (Math.min(y1, y2) + 0.05);

/** An OKLCH colour as the "r g b" triple a --*-rgb property holds. */
export const triple = (lch: Lch): string =>
  fromLch(lch)
    .map((v) => Math.round(v * 255))
    .join(' ');

/** A colour as the CSS a property holds: `rgb(r g b)`, or with alpha `rgb(r g b / a)`. */
export function cssColour(t: Tok): string {
  const [r, g, b] = fromLch(t.lch).map((v) => Math.round(v * 255));
  return t.a < 0.999 ? `rgb(${r} ${g} ${b} / ${t.a.toFixed(3)})` : `rgb(${r} ${g} ${b})`;
}

/** `rgb(r g b / a)` for a layer: OKLCH colour and an alpha. */
export const rgba = (lch: Lch, a: number): string => `rgb(${triple(lch)} / ${(+a).toFixed(3)})`;

/** What a custom property holds, as a colour: #hex, rgb(), or a bare "r g b" triple. */
export function parseColour(text: string): { rgb: [number, number, number]; a: number } {
  const str = String(text).trim();
  let m: RegExpExecArray | null = /^#([0-9a-f]{3,8})$/i.exec(str);
  if (m?.[1]) {
    let h = m[1];
    if (h.length === 3 || h.length === 4) h = [...h].map((x) => x + x).join('');
    const n = Number.parseInt(h.slice(0, 6), 16);
    return {
      rgb: [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => v / 255) as [number, number, number],
      a: h.length === 8 ? Number.parseInt(h.slice(6), 16) / 255 : 1,
    };
  }
  m = /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)\s*(?:[/,]\s*([\d.]+%?))?\s*\)$/.exec(str);
  if (m) {
    const alpha = m[4];
    return {
      rgb: [m[1], m[2], m[3]].map((v) => Number(v) / 255) as [number, number, number],
      a: alpha === undefined ? 1 : alpha.endsWith('%') ? Number.parseFloat(alpha) / 100 : Number(alpha),
    };
  }
  m = /^([\d.]+)\s+([\d.]+)\s+([\d.]+)$/.exec(str);
  if (m) return { rgb: [m[1], m[2], m[3]].map((v) => Number(v) / 255) as [number, number, number], a: 1 };
  return { rgb: [0.5, 0.5, 0.5], a: 1 };
}

export const tokOf = (text: string): Tok => {
  const p = parseColour(text);
  return { lch: toLch(p.rgb), a: p.a };
};

/** The lightness at which this chroma and hue has this relative luminance (bisection). */
export function lightnessFor(C: number, h: number, Y: number): number {
  let lo = 0;
  let hi = 1;
  for (let i = 0; i < 18; i++) {
    const mid = (lo + hi) / 2;
    if (luminanceOf([mid, C, h]) < Y) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
}

/** `s` blended `a` of the way toward `t`, in sRGB: what a wash of one colour over another comes to. */
export function over(base: Rgb, tint: Rgb, a: number): [number, number, number] {
  return base.map((v, i) => v * (1 - a) + (tint[i] ?? 0) * a) as [number, number, number];
}

export const smoothstep = (a: number, b: number, x: number): number => {
  const u = clamp((x - a) / (b - a));
  return u * u * (3 - 2 * u);
};

export const hueDeg = (deg: number): number => (deg * Math.PI) / 180;
