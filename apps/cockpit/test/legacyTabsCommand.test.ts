/**
 * ------------------------------------------------------------------
 *  Title    |  No tab strip or palette face but the family's
 *  Ref      |  UO1e (§8)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  A tile's tabs are Aperture's TileTabs, and the
 *           |  Keystone is drawn on its command surface. The old
 *           |  classes (`ws-tab*`, `term-tab*`, `term-notch`, the
 *           |  `palette__*` parts, `scrim--palette`, a bare
 *           |  `palette` panel) fail here if they come back.
 *  How      |  Reads every Cockpit source and stylesheet (not the
 *           |  tests) for those names.
 * ------------------------------------------------------------------
 */

import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const SRC = join(__dirname, '..', 'src');

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (/\.(tsx?|css)$/.test(name)) out.push(p);
  }
  return out;
}

const OLD = [
  /\bws-tabs?\b/,
  /\bws-tab__/,
  /\bterm-tabs?\b/,
  /\bterm-tab__/,
  /\bterm-notch\b/,
  /\bpalette__[a-z]/,
  /\bscrim--palette\b/,
  /className=\{?[`"']palette[ `"']/,
  /\bkeystone--pro\b/,
];

describe('tab strips and the command surface (UO1e)', () => {
  it('no source or stylesheet names the old classes', () => {
    const found: string[] = [];
    for (const file of walk(SRC)) {
      const text = readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
      for (const re of OLD) if (re.test(text)) found.push(`${file.slice(SRC.length + 1)}: ${re}`);
      // A `.palette` selector (in a stylesheet only: `state.palette` is a field name elsewhere).
      if (file.endsWith('.css') && /\.palette\b(?!-)/.test(text))
        found.push(`${file.slice(SRC.length + 1)}: .palette`);
    }
    expect(
      found,
      `Use TileTabs / TileTab (tiletabs.css) and the command surface (command.css):\n${found.join('\n')}`,
    ).toEqual([]);
  });
});
