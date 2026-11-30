/**
 * Pro's gilt (PR2, PR4, SE3) holds its contrast in every theme.
 *
 * Every gilt hairline, ring, mark and progress line keeps 3:1 (WCAG 1.4.11, non-text) against every surface it
 * can sit on, and the dark ink on a gold-filled section button keeps 4.5:1 (1.4.3), in all eight themes at both
 * contrast dials. Read from the token CSS itself (tokenCss.ts), as contrast.test.ts does.
 *
 * MEASURED=1 prints the table the handoff quotes.
 */
import { describe, expect, it } from 'vitest';
import { contrast, type Look, over, parse, type RGBA, tokensFor } from './tokenCss';

const THEMES: { label: string; look: Look }[] = [
  { label: 'Lime plaster', look: { theme: 'light', look: 'lime' } },
  { label: 'Ivory silk', look: { theme: 'light', look: 'ivory-silk' } },
  { label: 'Sandstone', look: { theme: 'light', look: 'sandstone' } },
  { label: 'Chalk paper', look: { theme: 'light', look: 'chalk-paper' } },
  { label: 'Basalt', look: { theme: 'dark', look: 'basalt' } },
  { label: 'Obsidian', look: { theme: 'dark', look: 'obsidian' } },
  { label: 'Ember', look: { theme: 'dark', look: 'ember' } },
  { label: 'Maroon silk', look: { theme: 'dark', look: 'maroon-silk' } },
];
const DIALS = ['standard', 'high'] as const;

/** Every surface a gilt line can sit on: the grounds, the raised tiles, and glass over what it floats on. */
const GROUNDS = ['--void', '--chrome', '--lift', '--lift-2', '--lift-3', '--panel', '--surface', '--raise'];
function surfaces(t: Record<string, string>): [string, RGBA][] {
  const out: [string, RGBA][] = GROUNDS.filter((g) => t[g]).map((g) => [g, parse(t[g])]);
  for (const glass of ['--glass', '--glass-thick'])
    for (const behind of ['--void', '--lift'])
      if (t[glass] && t[behind])
        out.push([`${glass} over ${behind}`, over(parse(t[glass]), parse(t[behind]))]);
  return out;
}

const LINES = ['--pro-hair', '--pro-ring', '--pro-mark', '--pro-progress'] as const;

function measure() {
  const rows: { theme: string; dial: string; hair: number; ring: number; ink: number; worst: string }[] = [];
  const faults: string[] = [];
  for (const { label, look } of THEMES)
    for (const dial of DIALS) {
      const t = tokensFor({ ...look, contrast: dial });
      let hairMin = 99;
      let ringMin = 99;
      let worst = '';
      for (const [s, bg] of surfaces(t))
        for (const line of LINES) {
          const c = contrast(over(parse(t[line]), bg), bg);
          if (line === '--pro-hair' && c < hairMin) {
            hairMin = c;
            worst = s;
          }
          if (line === '--pro-ring') ringMin = Math.min(ringMin, c);
          if (c < 3) faults.push(`${label}/${dial}: ${line} on ${s} ${c.toFixed(2)}`);
        }
      // The fill is flat (no gradient, so Reduced transparency and glass draw the same gold).
      const stops = [t['--pro-fill-flat']];
      let inkMin = 99;
      for (const s of stops) {
        if (!s) continue;
        const c = contrast(parse(t['--on-pro-fill']), parse(s));
        inkMin = Math.min(inkMin, c);
        if (c < 4.5) faults.push(`${label}/${dial}: --on-pro-fill on ${s} ${c.toFixed(2)}`);
      }
      rows.push({ theme: label, dial, hair: hairMin, ring: ringMin, ink: inkMin, worst });
    }
  return { rows, faults };
}

describe('Pro gilt contrast, in all eight themes', () => {
  const { rows, faults } = measure();

  it('resolves the gilt tokens in every theme (else the checks below would pass on nothing)', () => {
    for (const { label, look } of THEMES) {
      const t = tokensFor(look);
      for (const k of [...LINES, '--pro-fill-flat', '--on-pro-fill'])
        expect(parse(t[k])[3], `${label} ${k} = ${t[k]}`).toBeGreaterThan(0);
    }
    expect(rows).toHaveLength(THEMES.length * DIALS.length);
  });

  it('every hairline, ring, mark and progress line keeps 3:1 on every surface, and ink on gold keeps 4.5:1', () => {
    if (process.env.MEASURED)
      console.table(
        rows.map((r) => ({
          theme: r.theme,
          dial: r.dial,
          'hairline (min)': r.hair.toFixed(2),
          'ring (min)': r.ring.toFixed(2),
          'ink on gold (min)': r.ink.toFixed(2),
          'hairline worst on': r.worst,
        })),
      );
    expect(faults).toEqual([]);
  });

  it('gold is never the focus colour: focus stays violet in every theme', () => {
    for (const { label, look } of THEMES) {
      const t = tokensFor(look);
      expect(t['--focus-color'], label).not.toBe(t['--gold']);
    }
  });
});
