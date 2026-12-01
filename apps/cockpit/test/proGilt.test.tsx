/**
 * Pro's gilt (PR2, PR4, SE3): where it is drawn, and where it is not.
 *
 * A Free build, a licence not yet read and "Pro styling: Off" give no gilt class to any surface; Subtle keeps
 * the marks only; a lapsed licence (or a seat-less member) gets the outline and the seal, never the gold fill.
 * The CSS answers forced colours for every class the Cockpit can draw.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { QueryClientProvider } from '@tanstack/react-query';
import { render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { queryClient } from '../src/lib/query';
import { type ProStyle, proGiltOf } from '../src/pro/gilt';
import { Fold } from '../src/routes/settings/GroupPage';

const view = (build: 'free' | 'pro', tier: 'free' | 'pro' | 'max_access') => ({ build, status: { tier } });

const classesIn = (root: HTMLElement): string[] =>
  [...root.querySelectorAll('*')].flatMap((e) => [...e.classList]).filter((c) => /gilt/.test(c));

function section(build: 'free' | 'pro', tier: 'free' | 'pro', style: ProStyle) {
  const pro = proGiltOf(view(build, tier), style);
  const { container } = render(
    <QueryClientProvider client={queryClient}>
      <Fold name="Models" summary="" open={false} onToggle={() => undefined} pro={pro}>
        {null}
      </Fold>
    </QueryClientProvider>,
  );
  return container;
}

afterEach(() => queryClient.clear());

describe('where the gilt is allowed', () => {
  it('a Free build, or a licence not read yet, allows none', () => {
    for (const style of ['on', 'subtle', 'off'] as const) {
      expect(proGiltOf(view('free', 'pro'), style)).toMatchObject({
        build: false,
        full: false,
        marks: false,
        teaser: false,
      });
      expect(proGiltOf(undefined, style)).toMatchObject({ full: false, marks: false, teaser: false });
    }
  });

  it('Pro on: On draws everything, Subtle only the marks, Off nothing', () => {
    expect(proGiltOf(view('pro', 'pro'), 'on')).toMatchObject({ full: true, marks: true, teaser: false });
    expect(proGiltOf(view('pro', 'max_access'), 'on')).toMatchObject({ full: true, marks: true });
    expect(proGiltOf(view('pro', 'pro'), 'subtle')).toMatchObject({ full: false, marks: true });
    expect(proGiltOf(view('pro', 'pro'), 'off')).toMatchObject({ full: false, marks: false, teaser: false });
  });

  it('a lapsed licence or a member without a seat gets the teaser, never the fill', () => {
    const lapsed = proGiltOf(view('pro', 'free'), 'on');
    expect(lapsed).toMatchObject({ active: false, full: false, marks: false, teaser: true });
    const noSeat = proGiltOf({ ...view('pro', 'pro'), seat: false }, 'on');
    expect(noSeat.full).toBe(false);
  });
});

describe('a Settings section that holds Pro options (SE3)', () => {
  it('Free build: the button is plain and carries no seal', () => {
    const c = section('free', 'free', 'on');
    expect(classesIn(c)).toEqual([]);
    expect(c.querySelector('svg[aria-label="Has Pro options"], [aria-label="Has Pro options"]')).toBeNull();
  });

  it('Pro on: the button fills gold and a seal sits beside it, named for screen readers', () => {
    const c = section('pro', 'pro', 'on');
    expect(c.querySelector('.st-fold.pro-gilt-fill')).not.toBeNull();
    expect(c.querySelector('[aria-label="Has Pro options"]')).not.toBeNull();
  });

  it('lapsed: a thin outline and the seal, not the fill', () => {
    const c = section('pro', 'free', 'on');
    expect(c.querySelector('.st-fold.pro-gilt-outline')).not.toBeNull();
    expect(c.querySelector('.pro-gilt-fill')).toBeNull();
    expect(c.querySelector('[aria-label="Has Pro options"]')).not.toBeNull();
  });

  it('Subtle keeps the seal only', () => {
    const c = section('pro', 'pro', 'subtle');
    expect(c.querySelector('[aria-label="Has Pro options"]')).not.toBeNull();
    expect(c.querySelector('.pro-gilt-fill, .pro-gilt-outline')).toBeNull();
  });

  it('Off removes every gilt class and the seal, Pro on or lapsed', () => {
    for (const tier of ['pro', 'free'] as const) {
      const c = section('pro', tier, 'off');
      expect(classesIn(c)).toEqual([]);
      expect(c.querySelector('[aria-label="Has Pro options"]')).toBeNull();
    }
  });
});

describe('the CSS', () => {
  const css = readFileSync(join(__dirname, '../../../packages/aperture/src/pro.css'), 'utf8');
  const forced = css.slice(css.indexOf('@media (forced-colors: active)'));
  const used = new Set<string>();
  for (const f of ['src/pro/gilt.ts', 'src/pro/edition.tsx', 'src/routes/settings/GroupPage.tsx'])
    for (const m of readFileSync(join(__dirname, '..', f), 'utf8').matchAll(/pro-gilt-[a-z]+/g))
      used.add(m[0]);
  for (const f of [
    'thread/Composer.tsx',
    'thread/WhoAnswers.tsx',
    'thread/LiveFooter.tsx',
    'routes/Notebook.tsx',
    'palette/Palette.tsx',
    'help/HelpCentre.tsx',
    'help/TourOverlay.tsx',
    'routes/settings/SettingRow.tsx',
  ])
    for (const m of readFileSync(join(__dirname, '../src', f), 'utf8').matchAll(/pro-gilt-[a-z]+/g))
      used.add(m[0]);

  it('defines every pro-gilt class the Cockpit uses', () => {
    expect(used.size).toBeGreaterThan(6);
    for (const c of used) expect(css, c).toContain(`.${c}`);
  });

  it('answers forced colours for every one of them, with system colours', () => {
    expect(forced.length).toBeGreaterThan(100);
    for (const c of used) expect(forced, c).toContain(`.${c}`);
    expect(forced).not.toMatch(/#[0-9a-f]{3,8}\b|rgb\(/i);
  });

  it('keeps the gold fill on a folding Section header, which clears its own background at the same weight', () => {
    // The header (section.css) is `background: none` with a tint on hover; the fill lost to it, and the dark ink of
    // --on-pro-fill then sat on the dark ground (1.05:1 by Night, the axe failure on the Pro settings pages).
    const section = readFileSync(join(__dirname, '../../../packages/aperture/src/section.css'), 'utf8');
    expect(section).toMatch(/\.ap-section__toggle\s*\{[^}]*background:\s*none/);
    expect(css).toMatch(/\.ap-section__toggle\.pro-gilt-fill\s*\{[^}]*background:\s*var\(--pro-fill-flat\)/);
    expect(css).toMatch(/\.ap-section__toggle\.pro-gilt-fill:hover\s*\{[^}]*background:/);
  });

  it('never uses gold as the focus colour', () => {
    const focus = css.match(/\.pro-gilt-send:focus-visible\s*\{[^}]*\}/)?.[0] ?? '';
    expect(focus).toContain('--focus-color');
    expect(focus).not.toContain('gold');
  });
});
