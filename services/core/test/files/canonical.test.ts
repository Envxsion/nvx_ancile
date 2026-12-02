/**
 * One folder, several spellings (files/canonical.ts): a link or junction to it, and on Windows its 8.3 short name
 * (a hosted runner reaches its temp folder as C:\Users\RUNNER~1\... while tools report C:\Users\runneradmin\...).
 * Held: the real spelling comes back for each; a place that is not there is left alone (or read through its nearest
 * parent for the sync form); a project gets its folder and every root in the real spelling and keeps what else it
 * carries; and the Node call that does this is the one that expands short names (the sync `realpathSync` does not).
 */
import { mkdirSync, mkdtempSync, realpathSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { canonicalPath, canonicalPathSync, canonicalProject } from '../../src/files/canonical';
import { confineEntry, confineRead } from '../../src/files/confine';
import { linkTo, shortNameOf } from '../support/spellings';

let base: string;
let real: string;

beforeEach(() => {
  base = realpathSync.native(mkdtempSync(join(tmpdir(), 'canon-')));
  // A name longer than 8.3 allows, so a short name differs from it where the volume makes them.
  real = join(base, 'a-folder-with-a-long-name');
  mkdirSync(join(real, 'src'), { recursive: true });
});
afterEach(async () => {
  await rm(base, { recursive: true, force: true });
});

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

describe('canonicalPath', () => {
  it('gives the real folder for a link to it', async () => {
    const link = linkTo(real, join(base, 'alias'));
    expect(same(await canonicalPath(join(link, 'src')), join(real, 'src'))).toBe(true);
  });

  it('reads a place that is not made yet through the nearest folder that is there', async () => {
    const link = linkTo(real, join(base, 'alias0'));
    expect(
      same(
        await canonicalPath(join(link, 'src', 'not-made-yet', 'x')),
        join(real, 'src', 'not-made-yet', 'x'),
      ),
    ).toBe(true);
  });

  it('expands a Windows 8.3 short name to the long one', async (ctx) => {
    const short = shortNameOf(real);
    if (!short) return ctx.skip('this computer has no 8.3 short names');
    expect(short.toLowerCase()).not.toBe(real.toLowerCase());
    expect(same(await canonicalPath(join(short, 'src')), join(real, 'src'))).toBe(true);
    // The sync form of Node's own realpath leaves the short name alone, which is why it is not used for this.
    expect(same(realpathSync(join(short, 'src')), join(real, 'src'))).toBe(false);
  });
});

describe('canonicalPathSync', () => {
  it('gives the real folder for a link to it', () => {
    const link = linkTo(real, join(base, 'alias2'));
    expect(same(canonicalPathSync(join(link, 'src')), join(real, 'src'))).toBe(true);
  });

  it('reads a place that is not made yet through the nearest folder that is there', () => {
    const link = linkTo(real, join(base, 'alias3'));
    const got = canonicalPathSync(join(link, 'src', 'new', 'deeper'));
    expect(same(got, join(real, 'src', 'new', 'deeper'))).toBe(true);
  });

  it('gives back what it was given when nothing on the way is there', () => {
    const gone = join(base, 'x', 'y');
    expect(same(canonicalPathSync(gone), gone)).toBe(true);
  });

  it('expands a Windows 8.3 short name, even for a place not made yet', (ctx) => {
    const short = shortNameOf(real);
    if (!short) return ctx.skip('this computer has no 8.3 short names');
    expect(same(canonicalPathSync(join(short, 'src', 'new')), join(real, 'src', 'new'))).toBe(true);
  });
});

describe('canonicalProject', () => {
  it('puts the folder and each root in the real spelling and keeps what else the project carries', async () => {
    const link = linkTo(real, join(base, 'alias4'));
    const got = await canonicalProject({
      dir: link,
      roots: [join(link, 'src'), join(link, 'src')],
      linked: [{ path: 'x', mode: 'read' as const }],
    });
    expect(same(got.dir, real)).toBe(true);
    expect(got.roots.map((r) => same(r, join(real, 'src')))).toEqual([true, true]);
    expect(got.linked).toEqual([{ path: 'x', mode: 'read' }]);
  });

  it('asks the given function for every spelling (the logic needs no disk)', async () => {
    const map: Record<string, string> = { '/short/p': '/long-name/p', '/short/p/lib': '/long-name/p/lib' };
    const got = await canonicalProject(
      { dir: '/short/p', roots: ['/short/p/lib'] },
      async (p) => map[p] ?? p,
    );
    expect(got).toEqual({ dir: '/long-name/p', roots: ['/long-name/p/lib'] });
  });

  it('does not change the project it was given', async () => {
    const link = linkTo(real, join(base, 'alias5'));
    const project = { dir: link, roots: [link] };
    await canonicalProject(project);
    expect(project).toEqual({ dir: link, roots: [link] });
  });
});

describe('confinement to a root that is not made yet', () => {
  // Its parent is there, so a path below it is read through the parent in its real spelling; the root has to be
  // read the same way or the two never match (the lab's folder is made after its place is worked out).
  it('lets a path in by the real spelling when the root is given through a link', async () => {
    const alias = linkTo(real, join(base, 'alias6'));
    const root = join(alias, 'src', 'new');
    const target = join(real, 'src', 'new', 'f.txt');
    const read = await confineRead(target, [root]);
    expect(same(read.root, join(real, 'src', 'new'))).toBe(true);
    expect(same(read.path, target)).toBe(true);
    expect(same((await confineEntry(target, [root])).path, target)).toBe(true);
  });

  it('lets a path in by the long name when the root is given by its short name', async (ctx) => {
    const short = shortNameOf(real);
    if (!short) return ctx.skip('this computer has no 8.3 short names');
    const target = join(real, 'src', 'new', 'f.txt');
    expect(same((await confineRead(target, [join(short, 'src', 'new')])).path, target)).toBe(true);
  });

  it('still refuses a path beside the root', async () => {
    const alias = linkTo(real, join(base, 'alias7'));
    await expect(confineRead(join(real, 'lib', 'f.txt'), [join(alias, 'src', 'new')])).rejects.toMatchObject({
      code: 'fs.path_escape',
    });
  });
});
