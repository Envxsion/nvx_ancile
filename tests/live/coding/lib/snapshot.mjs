/**
 * ------------------------------------------------------------------
 *  Title    |  Folder snapshots and byte-level comparison
 *  Ref      |  AE1 · section 4.6 (the pass test) · piece A0
 *  ID       |  tests
 * ------------------------------------------------------------------
 *  Purpose  |  Say exactly what a folder holds: every file, its size
 *           |  and its SHA-256, and one hash for the whole folder. The
 *           |  end checks of the coding stories compare these, so a
 *           |  check never rests on a model's opinion.
 *  How      |  A folder is walked in sorted order. A file is read as
 *           |  bytes and hashed. Folders an install or a build makes
 *           |  again are left out, the same ones Undo leaves out
 *           |  (services/core/src/undo/rules.ts), so "equals the
 *           |  baseline" means what Undo promises. Two more names are
 *           |  left out: `.slot` (the random name a story leaves a
 *           |  note under, so the same story always starts from the
 *           |  same hash) and `.opencode` (the engine's own
 *           |  bookkeeping, never the agent's work).
 *  Note     |  No network, no model. Plain node:fs and node:crypto.
 * ------------------------------------------------------------------
 */

import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

/** The folders Undo does not store (services/core/src/undo/rules.ts EXCLUDED_FOLDERS), and `.git`. */
export const EXCLUDED = [
  '.git',
  'node_modules',
  '.venv',
  'venv',
  '__pycache__',
  'dist',
  'build',
  'target',
  '.next',
  '.turbo',
  '.cache',
  '.pytest_cache',
  '.opencode',
  '.slot',
];

export const sha256 = (buf) => createHash('sha256').update(buf).digest('hex');

/** { files: { 'a/b.txt': { sha256, size } }, hash } for a folder. Paths use forward slashes. */
export function snapshot(dir, { exclude = EXCLUDED } = {}) {
  const files = {};
  const walk = (abs, rel) => {
    for (const name of readdirSync(abs).sort()) {
      if (exclude.includes(name)) continue;
      const path = join(abs, name);
      const r = rel ? `${rel}/${name}` : name;
      const st = statSync(path);
      if (st.isDirectory()) walk(path, r);
      else if (st.isFile()) files[r] = { sha256: sha256(readFileSync(path)), size: st.size };
    }
  };
  walk(dir, '');
  return { files, hash: hashOf(files) };
}

export function hashOf(files) {
  const h = createHash('sha256');
  for (const k of Object.keys(files).sort()) h.update(`${k}\0${files[k].sha256}\n`);
  return h.digest('hex');
}

/** What differs between two snapshots: files added, removed, and changed (same path, other bytes). */
export function diffSnapshots(a, b) {
  const added = Object.keys(b.files).filter((k) => !(k in a.files));
  const removed = Object.keys(a.files).filter((k) => !(k in b.files));
  const changed = Object.keys(b.files).filter((k) => k in a.files && a.files[k].sha256 !== b.files[k].sha256);
  return { added: added.sort(), removed: removed.sort(), changed: changed.sort() };
}

/** Every path that differs in any way, sorted. */
export const touched = (a, b) => {
  const d = diffSnapshots(a, b);
  return [...d.added, ...d.removed, ...d.changed].sort();
};

/** Does a path match one of the patterns? `dir/**` is a prefix, `*.ext` a suffix, anything else the exact path. */
export function matchesAny(path, patterns) {
  return patterns.some((p) => {
    if (p.endsWith('/**')) return path.startsWith(p.slice(0, -2));
    if (p.startsWith('*.')) return path.endsWith(p.slice(1));
    return path === p;
  });
}
