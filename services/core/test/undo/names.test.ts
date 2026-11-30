/**
 * ------------------------------------------------------------------
 *  Title    |  Undo with awkward file names
 *  Ref      |  spec LB5 (binary files, renames)
 *  ID       |  core/test
 * ------------------------------------------------------------------
 *  Purpose  |  A name with spaces, accents, an emoji, glob characters
 *           |  or a leading dash is stored, listed and put back like
 *           |  any other: no name is read as an option or a pattern.
 * ------------------------------------------------------------------
 */
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { type Harness, harness } from './harness';

let h: Harness;
afterEach(() => h?.cleanup());

const NAMES = [
  'with space/a b.txt',
  'café/crème brûlée.md',
  'emoji/☃ snow.txt',
  'glob/[x]{a,b}.txt',
  '-dash.txt',
  'hash#1.txt',
  "quote's.txt",
  'dollar$HOME.txt',
];

describe('awkward names', () => {
  it('are stored, undone and redone exactly', async () => {
    h = harness();
    h.put('plain.txt', 'p');
    h.runFor('run_1', 'msg_1');
    const before = await h.tree();
    const after = await h.step('run_1', 'c1', () => {
      for (const n of NAMES) h.put(n, `content of ${n}`);
    });
    expect(after).not.toBe(before);
    const undone = await h.svc.undoRun('run_1');
    expect(undone.state).toBe('done');
    expect(undone.counts.removed).toBe(NAMES.length);
    for (const n of NAMES) expect(existsSync(join(h.folder, ...n.split('/')))).toBe(false);
    expect(await h.tree()).toBe(before);
    await h.svc.redo(undone.undo_id as string);
    expect(await h.tree()).toBe(after);
    for (const n of NAMES) expect(h.read(n).toString()).toBe(`content of ${n}`);
  });
});
