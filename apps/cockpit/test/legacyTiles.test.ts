/**
 * ------------------------------------------------------------------
 *  Title    |  No pane frame but the Tile
 *  Ref      |  UO1c (§8)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Every framed pane in the workspace is an Aperture
 *           |  Tile. A stylesheet that paints `.ws-pane` its own face
 *           |  again (a radius, a tint, a hairline, a shadow), or a
 *           |  workspace file that draws a pane as a plain element,
 *           |  brings back the flat box the family replaced, so it
 *           |  fails here.
 *  How      |  Reads the Cockpit's stylesheets for a `.ws-pane` rule
 *           |  that sets a face property, and the workspace's sources
 *           |  for `className="ws-pane"` on anything but a Tile.
 * ------------------------------------------------------------------
 */

import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const SRC = join(__dirname, '..', 'src');
const STYLES = join(SRC, 'styles');
const WORKSPACE = join(SRC, 'workspace');

/** The face properties the family owns. */
const FACE = /\b(border-radius|background(-color)?|box-shadow|border(-(top|right|bottom|left))?)\s*:/;

describe('tile frame (UO1c)', () => {
  it('no stylesheet paints .ws-pane a face of its own', () => {
    const found: string[] = [];
    for (const name of readdirSync(STYLES).filter((n) => n.endsWith('.css'))) {
      const css = readFileSync(join(STYLES, name), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
      for (const m of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
        const sel = m[1] ?? '';
        const body = m[2] ?? '';
        // A rule on the pane itself, not on something inside it (.ws-pane .ws-tab is the tabs' own).
        const onPane = sel.split(',').some((s) => /\.ws-pane(\[[^\]]*\])*\s*$/.test(s.trim()));
        if (onPane && FACE.test(body)) found.push(`${name}: ${sel.trim()}`);
      }
    }
    expect(found, `Draw the pane's face in tile.css (the Tile family):\n${found.join('\n')}`).toEqual([]);
  });

  it('every ws-pane in the workspace is a Tile', () => {
    const found: string[] = [];
    for (const name of readdirSync(WORKSPACE).filter((n) => /\.tsx$/.test(n) && !n.includes('.stories.'))) {
      const src = readFileSync(join(WORKSPACE, name), 'utf8');
      for (const m of src.matchAll(/<(\w+)[^<>]*className="ws-pane"/g))
        if (m[1] !== 'Tile') found.push(`${name}: <${m[1]}>`);
    }
    expect(found).toEqual([]);
  });
});
