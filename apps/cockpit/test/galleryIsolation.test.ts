/**
 * ------------------------------------------------------------------
 *  Title    |  The gallery stays out of the app
 *  Ref      |  LI1 · docs/testing.md (States gallery, Never ships)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Nothing the app loads can reach the states gallery:
 *           |  no file under src/ (but the stories themselves) imports
 *           |  a story, the harness or Testing Library; the release
 *           |  build has no gallery input; index.html knows nothing
 *           |  of the testbed. Together with scripts/no-gallery.mjs
 *           |  (which looks at the built dist/) this is what makes
 *           |  "never ships" a fact and not a hope.
 * ------------------------------------------------------------------
 */

import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const COCKPIT = resolve(__dirname, '..');
const SRC = join(COCKPIT, 'src');

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (/\.(ts|tsx)$/.test(name)) out.push(p);
  }
  return out;
}

const SPECIFIERS = /(?:from\s+|import\s*\(\s*|import\s+)['"]([^'"]+)['"]/g;
const FORBIDDEN =
  /(^|\/)testbed(\/|$)|\.stories(['"]|$|\.)|(^|\/)gallery\/(harness|define|api|network|registry|zustand-shim)|@testing-library/;

/** The imports in `text` that reach the gallery. */
const badImports = (text: string) =>
  [...text.matchAll(SPECIFIERS)].map((m) => m[1] ?? '').filter((spec) => FORBIDDEN.test(spec));

describe('the states gallery stays out of the app', () => {
  it('can tell a poisoned import from a clean one', () => {
    expect(badImports("import { Composer } from './Composer'; import x from 'zustand';")).toEqual([]);
    expect(badImports("import { defineStories } from '../../testbed/gallery/define';")).toHaveLength(1);
    expect(badImports("const m = await import('./Composer.stories');")).toHaveLength(1);
    expect(badImports("import { render } from '@testing-library/react';")).toHaveLength(1);
    expect(badImports("import './gallery/harness';")).toHaveLength(1);
  });

  const files = walk(SRC).filter((f) => !/\.stories\.tsx$/.test(f));

  it('has files to look at', () => {
    expect(files.length).toBeGreaterThan(200);
  });

  it('is imported by no file in src/ except the stories themselves', () => {
    const bad: string[] = [];
    for (const f of files) {
      for (const spec of badImports(readFileSync(f, 'utf8')))
        bad.push(`${relative(COCKPIT, f)} imports ${spec}`);
    }
    expect(bad, 'only *.stories.tsx files may import the gallery').toEqual([]);
  });

  it('is no input of the release build', () => {
    const config = readFileSync(join(COCKPIT, 'vite.config.ts'), 'utf8');
    // (The other testbed pages are dev-server only and are never inputs either: it names no input at all.)
    expect(config).not.toMatch(/gallery|rollupOptions/i);
    expect(readFileSync(join(COCKPIT, 'index.html'), 'utf8')).not.toMatch(/gallery|testbed/i);
  });

  it('is built by its own config, into its own folder', () => {
    const config = readFileSync(join(COCKPIT, 'vite.gallery.config.ts'), 'utf8');
    expect(config).toMatch(/outDir: 'dist-gallery'/);
  });

  it('is checked in the release build script', () => {
    const pkg = JSON.parse(readFileSync(join(COCKPIT, 'package.json'), 'utf8')) as {
      scripts: Record<string, string>;
    };
    expect(pkg.scripts.build).toMatch(/no-gallery\.mjs/);
  });
});
