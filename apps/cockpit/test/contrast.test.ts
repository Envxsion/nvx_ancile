/**
 * Every text token holds 4.5:1 (WCAG 2.2 AA, 1.4.3) on every surface it is
 * set on, in every look that changes text or grounds: dark and light, each
 * dark ground tint, each accent, standard and high contrast, each gilt mode,
 * and the free and Pro editions.
 *
 * Nothing is copied here: the test reads the token CSS itself (tokens.css,
 * ancile.css, prefs.css, pro.css), works out the custom properties the
 * browser would give <html> for each combination of data-* attributes (the
 * cascade by specificity, then order), resolves var() and measures.
 *
 * Surfaces: the seven grounds (--void, --void-deep, --chrome, --lift,
 * --lift-2, --lift-3, --panel); the two glass materials over the grounds
 * they float on; and the chips text sits on: a state, accent or gilt ink on
 * a wash of its own colour (12%, the strongest wash the app puts under its
 * own ink; gilt uses --gilt-wash for its mode).
 */
import { readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  contrast,
  type Look,
  mixOklab,
  over,
  parse,
  type RGBA,
  read,
  STYLES,
  stripComments,
  tokensFor,
} from './tokenCss';

// ---- The looks -------------------------------------------------------------

const ACCENTS = ['ultraviolet', 'iris', 'orchid', 'rose', 'ember', 'jade', 'graphite'];
const LOOKS: Look[] = [];
for (const theme of ['dark', 'light'] as const)
  for (const tint of theme === 'dark' ? ['graphite', 'ink', 'obsidian'] : ['graphite'])
    for (const accent of ACCENTS)
      for (const contrastPref of ['standard', 'high'])
        for (const gilt of ['on', 'subtle', 'off'])
          for (const edition of [undefined, 'pro'])
            LOOKS.push({ theme, tint, accent, contrast: contrastPref, gilt, edition });
// The six themes that load on demand (TT1) at every dial a person has: ground tint, accent, contrast, gilt.
// The edition changes no token (asserted below), so it is not repeated for them.
for (const [theme, ids] of [
  ['light', ['ivory-silk', 'sandstone', 'chalk-paper']],
  ['dark', ['obsidian', 'ember', 'maroon-silk']],
] as const)
  for (const look of ids)
    for (const tint of theme === 'dark' ? ['graphite', 'ink', 'obsidian'] : ['graphite'])
      for (const accent of ACCENTS)
        for (const contrastPref of ['standard', 'high'])
          for (const gilt of ['on', 'subtle', 'off'])
            LOOKS.push({ theme, look, tint, accent, contrast: contrastPref, gilt });

// Colour vision (AC1): each choice, in every theme and ground tint, at both contrasts.
const VISION_LOOKS: Look[] = [];
for (const vision of ['red-green', 'blue-yellow'])
  for (const [theme, looks] of [
    ['light', [undefined, 'ivory-silk', 'sandstone', 'chalk-paper']],
    ['dark', [undefined, 'obsidian', 'ember', 'maroon-silk']],
  ] as const)
    for (const look of looks)
      for (const tint of theme === 'dark' ? ['graphite', 'ink', 'obsidian'] : ['graphite'])
        for (const contrastPref of ['standard', 'high'])
          VISION_LOOKS.push({
            theme,
            look,
            tint,
            accent: 'ultraviolet',
            contrast: contrastPref,
            gilt: 'on',
            vision,
          });
LOOKS.push(...VISION_LOOKS);

const name = (l: Look) =>
  `${l.theme}/${l.look ?? 'default'}/${l.tint}/${l.accent}/${l.contrast}/gilt-${l.gilt}/${l.edition ?? 'free'}${l.vision ? `/${l.vision}` : ''}`;
const RESOLVED = LOOKS.map((look) => ({ look, t: tokensFor(look) }));

const GROUNDS = [
  '--void',
  '--void-deep',
  '--chrome',
  '--lift',
  '--lift-2',
  '--lift-3',
  '--panel',
  // The new names no legacy alias reaches: the lit corner of the ground, the lit
  // stop of a tile's face, and the inset well.
  '--ground-a',
  '--surface-a',
  '--well',
];
const TEXT = ['--fg', '--fg-2', '--fg-3', '--mute', '--mute-2', '--placeholder'];
const INKS = ['--signal-ink', '--ok', '--warn', '--fail', '--gilt'];
/** The strongest wash the app lays under its own ink (a status or accent chip). */
const CHIP = 0.12;
const AA = 4.5;

/** Every surface text sits on in this look, by name. */
function surfaces(t: Record<string, string>): [string, RGBA][] {
  const out: [string, RGBA][] = GROUNDS.map((g) => [g, parse(t[g])]);
  // Glass floats over the void and over content; blur averages what is behind.
  for (const glass of ['--glass', '--glass-thick'])
    for (const behind of ['--void', '--lift'])
      out.push([`${glass} over ${behind}`, over(parse(t[glass]), parse(t[behind]))]);
  return out;
}

function failures(check: (t: Record<string, string>) => [string, number][]): string[] {
  const out = new Set<string>();
  for (const { look, t } of RESOLVED)
    for (const [what, ratio] of check(t))
      if (ratio < AA) out.add(`${name(look)}: ${what} ${ratio.toFixed(2)}`);
  return [...out];
}

describe('the resolver reads the token CSS as the browser would', () => {
  it('finds the variant blocks (else every other check here would pass on the defaults)', () => {
    const t = (l: Look) => tokensFor(l);
    expect(t({ theme: 'dark' })['--fg']).toBe('#eef0f2');
    expect(t({ theme: 'dark', look: 'basalt' })['--ground']).toBe('#08090c');
    expect(t({ theme: 'light', look: 'lime' })['--ground']).toBe('#efece6');
    expect(t({ theme: 'light' })['--fg']).toBe('#1b1a1f');
    expect(t({ theme: 'dark', tint: 'obsidian' })['--void']).toBe('#050505');
    expect(t({ theme: 'light', tint: 'obsidian' })['--void']).toBe('#efece6'); // tints are dark-only
    expect(t({ theme: 'light', accent: 'ember' })['--signal-ink']).toBe('#a33408');
    expect(t({ theme: 'dark', contrast: 'high' })['--mute']).toBe('#c3c7cd');
    // Pro is never the base colour (DX3): the edition changes no token, so it reads as Free does.
    for (const theme of ['dark', 'light'] as const) {
      expect(t({ theme, edition: 'pro' }), theme).toEqual(t({ theme }));
      expect(t({ theme, edition: 'pro', accent: 'jade' }), theme).toEqual(t({ theme, accent: 'jade' }));
      expect(t({ theme, edition: 'pro', contrast: 'high' }), theme).toEqual(t({ theme, contrast: 'high' }));
    }
    expect(t({ theme: 'light', gilt: 'subtle' })['--gilt']).toBe('#735e3a');
    // Off draws gilt in plain ink: the tertiary step, which is drawn from the secondary and the quiet ink.
    expect(t({ theme: 'dark', gilt: 'off' })['--gilt']).toBe(t({ theme: 'dark' })['--fg-3']);
    expect(t({ theme: 'dark', gilt: 'subtle' })['--gilt-wash']).toBe('rgb(179 160 124 / 0.06)');
    expect(t({ theme: 'dark', edition: 'pro' })['--gilt-wash']).toBe('rgb(217 184 113 / 0.12)');
  });

  it('measures as WCAG does', () => {
    expect(contrast(parse('#000000'), parse('#ffffff'))).toBeCloseTo(21, 5);
    expect(contrast(parse('#777777'), parse('#ffffff'))).toBeCloseTo(4.48, 2);
    expect(contrast(over(parse('rgb(255 255 255 / 0.5)'), parse('#000')), parse('#000'))).toBeGreaterThan(5);
  });
});

describe('text tokens hold 4.5:1', () => {
  it('text and quiet text, placeholders too, on every ground and on glass', () => {
    expect(
      failures((t) =>
        surfaces(t).flatMap(([s, bg]) =>
          TEXT.map((x): [string, number] => [`${x} on ${s}`, contrast(over(parse(t[x]), bg), bg)]),
        ),
      ),
    ).toEqual([]);
  });

  it('accent, state and gilt inks on every ground and on glass', () => {
    expect(
      failures((t) =>
        surfaces(t).flatMap(([s, bg]) =>
          INKS.map((x): [string, number] => [`${x} on ${s}`, contrast(parse(t[x]), bg)]),
        ),
      ),
    ).toEqual([]);
  });

  it('each ink on a chip of its own colour', () => {
    const wash: Record<string, (t: Record<string, string>) => RGBA> = {
      '--signal-ink': (t) => parse(`rgb(${t['--signal-rgb']} / ${CHIP})`),
      '--ok': (t) => parse(`rgb(${t['--ok-rgb']} / ${CHIP})`),
      '--warn': (t) => parse(`rgb(${t['--warn-rgb']} / ${CHIP})`),
      '--fail': (t) => parse(`rgb(${t['--fail-rgb']} / ${CHIP})`),
      '--gilt': (t) => parse(t['--gilt-wash']),
    };
    expect(
      failures((t) =>
        GROUNDS.flatMap((g) =>
          INKS.map((x): [string, number] => {
            const bg = over(wash[x]?.(t) ?? [0, 0, 0, 0], parse(t[g]));
            return [`${x} chip on ${g}`, contrast(parse(t[x]), bg)];
          }),
        ),
      ),
    ).toEqual([]);
  });

  it('text on the fills: the primary button and the gilt pill', () => {
    expect(
      failures((t) => {
        const on = parse(t['--on-signal']);
        const out: [string, number][] = [
          ['--on-signal on --signal', contrast(on, parse(t['--signal']))],
          ['--on-signal on --signal-mid (pressed)', contrast(on, parse(t['--signal-mid']))],
          // The primary button is lit from above (base.css): white from 18% at
          // the top edge to none at 55%, so about 8% where the capitals start.
          [
            '--on-signal on the lit top of --signal',
            contrast(on, over(parse('rgb(255 255 255 / 0.08)'), parse(t['--signal']))),
          ],
        ];
        const stops = (t['--gilt-fill'] ?? '').match(/#[0-9a-f]{6}/gi) ?? [];
        for (const stop of stops)
          out.push([`--on-gilt on gilt fill ${stop}`, contrast(parse(t['--on-gilt']), parse(stop))]);
        return out;
      }),
    ).toEqual([]);
  });

  it('the identity ramp, where it is text, at --ramp-ink', () => {
    const RAMP = ['coral', 'amber', 'jade', 'cyan', 'azure', 'violet', 'magenta', 'chalk'].map(
      (h) => `--s-${h}`,
    );
    expect(
      failures((t) => {
        const p = Number.parseFloat(t['--ramp-ink'] ?? '100') / 100;
        return GROUNDS.flatMap((g) =>
          RAMP.map((h): [string, number] => [
            `${h} as text on ${g}`,
            contrast(mixOklab(parse(t[h]), parse(t['--fg']), p), parse(t[g])),
          ]),
        );
      }),
    ).toEqual([]);
  });
});

describe('the ink ladder reads as four steps', () => {
  // --fg-2 and --fg-3 were once one colour, and by Day everything under a title sat in one band (look and feel
  // review, 30 Nov). Each step must now be seen: a step down is at least 1.5 to 1 less contrast on the tile.
  const standard = RESOLVED.filter(
    (r) =>
      r.look.contrast === 'standard' &&
      !r.look.vision &&
      r.look.tint === 'graphite' &&
      r.look.accent === 'ultraviolet',
  );
  const STEPS = ['--fg', '--fg-2', '--fg-3', '--mute'];
  const on = (t: Record<string, string>, x: string) => contrast(parse(t[x]), parse(t['--lift']));

  it('covers every world and look', () => {
    // Night and Day as they come, and the six themes that load on demand.
    expect(new Set(standard.map((r) => `${r.look.theme}/${r.look.look ?? 'default'}`)).size).toBe(8);
  });

  it('falls at least 1.5:1 from each step to the next, in every look', () => {
    const bad = new Set<string>();
    for (const { look, t } of standard)
      for (let i = 1; i < STEPS.length; i++) {
        const [a, b] = [on(t, STEPS[i - 1] as string), on(t, STEPS[i] as string)];
        if (a - b < 1.5)
          bad.add(`${name(look)}: ${STEPS[i - 1]} ${a.toFixed(2)} to ${STEPS[i]} ${b.toFixed(2)}`);
      }
    expect([...bad]).toEqual([]);
  });

  it('by Day the secondary ink holds 9:1 and the tertiary 6.5:1 on the tile (it was 8:1 for both)', () => {
    const bad = new Set<string>();
    for (const { look, t } of standard) {
      if (look.theme !== 'light') continue;
      if (on(t, '--fg-2') < 9) bad.add(`${name(look)}: --fg-2 ${on(t, '--fg-2').toFixed(2)}`);
      if (on(t, '--fg-3') < 6.5) bad.add(`${name(look)}: --fg-3 ${on(t, '--fg-3').toFixed(2)}`);
    }
    expect([...bad]).toEqual([]);
  });

  it('High contrast lifts the tertiary and the quiet ink to the secondary (the steps close up)', () => {
    for (const theme of ['dark', 'light'] as const) {
      const t = tokensFor({ theme, contrast: 'high' });
      expect(contrast(parse(t['--fg-3']), parse(t['--lift']))).toBeCloseTo(
        contrast(parse(t['--fg-2']), parse(t['--lift'])),
        2,
      );
      expect(t['--mute']).toBe(t['--fg-2']);
    }
  });
});

describe('colour vision (AC1)', () => {
  const vision = RESOLVED.filter((r) => r.look.vision);
  const SERIES = ['--series-1', '--series-2', '--series-3', '--series-4'];
  // Same chip wash as above, for the one state ink the main check does not cover.
  const ground = (t: Record<string, string>) =>
    [...GROUNDS, '--code-ground'].map((g) => [g, parse(t[g])] as const);

  it('is found by the resolver (else these checks would pass on the defaults)', () => {
    const t = (v: string | undefined, theme: 'dark' | 'light') => tokensFor({ theme, vision: v });
    expect(t('red-green', 'dark')['--ok']).toBe('#5fb4ff');
    expect(t('blue-yellow', 'light')['--fail']).toBe('#961919');
    expect(t('red-green', 'light')['--series-2']).toBe('#8a4a00');
    expect(t(undefined, 'dark')['--ok']).toBe('#4fd1a0');
    // It beats a theme's own status colours.
    expect(tokensFor({ theme: 'dark', look: 'ember', vision: 'red-green' })['--ok']).toBe('#5fb4ff');
    expect(vision.length).toBeGreaterThan(50);
  });

  it('keeps the four state inks at 4.5:1 on every ground, on glass, and on their own chip', () => {
    const bad = new Set<string>();
    for (const { look, t } of vision)
      for (const x of ['--ok', '--warn', '--fail', '--info']) {
        for (const [s, bg] of surfaces(t)) {
          const r = contrast(parse(t[x]), bg);
          if (r < AA) bad.add(`${name(look)}: ${x} on ${s} ${r.toFixed(2)}`);
        }
        for (const g of GROUNDS) {
          const bg = over(parse(`rgb(${t[`${x}-rgb`]} / ${CHIP})`), parse(t[g]));
          const r = contrast(parse(t[x]), bg);
          if (r < AA) bad.add(`${name(look)}: ${x} chip on ${g} ${r.toFixed(2)}`);
        }
      }
    expect([...bad]).toEqual([]);
  });

  it('keeps the chart series at 4.5:1 (they colour code too) on every ground and the code ground', () => {
    const bad = new Set<string>();
    for (const { look, t } of vision)
      for (const x of SERIES)
        for (const [g, bg] of ground(t)) {
          const r = contrast(parse(t[x]), bg);
          if (r < AA) bad.add(`${name(look)}: ${x} on ${g} ${r.toFixed(2)}`);
        }
    expect([...bad]).toEqual([]);
  });

  it('keeps the four series, and ok against fail, apart in lightness or hue (not the same colour)', () => {
    for (const { look, t } of vision) {
      const hexes = SERIES.map((x) => t[x]);
      expect(new Set(hexes).size, name(look)).toBe(4);
      expect(t['--ok'], name(look)).not.toBe(t['--fail']);
      // Red and green are what a deutan cannot tell apart: neither status is either.
      if (look.vision === 'red-green') {
        const [r, g] = [parse(t['--fail']), parse(t['--ok'])];
        expect(g[2], name(look)).toBeGreaterThan(g[0]);
        expect(r[0], name(look)).toBeGreaterThan(r[2]);
      }
    }
  });
});

describe('model marks (MI1)', () => {
  const RAMP = ['coral', 'amber', 'jade', 'cyan', 'azure', 'violet', 'magenta', 'chalk'].map(
    (h) => `--s-${h}`,
  );
  // identity.css: the initials sit on a 14% wash of the family colour and the outline is the colour itself.
  const WASH = 0.14;
  // ...and are mostly the text colour with a trace of the family's (identity.css), so they stay legible in every world.
  const INK = 0.3;

  it('the initials hold 4.5:1 on their own wash, on every ground', () => {
    expect(
      failures((t) => {
        return GROUNDS.flatMap((g) =>
          RAMP.map((h): [string, number] => {
            const hue = parse(t[h]);
            const bg = over([hue[0], hue[1], hue[2], WASH], parse(t[g]));
            return [`${h} initials on ${g}`, contrast(mixOklab(hue, parse(t['--fg']), INK), bg)];
          }),
        );
      }),
    ).toEqual([]);
  });

  it('the outline holds 3:1 against the ground (1.4.11), so the shape reads in both worlds', () => {
    const bad: string[] = [];
    for (const { look, t } of RESOLVED)
      for (const g of ['--lift', '--void'])
        for (const h of RAMP) {
          const r = contrast(parse(t[h]), parse(t[g]));
          if (r < 3) bad.push(`${name(look)}: ${h} on ${g} ${r.toFixed(2)}`);
        }
    expect([...new Set(bad)]).toEqual([]);
  });
});

describe('quiet tokens that are not for text stay off text', () => {
  // tools.css belongs to another change in flight; its two line-number rules
  // move to --mute-2 with it.
  const PENDING = new Set<string>();
  const sheets = readdirSync(fileURLToPath(new URL(STYLES, import.meta.url))).filter(
    (f) => f.endsWith('.css') && !PENDING.has(f),
  );

  it('--mute-3 (rules, dots, gutters: under 3.5:1) is never a text colour', () => {
    const uses = sheets.flatMap((f) =>
      stripComments(read(STYLES + f))
        .split('\n')
        .map((line, i) => [line, i] as const)
        .filter(([line]) => /(^|[\s;{])color:\s*var\(--mute-3\)/.test(line))
        .map(([, i]) => `${f}:${i + 1}`),
    );
    expect(uses).toEqual([]);
  });

  it('the light fill --signal is never a text colour (text takes --signal-ink)', () => {
    const uses = sheets.flatMap((f) =>
      stripComments(read(STYLES + f))
        .split('\n')
        .map((line, i) => [line, i] as const)
        .filter(([line]) => /(^|[\s;{])color:\s*var\(--signal\)/.test(line))
        .map(([, i]) => `${f}:${i + 1}`),
    );
    expect(uses).toEqual([]);
  });
});
