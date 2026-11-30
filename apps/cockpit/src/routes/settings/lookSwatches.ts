/**
 * ------------------------------------------------------------------
 *  Title    |  Theme swatches
 *  Ref      |  TT1 (spec TT1 §B, Settings › Look)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Four colours per theme (ground, surface, ink and the
 *           |  light it is lit by) so Settings › Look can draw all
 *           |  eight themes, including the six that are not loaded.
 *  How      |  A plain table, read only by WorldControls, so it ships
 *           |  with the Settings chunk and the entry does not carry
 *           |  it. test/tokens.contract.test.ts holds each colour to
 *           |  the theme's token file: a swatch cannot drift from its
 *           |  theme.
 * ------------------------------------------------------------------
 */

/** Ground, surface, ink and light, as hex colours. */
export type Swatch = readonly [string, string, string, string];

export const LOOK_SWATCHES: Readonly<Record<string, Swatch>> = {
  lime: ['#efece6', '#f3f0ea', '#1b1a1f', '#fff4dc'],
  'ivory-silk': ['#f2ebdd', '#f6efe1', '#221d19', '#fff0d6'],
  sandstone: ['#e6d8c2', '#efe4d2', '#2a2119', '#ffe2ba'],
  'chalk-paper': ['#eceff0', '#f3f5f6', '#16181b', '#eef6ff'],
  basalt: ['#08090c', '#101318', '#eef0f2', '#9d86ff'],
  obsidian: ['#030304', '#08080a', '#f2f2f4', '#ced6ff'],
  ember: ['#0b0807', '#110d0c', '#f3ede8', '#ff7a3a'],
  'maroon-silk': ['#12070a', '#170a0e', '#f6ece8', '#f2a050'],
};
