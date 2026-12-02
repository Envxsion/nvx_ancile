/**
 * ------------------------------------------------------------------
 *  Title    |  AZ1: can Undo put a deleted file back?
 *  Ref      |  plan row AZ1 · undo/service.ts holds()
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  In Auto a delete is judged only when Undo can put the
 *           |  file back. Every doubt says no.
 *  How      |  The real service over a temporary folder; git is forced
 *           |  on or off so the test needs none.
 * ------------------------------------------------------------------
 */

import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { UndoService } from '../../src/undo/service';

const dir = mkdtempSync(join(tmpdir(), 'az1-holds-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const make = (o: { diskLevel?: () => 'ok' | 'warn' | 'paused'; git?: boolean } = {}) => {
  const svc = new UndoService({
    root: join(dir, 'undo'),
    runInfo: async () => null,
    ...(o.diskLevel && { diskLevel: o.diskLevel }),
  });
  svc.setGit(o.git ?? true);
  return svc;
};

const work = join(dir, 'work');
mkdirSync(join(work, 'notes'), { recursive: true });
mkdirSync(join(work, 'node_modules', 'x'), { recursive: true });
writeFileSync(join(work, 'notes', 'a.md'), 'x');
writeFileSync(join(work, 'node_modules', 'x', 'i.js'), 'x');
writeFileSync(join(work, '.env'), 'KEY=1');

describe('Undo holds a file', () => {
  it('when git is on and the file is an ordinary one inside a covered folder', async () => {
    expect(await make().holds(join(work, 'notes', 'a.md'), [work])).toBe(true);
  });

  it('not when git is missing: Undo is off', async () => {
    expect(await make({ git: false }).holds(join(work, 'notes', 'a.md'), [work])).toBe(false);
  });

  it('not when the disk is nearly full and Undo has paused', async () => {
    expect(await make({ diskLevel: () => 'paused' }).holds(join(work, 'notes', 'a.md'), [work])).toBe(false);
  });

  it('not for a file outside every covered folder, or that does not exist, or a folder', async () => {
    const svc = make();
    expect(await svc.holds(join(dir, 'elsewhere.md'), [work])).toBe(false);
    expect(await svc.holds(join(work, 'notes', 'gone.md'), [work])).toBe(false);
    expect(await svc.holds(join(work, 'notes'), [work])).toBe(false);
    expect(await svc.holds(join(work, 'notes', '..', '..', 'x.md'), [work])).toBe(false);
  });

  it('not for a protected file or a folder a build makes again', async () => {
    const svc = make();
    expect(await svc.holds(join(work, '.env'), [work])).toBe(false);
    expect(await svc.holds(join(work, 'node_modules', 'x', 'i.js'), [work])).toBe(false);
  });
});

describe('a link out of the covered folder is not a file Undo holds', () => {
  it('a folder inside the project that really leads outside it', async () => {
    const outside = join(dir, 'outside');
    mkdirSync(outside, { recursive: true });
    writeFileSync(join(outside, 'secret.md'), 'x');
    try {
      symlinkSync(outside, join(work, 'linked'), 'junction');
    } catch {
      return; // this machine does not allow links: nothing to test
    }
    // By its name it is inside the project; by where it really is, it is not, so a delete there is not covered.
    expect(await make().holds(join(work, 'linked', 'secret.md'), [work])).toBe(false);
  });
});

describe('a file a build makes again needs no checkpoint', () => {
  it('rebuildable is true under node_modules and dist, and for nothing else', () => {
    const svc = make();
    expect(svc.rebuildable(join(work, 'node_modules', 'x', 'i.js'), [work])).toBe(true);
    expect(svc.rebuildable(join(work, 'notes', 'a.md'), [work])).toBe(false);
    expect(svc.rebuildable(join(dir, 'elsewhere', 'node_modules', 'i.js'), [work])).toBe(false);
  });
});

describe('a baseline is taken before a step that changes the folder runs', () => {
  it('there is none until it is taken, and then the run has one for that folder only', async () => {
    const svc = make();
    expect(await svc.baselineOf('run_az', work)).toBe(false);
    expect(await svc.baselineOf(null, work)).toBe(false);
    expect(await svc.ensureBaseline('run_az', work)).toBe(true);
    expect(await svc.baselineOf('run_az', work)).toBe(true);
    expect(await svc.baselineOf('run_az', join(dir, 'other'))).toBe(false);
    expect(await svc.baselineOf('run_other', work)).toBe(false);
  });
});
