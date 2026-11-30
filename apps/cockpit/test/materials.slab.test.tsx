/**
 * ------------------------------------------------------------------
 *  Title    |  Slab and the material recipes
 *  Ref      |  DX3 (spec DX3 §3, §8)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Fail when the Slab loses a layer or an attribute the
 *           |  recipes key on, when a recipe stops being a top-level
 *           |  rule, or when the textures stop being deterministic.
 *  How      |  Renders <Slab>, reads the material sheets as text, and
 *           |  calls the texture builders.
 *  Note     |  The gallery story aperture.materials (every recipe in
 *           |  every state, both worlds, Performance, Beautiful and
 *           |  Reduced transparency) is the layer above this one.
 * ------------------------------------------------------------------
 */
import { Slab, textureSvg, textureUrl } from '@nvx/aperture';
import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { read, stripComments, topRules } from './tokenCss';

const A = '../../../packages/aperture/src/';
const colours = { shade: '58 44 30', light: '157 134 255' };

describe('<Slab>', () => {
  it('draws cast, contact, side, edge and face, with the content in the face', () => {
    const { container } = render(<Slab>hello</Slab>);
    const slab = container.querySelector('.slab');
    for (const part of ['cast', 'contact', 'side', 'edge', 'face', 'crown', 'rails'])
      expect(slab?.querySelector(`.slab__${part}`), part).not.toBeNull();
    expect(slab?.querySelector('.slab__face')?.textContent).toBe('hello');
  });

  it('defaults to a solid tile on layer 2 with the tile cut, and no edges', () => {
    const { container } = render(<Slab>x</Slab>);
    const slab = container.querySelector('.slab') as HTMLElement;
    expect(slab.dataset.depth).toBe('2');
    expect(slab.dataset.mat).toBe('solid');
    expect(slab.style.getPropertyValue('--cut')).toBe('var(--cut-m)');
    expect(slab.hasAttribute('data-live')).toBe(false);
    expect(slab.hasAttribute('data-edition')).toBe(false);
    expect(slab.hasAttribute('data-privacy')).toBe(false);
  });

  it('carries the props as attributes the recipes key on', () => {
    const { container } = render(
      <Slab cut="l" layer={4} material="air" live edition="pro" privacy="private" moving>
        x
      </Slab>,
    );
    const slab = container.querySelector('.slab') as HTMLElement;
    expect(slab.style.getPropertyValue('--cut')).toBe('var(--cut-l)');
    expect(slab.dataset.depth).toBe('4');
    expect(slab.dataset.mat).toBe('air');
    expect(slab.dataset.edition).toBe('pro');
    expect(slab.dataset.privacy).toBe('private');
    for (const a of ['data-live', 'data-moving']) expect(slab.hasAttribute(a), a).toBe(true);
  });

  it('hides its layers from assistive technology', () => {
    const { container } = render(<Slab>x</Slab>);
    for (const el of container.querySelectorAll('.slab > i'))
      expect(el.getAttribute('aria-hidden')).toBe('true');
  });
});

describe('the material sheets', () => {
  const sheets = ['materials.css', 'fidelity.css', 'access.css'].map(
    (f) => [f, stripComments(read(A + f))] as const,
  );

  it.each(sheets)('%s has top-level rules only: no @layer, no nesting', (_f, css) => {
    expect(css).not.toMatch(/@layer\b/);
    // A top-level rule body never holds a rule of its own; at-rules (@media, @keyframes) may.
    for (const r of topRules(css)) expect(r.body, r.prelude).not.toMatch(/[^-\w]\.[\w-]+[^{}]*\{/);
  });

  it('a focus ring sits inside the clip: an outline with a negative offset, which no clip-path cuts', () => {
    // The slab here; the controls are the button family's (UO1a, button.css).
    for (const [sheet, sel] of [
      ['materials.css', '.slab__face:focus-visible'],
      ['button.css', '.ap-btn:focus-visible'],
    ] as const) {
      const css = stripComments(read(`${A}${sheet}`));
      const rule = topRules(css).find((r) => r.prelude.includes(sel));
      expect(rule?.body, sel).toMatch(/outline:\s*var\(--focus-w\) solid/);
      expect(rule?.body, sel).toMatch(/outline-offset:\s*calc\(var\(--focus-w\) \* -1\)/);
    }
  });

  it('marks its depth as data-depth, because data-layer is the gallery mark for a floating layer', () => {
    const { container } = render(<Slab layer={3}>x</Slab>);
    const slab = container.querySelector('.slab') as HTMLElement;
    expect(slab.hasAttribute('data-layer')).toBe(false);
    expect(slab.dataset.depth).toBe('3');
  });

  it('Performance has no cast, no blur and no texture; Reduced transparency turns air solid', () => {
    const fid = stripComments(read(`${A}fidelity.css`));
    const perf = topRules(fid).filter((r) => r.prelude.includes("[data-fid='performance']"));
    expect(perf.some((r) => r.prelude.includes('.slab__cast') && /display:\s*none/.test(r.body))).toBe(true);
    expect(perf.some((r) => /backdrop-filter:\s*none/.test(r.body))).toBe(true);
    expect(perf.some((r) => r.prelude.includes('.tex') && /display:\s*none/.test(r.body))).toBe(true);
    const access = stripComments(read(`${A}access.css`));
    expect(access).toMatch(/\[data-material='solid'\]\s+\.slab\[data-mat='air'\]/);
    expect(access).toMatch(/@media \(forced-colors: active\)/);
  });

  it('no filter is ever animated: drift and breathing move transform or opacity only', () => {
    const fid = stripComments(read(`${A}fidelity.css`));
    for (const name of ['slab-drift', 'slab-breathe']) {
      const at = fid.indexOf(`@keyframes ${name}`);
      expect(at, name).toBeGreaterThan(-1);
      const block = fid.slice(at, fid.indexOf('}\n}', at));
      expect(block).not.toMatch(/\bfilter\b|backdrop-filter|blur\(/);
    }
  });
});

describe('textures', () => {
  it('are deterministic: the same seed gives the same svg', () => {
    expect(textureSvg('lime', 600, 400, 7, colours)).toBe(textureSvg('lime', 600, 400, 7, colours));
    expect(textureSvg('lime', 600, 400, 7, colours)).not.toBe(textureSvg('lime', 600, 400, 8, colours));
  });

  it('differ by look: plaster is lit from below the lip, basalt carries the lamp colour', () => {
    expect(textureSvg('lime', 600, 400, 7, colours)).toContain('rgb(58 44 30)');
    expect(textureSvg('basalt', 600, 400, 7, colours)).toContain('rgb(157 134 255)');
  });

  it('are built once per look and size, then cached', () => {
    const a = textureUrl('basalt', 640, 480, 3, colours);
    expect(a.startsWith('url("data:image/svg+xml,')).toBe(true);
    expect(textureUrl('basalt', 640, 480, 3, colours)).toBe(a);
  });
});
