/**
 * ------------------------------------------------------------------
 *  Title    |  The tokens the light cycle moves
 *  Ref      |  ST1 §13 (ST1e) · packages/aperture/src/tokens
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  The names the light cycle uses for a theme's colours,
 *           |  and the CSS properties each one is written to. A theme
 *           |  is a complete set of these; the handover moves the
 *           |  whole set from the Day theme's values to the Night
 *           |  theme's, so it works for any pair.
 *  How      |  TOKEN_VARS maps a name to the property it is read from
 *           |  and, where one exists, its "r g b" twin. tokensFrom()
 *           |  turns a reader of properties into the colours; css()
 *           |  turns colours back into the values to write.
 *  Note     |  Pure: no DOM here. probe.ts reads a theme off the page.
 * ------------------------------------------------------------------
 */

import { cssColour, type Tok, tokOf, triple } from './colour';

export interface VarSpec {
  /** The property the colour is read from and written to. */
  main: string;
  /** The "r g b" twin, written beside it (washes of this colour use it). */
  rgb?: string;
  /** The property is itself an "r g b" triple (the light, the shade, the glows). */
  isTriple?: boolean;
}

export const TOKEN_VARS = {
  ground: { main: '--ground', rgb: '--ground-rgb' },
  gA: { main: '--ground-a' },
  gB: { main: '--ground-b' },
  surfA: { main: '--surface-a' },
  surfB: { main: '--surface' },
  surf2: { main: '--surface-2' },
  raise: { main: '--raise' },
  well: { main: '--well' },
  code: { main: '--code-ground' },
  side: { main: '--side' },
  ink: { main: '--ink', rgb: '--ink-rgb' },
  ink2: { main: '--ink-2' },
  ink3: { main: '--ink-3' },
  hair: { main: '--hair' },
  hair2: { main: '--hair-2' },
  shade: { main: '--shade-rgb', isTriple: true },
  light: { main: '--light-rgb', isTriple: true },
  glow1: { main: '--glow-1-rgb', isTriple: true },
  glow2: { main: '--glow-2-rgb', isTriple: true },
  sig: { main: '--signal', rgb: '--signal-rgb' },
  sigfill: { main: '--signal-fill' },
  gold: { main: '--gold', rgb: '--gold-rgb' },
  gilt: { main: '--gilt', rgb: '--gilt-rgb' },
  glint: { main: '--glint' },
  saffron: { main: '--saffron' },
  amber: { main: '--warn', rgb: '--warn-rgb' },
  fail: { main: '--fail', rgb: '--fail-rgb' },
  ok: { main: '--ok', rgb: '--ok-rgb' },
  info: { main: '--info', rgb: '--info-rgb' },
  dot: { main: '--dot' },
} as const satisfies Record<string, VarSpec>;

export type TokenName = keyof typeof TOKEN_VARS;
export const TOKEN_NAMES = Object.keys(TOKEN_VARS) as TokenName[];
export type Tokens = Record<TokenName, Tok>;

/** Every property the light cycle may write to <html>, for taking them all away again. */
export const ALL_VARS: readonly string[] = TOKEN_NAMES.flatMap((n) => {
  const v: VarSpec = TOKEN_VARS[n];
  return v.rgb ? [v.main, v.rgb] : [v.main];
});

/** A theme's colours, read through `get` (a property name to its value, or undefined). */
export function tokensFrom(get: (prop: string) => string | undefined): Tokens {
  const out = {} as Tokens;
  for (const name of TOKEN_NAMES) {
    const v: VarSpec = TOKEN_VARS[name];
    out[name] = tokOf(get(v.main) ?? '#808080');
  }
  return out;
}

/** The properties and values that put one colour on the page. */
export function declarations(name: TokenName, t: Tok, twin?: Tok): [string, string][] {
  const v: VarSpec = TOKEN_VARS[name];
  if (v.isTriple) return [[v.main, triple(t.lch)]];
  const out: [string, string][] = [[v.main, cssColour(t)]];
  if (v.rgb) out.push([v.rgb, triple((twin ?? t).lch)]);
  return out;
}

/** Two tokens are the same colour once written: the same bytes and the same alpha to a thousandth. */
export const sameColour = (a: Tok, b: Tok): boolean =>
  cssColour(a) === cssColour(b) && triple(a.lch) === triple(b.lch);
