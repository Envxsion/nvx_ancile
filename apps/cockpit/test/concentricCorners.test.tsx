/**
 * PX2: a control near the corner of a rounded frame takes a concentric curve. Aperture's Button
 * names its corners with data-corner; the radius is the frame's (--frame-r) less the gap
 * (--frame-gap), never sharper than --r-3xs. A frame in the cockpit that hands the curve to a control
 * must say both its radius and its gap.
 */

import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Button } from '@nvx/aperture';
import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

const STYLES = join(__dirname, '..', 'src', 'styles');
const BUTTON_CSS = readFileSync(
  join(__dirname, '..', '..', '..', 'packages', 'aperture', 'src', 'button.css'),
  'utf8',
);

describe('concentric corners', () => {
  it('derives a control corner from the frame radius less the gap, with a floor', () => {
    expect(BUTTON_CSS).toMatch(
      /--r-in:\s*max\(var\(--r-3xs\),\s*calc\(var\(--frame-r,\s*0px\)\s*-\s*var\(--frame-gap,\s*0px\)\)\)/,
    );
    // A named corner takes the curve; a cut corner (tl, br) gives up its cut for it.
    for (const c of ['tl', 'tr', 'br', 'bl']) expect(BUTTON_CSS).toContain(`.ap-btn[data-corner~='${c}']`);
    expect(BUTTON_CSS).toMatch(/\[data-corner~='tl'\]\s*\{[^}]*--cut-tl:\s*0px/);
    expect(BUTTON_CSS).toMatch(/\[data-corner~='br'\]\s*\{[^}]*--cut-br:\s*0px/);
    // The polygon reads the per-corner cuts, and the radius reads the per-corner curves.
    expect(BUTTON_CSS).toContain('var(--cut-tl, var(--cut))');
    expect(BUTTON_CSS).toContain(
      'border-radius: var(--rc-tl, 0) var(--rc-tr, 0) var(--rc-br, 0) var(--rc-bl, 0)',
    );
  });

  it('is reachable from the component the app mounts', () => {
    const { getByRole } = render(
      <Button data-corner="tr" type="button">
        Close
      </Button>,
    );
    expect(getByRole('button', { name: 'Close' }).getAttribute('data-corner')).toBe('tr');
  });

  it('has every cockpit frame that hands out a curve say its radius and its gap', () => {
    const offenders: string[] = [];
    for (const name of readdirSync(STYLES).filter((f) => f.endsWith('.css'))) {
      const css = readFileSync(join(STYLES, name), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
      if (!/--rc-(tl|tr|br|bl):\s*var\(--r-in\)/.test(css)) continue;
      if (!/--frame-r:/.test(css) || !/--frame-gap:/.test(css)) offenders.push(name);
    }
    expect(
      offenders,
      'a frame must set --frame-r and --frame-gap beside the control that uses --r-in',
    ).toEqual([]);
    // And the frames this change covers do.
    const has = (file: string, frame: string) => {
      const css = readFileSync(join(STYLES, file), 'utf8');
      return new RegExp(`${frame}[^{]*\\{[^}]*--frame-r:[^}]*--frame-gap:`).test(css);
    };
    expect(has('artifacts.css', '\\.artifact-panel')).toBe(true);
    expect(has('images.css', '\\.lightbox')).toBe(true);
    expect(has('composer.css', '\\.composer__menu')).toBe(true);
  });
});
