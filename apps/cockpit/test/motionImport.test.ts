/**
 * ------------------------------------------------------------------
 *  Title    |  Motion import guard
 *  Ref      |  D11, the entry bundle budget
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Fail when a component imports the full `motion`
 *           |  component from motion/react. It pulls drag, layout
 *           |  projection and springs into the first download (WS2
 *           |  did it once: +27 KB gzip on the entry).
 *  How      |  Scans src/**\/*.tsx and *.ts. Components use
 *           |  `m as motion`, whose features LazyMotion loads later
 *           |  (lib/motion.tsx, lib/motionFeatures.ts).
 * ------------------------------------------------------------------
 */

import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { describe, expect, it } from 'vitest';

const SRC = join(__dirname, '..', 'src');

/** The two files that wire LazyMotion and its features. */
const ALLOW = new Set(['lib/motion.tsx', 'lib/motionFeatures.ts']);

/** `motion` imported by name (not `m as motion`), or the feature bundles, from motion/react. */
const FULL =
  /import\s*\{[^}]*(?<![\w$]\s+as\s+)\b(motion|domMax|domAnimation)\b(?!\s+as\b)[^}]*\}\s*from\s*['"](motion\/react|framer-motion)['"]/;

function files(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) files(p, out);
    else if (/\.tsx?$/.test(name) && !/\.d\.ts$/.test(name)) out.push(p);
  }
  return out;
}

describe('motion imports', () => {
  it('components use m as motion, so the features stay lazy', () => {
    const bad = files(SRC)
      .map((p) => relative(SRC, p).split(sep).join('/'))
      .filter((rel) => !ALLOW.has(rel))
      .filter((rel) => {
        const text = readFileSync(join(SRC, rel), 'utf8');
        return text.split(/;\s*\n/).some((stmt) => FULL.test(stmt.replace(/\s+/g, ' ')));
      });
    expect(bad).toEqual([]);
  });

  it('catches the full import and lets the lazy one through', () => {
    const full = "import { AnimatePresence, motion } from 'motion/react'";
    const lazy = "import { AnimatePresence, m as motion } from 'motion/react'";
    expect(FULL.test(full)).toBe(true);
    expect(FULL.test(lazy)).toBe(false);
  });
});
