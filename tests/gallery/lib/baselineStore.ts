/**
 * ------------------------------------------------------------------
 *  Title    |  The gallery baseline, one file per story
 *  Ref      |  LT2 · docs/testing.md (The baseline)
 *  ID       |  tests/gallery
 * ------------------------------------------------------------------
 *  Purpose  |  Two branches that each touch a different story's known
 *           |  faults must merge without a conflict, so the baseline
 *           |  is a folder: tests/gallery/baseline/<story id>.json.
 *  How      |  readBaseline(dir) gathers every file into the Baseline
 *           |  the judge expects. writeBaseline(dir, entries) writes
 *           |  one file per story, one entry to a line, and removes
 *           |  the file of a story that has no entry left.
 *  Note     |  Pure apart from the folder it is given. A story id is
 *           |  used as the file name (ids are dotted lowercase words).
 * ------------------------------------------------------------------
 */

import { existsSync, mkdirSync, readdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Baseline, BaselineEntry } from './types';

export const BASELINE_NOTE =
  'Known faults. A fault not listed here fails the gallery; a listed one that no longer shows fails it too, so this list only shrinks. Each entry names the row that fixes it. Rewrite with `pnpm test:gallery --update-baseline` only to take in an intended change.';

const fileOf = (id: string) => `${id.replace(/[^a-zA-Z0-9._-]/g, '_')}.json`;

/** One story's entries, one to a line, so a diff reads line by line. */
export function storyText(entries: BaselineEntry[]): string {
  const lines = entries.map((e) => `  ${JSON.stringify(e)}`).join(',\n');
  return `{\n "entries": [\n${lines}\n ]\n}\n`;
}

export function readBaseline(dir: string): Baseline {
  const entries: BaselineEntry[] = [];
  if (existsSync(dir))
    for (const f of readdirSync(dir)
      .filter((n) => n.endsWith('.json'))
      .sort())
      entries.push(...(JSON.parse(readFileSync(join(dir, f), 'utf8')).entries as BaselineEntry[]));
  return { version: 1, note: BASELINE_NOTE, entries };
}

export function writeBaseline(dir: string, entries: BaselineEntry[]): void {
  mkdirSync(dir, { recursive: true });
  const byId = new Map<string, BaselineEntry[]>();
  for (const e of entries) byId.set(e.id, [...(byId.get(e.id) ?? []), e]);
  for (const [id, list] of byId) writeFileSync(join(dir, fileOf(id)), storyText(list));
  const keep = new Set([...byId.keys()].map(fileOf));
  for (const f of readdirSync(dir)) if (f.endsWith('.json') && !keep.has(f)) unlinkSync(join(dir, f));
}
