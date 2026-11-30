/**
 * ------------------------------------------------------------------
 *  Title    |  Undo: step, run, redo, go back to a message
 *  Ref      |  spec LB5 (items 3 to 6, 9 and the
 *           |  tests)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Prove, through the service the engines call, that undo
 *           |  puts the folder back to a checkpoint (the tree hash is
 *           |  the same), that Redo returns, that a file the person
 *           |  changed since is listed and kept by default, that a link
 *           |  planted by a run cannot send a restore outside the
 *           |  folder, that two runs undo only their own steps, and that
 *           |  the project's own git refs go back (a pushed commit is
 *           |  named as not undone).
 * ------------------------------------------------------------------
 */
import { existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { AncileError } from '@nvx/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';

// Real git on Windows: each call is a process start, and under a full-suite load a test took over 15 s (30 Nov).
vi.setConfig({ testTimeout: 30_000 });

import { git, type Harness, harness } from './harness';

let h: Harness;
afterEach(() => h?.cleanup());

const BIN = Buffer.from([0, 1, 2, 255, 254, 13, 10, 0, 200]);

describe('undo a step, a run, redo and go back to a message', () => {
  it('puts the tree back to each checkpoint, by file tool and by shell, across two turns', async () => {
    h = harness();
    h.put('a.txt', 'alpha\r\n');
    h.put('bin.dat', BIN);
    h.put('keep/old.txt', 'old');
    h.runFor('run_1', 'msg_1');
    h.runFor('run_2', 'msg_2');
    const t0 = await h.tree();

    // Turn 1, step 1: the file tool edits one file and creates another.
    const t1 = await h.step('run_1', 'c1', () => {
      h.put('a.txt', 'alpha edited\r\n');
      h.put('new.txt', 'created');
    });
    // Turn 1, step 2: a shell command deletes a binary, renames a file and writes a new binary.
    const t2 = await h.step(
      'run_1',
      'c2',
      () => {
        h.del('bin.dat');
        h.mv('keep/old.txt', 'keep/renamed.txt');
        h.put('blob.bin', Buffer.from([9, 0, 9, 0, 255]));
      },
      'terminal_run',
    );
    expect(new Set([t0, t1, t2]).size).toBe(3);

    // Undo the second step: the tree is the one after the first.
    const u1 = await h.svc.undoStep('run_1', 'c2');
    expect(u1.state).toBe('done');
    expect(u1.counts.put_back + u1.counts.removed).toBe(4);
    expect(await h.tree()).toBe(t1);
    expect(h.read('bin.dat').equals(BIN)).toBe(true);

    // Redo: back to the tree after the second step.
    const r1 = await h.svc.redo(u1.undo_id as string);
    expect(r1.state).toBe('done');
    expect(await h.tree()).toBe(t2);

    // Undo the whole run: the baseline.
    const u2 = await h.svc.undoRun('run_1');
    expect(await h.tree()).toBe(t0);
    expect(h.read('a.txt').toString()).toBe('alpha\r\n');
    expect(existsSync(join(h.folder, 'new.txt'))).toBe(false);
    const r2 = await h.svc.redo(u2.undo_id as string);
    expect(r2.state).toBe('done');
    expect(await h.tree()).toBe(t2);

    // Turn 2 (another message) edits and deletes.
    const t3 = await h.step('run_2', 'c3', () => {
      h.put('new.txt', 'created, then edited');
      h.del('a.txt');
    });
    expect(t3).not.toBe(t2);

    // Go back to message 2: the folder before the run that answered it.
    const m2 = await h.svc.revertToMessage('msg_2');
    expect(m2.state).toBe('done');
    expect(await h.tree()).toBe(t2);
    const m2r = await h.svc.redo(m2.undo_id as string);
    expect(m2r.state).toBe('done');
    expect(await h.tree()).toBe(t3);

    // Go back to message 1, across both turns: the very first state.
    const m1 = await h.svc.revertToMessage('msg_1');
    expect(await h.tree()).toBe(t0);
    const m1r = await h.svc.redo(m1.undo_id as string);
    expect(m1r.state).toBe('done');
    expect(await h.tree()).toBe(t3);
  });

  it('puts the folder back to just after a step (undo everything later)', async () => {
    h = harness();
    h.put('a.txt', '0');
    h.runFor('run_1', 'msg_1');
    const trees: string[] = [];
    for (let i = 1; i <= 4; i++) trees.push(await h.step('run_1', `c${i}`, () => h.put('a.txt', `v${i}`)));
    const back = await h.svc.undoAfterStep('run_1', 'c2');
    expect(back.state).toBe('done');
    expect(await h.tree()).toBe(trees[1]);
    await h.svc.redo(back.undo_id as string);
    expect(await h.tree()).toBe(trees[3]);
  });

  it('says nothing was undone when everything is already as it was, and refuses a second redo', async () => {
    h = harness();
    h.put('a.txt', '0');
    h.runFor('run_1', 'msg_1');
    await h.step('run_1', 'c1', () => h.put('a.txt', '1'));
    const first = await h.svc.undoRun('run_1');
    expect(first.state).toBe('done');
    const again = await h.svc.undoRun('run_1');
    expect(again.state).toBe('nothing');
    await h.svc.redo(first.undo_id as string);
    await expect(h.svc.redo(first.undo_id as string)).rejects.toMatchObject({ code: 'undo.already_done' });
  });
});

describe('a file changed since', () => {
  it('is listed, kept by default, and taken only when the person says so', async () => {
    h = harness();
    h.put('a.txt', 'one');
    h.put('b.txt', 'bee');
    h.runFor('run_1', 'msg_1');
    await h.step('run_1', 'c1', () => {
      h.put('a.txt', 'one, by the run');
      h.put('b.txt', 'bee, by the run');
    });
    // The person edits a.txt after the run.
    h.put('a.txt', 'one, by the person');

    const preview = await h.svc.undoRun('run_1', { preview: true });
    expect(preview.state).toBe('preview');
    const a = preview.files.find((f) => f.path === 'a.txt');
    expect(a).toMatchObject({ action: 'keep', conflict: { cause: 'outside' } });
    expect(preview.files.find((f) => f.path === 'b.txt')?.action).toBe('put_back');
    // A preview changes nothing.
    expect(h.read('b.txt').toString()).toBe('bee, by the run');

    const done = await h.svc.undoRun('run_1');
    expect(done.counts.kept).toBe(1);
    expect(h.read('a.txt').toString()).toBe('one, by the person');
    expect(h.read('b.txt').toString()).toBe('bee');

    // Redo goes back to the state before the undo, including the person's edit.
    await h.svc.redo(done.undo_id as string);
    expect(h.read('a.txt').toString()).toBe('one, by the person');
    expect(h.read('b.txt').toString()).toBe('bee, by the run');

    // Taking the undo for that file puts the run's "before" back over the person's edit.
    const take = await h.svc.undoRun('run_1', { choices: { 'a.txt': 'take' } });
    expect(take.counts.kept).toBe(0);
    expect(h.read('a.txt').toString()).toBe('one');
  });
});

describe('a link planted by a run', () => {
  it('cannot send a restore outside the folder', async () => {
    h = harness();
    h.put('sub/file.txt', 'inside');
    h.runFor('run_1', 'msg_1');
    await h.step('run_1', 'c1', () => h.put('sub/file.txt', 'edited by the run'));
    // A later step swaps the folder for a link to somewhere else (a junction needs no privilege on Windows).
    const outside = join(h.root, 'outside');
    mkdirSync(outside);
    writeFileSync(join(outside, 'secret.txt'), 'not yours');
    let linked = true;
    await h.step('run_1', 'c2', () => {
      h.del('sub');
      try {
        symlinkSync(outside, join(h.folder, 'sub'), process.platform === 'win32' ? 'junction' : 'dir');
      } catch {
        linked = false;
      }
    });
    if (!linked) return; // no link right on this machine
    await expect(h.svc.undoRun('run_1')).rejects.toMatchObject({ code: 'undo.unsafe' });
    expect(existsSync(join(outside, 'file.txt'))).toBe(false);
    expect(readFileSync(join(outside, 'secret.txt'), 'utf8')).toBe('not yours');
  });
});

describe('what Undo covers', () => {
  it('names what it cannot put back, and never stores protected files or files over 25 MB', async () => {
    h = harness();
    h.put('a.txt', 'one');
    h.runFor('run_1', 'msg_1');
    await h.step('run_1', 'c1', () => {
      h.put('a.txt', 'two');
      h.put('.env', 'SECRET=1');
      h.put('huge.dat', Buffer.alloc(26 * 1024 * 1024, 1));
    });
    await h.svc.noteEffects('run_1', [{ kind: 'push', label: 'a git push', call: 'c2' }]);
    await h.svc.noteEffects('run_1', [
      { kind: 'install', label: 'npm install (node_modules)', call: 'c3' },
      { kind: 'message', label: 'a message sent', call: 'c4' },
    ]);
    const cover = await h.svc.covers('run_1');
    expect(cover.line).toContain('1 file put back.');
    expect(cover.line).toContain('1 push');
    expect(cover.line).toContain('npm install (node_modules)');
    expect(cover.line).toContain('a message sent');
    expect(cover.line).toContain('1 protected file');
    expect(cover.line).toContain('1 file over 25 MB');
    expect(cover.files.put_back).toBe(1);
  });

  it('names a rebuildable folder the run wrote into (it is never stored)', async () => {
    h = harness();
    h.put('a.txt', 'one');
    h.runFor('run_1', 'msg_1');
    await h.step('run_1', 'c1', () => {
      h.put('a.txt', 'two');
      h.put('dist/bundle.js', 'built');
      h.put('node_modules/pkg/index.js', 'installed');
    });
    const cover = await h.svc.covers('run_1');
    expect(cover.files.put_back).toBe(1);
    expect(cover.line).toContain('node_modules, dist (not stored)');
    // An install already names its folder, so it is not said twice.
    await h.svc.noteEffects('run_1', [{ kind: 'install', label: 'npm install (node_modules)', call: 'c2' }]);
    const again = await h.svc.covers('run_1');
    expect(again.line).toContain('npm install (node_modules)');
    expect(again.line).toContain('dist (not stored)');
    expect(again.line).not.toContain('node_modules (not stored)');
  });

  it('says plainly when a run changed nothing', async () => {
    h = harness();
    h.put('a.txt', 'one');
    h.runFor('run_1', 'msg_1');
    await h.step('run_1', 'c1', () => undefined);
    const cover = await h.svc.covers('run_1');
    expect(cover.line).toBe('No files on this computer were changed.');
    expect(cover.files.put_back).toBe(0);
  });

  it('is off with a plain line when git is missing, and breaks nothing', async () => {
    h = harness();
    h.svc.setGit(false);
    h.put('a.txt', 'one');
    h.runFor('run_1', 'msg_1');
    const out = await h.svc.step({ runId: 'run_1', folder: h.folder, call: 'c1', tool: 'fs_write' });
    expect(out.changed).toBe(false);
    const cover = await h.svc.covers('run_1');
    expect(cover.enabled).toBe(false);
    expect(cover.line).toContain('Undo is off: git is not installed.');
    await expect(h.svc.undoRun('run_1')).rejects.toBeInstanceOf(AncileError);
  });

  it('stops adding checkpoints when the disk is nearly full, with a plain line, and deletes nothing', async () => {
    let level: 'ok' | 'paused' = 'ok';
    h = harness({ diskLevel: () => level });
    h.put('a.txt', 'one');
    h.runFor('run_1', 'msg_1');
    await h.step('run_1', 'c1', () => h.put('a.txt', 'two'));
    level = 'paused';
    await h.step('run_1', 'c2', () => h.put('a.txt', 'three'));
    const cover = await h.svc.covers('run_1');
    expect(cover.line).toContain('Undo is paused: the disk is nearly full.');
    // What was already stored is still there and still works.
    const undone = await h.svc.undoStep('run_1', 'c1');
    expect(undone.state).toBe('done');
  });
});

describe('two runs in one folder', () => {
  it('each undo puts back only its own steps; a file both changed is a conflict, not silently resolved', async () => {
    h = harness();
    h.put('a.txt', 'a0');
    h.put('b.txt', 'b0');
    h.put('c.txt', 'c0');
    h.runFor('run_1', 'msg_1', 'thr_1');
    h.runFor('run_2', 'msg_2', 'thr_2');
    await h.svc.begin({ runId: 'run_1', folder: h.folder, engine: 'builtin' });
    await h.svc.begin({ runId: 'run_2', folder: h.folder, engine: 'builtin' });
    const step = async (run: string, call: string, file: string, text: string) => {
      h.put(file, text);
      await h.svc.step({ runId: run, folder: h.folder, call, tool: 'fs_write' });
    };
    await step('run_1', 'r1s1', 'a.txt', 'a1');
    await step('run_2', 'r2s1', 'b.txt', 'b2');
    await step('run_1', 'r1s2', 'c.txt', 'c1');
    await step('run_2', 'r2s2', 'a.txt', 'a2');

    // Run 1 changed a.txt and c.txt. a.txt was changed again by run 2, so that one is shown, not taken.
    const preview = await h.svc.undoRun('run_1', { preview: true });
    const a = preview.files.find((f) => f.path === 'a.txt');
    expect(a).toMatchObject({ action: 'keep', conflict: { cause: 'run', by: 'run_2' } });
    expect(preview.files.find((f) => f.path === 'c.txt')?.action).toBe('put_back');
    expect(preview.files.find((f) => f.path === 'b.txt')).toBeUndefined();

    await h.svc.undoRun('run_1');
    expect(h.read('c.txt').toString()).toBe('c0');
    expect(h.read('a.txt').toString()).toBe('a2'); // run 2's edit was not taken away
    expect(h.read('b.txt').toString()).toBe('b2'); // run 2's other file untouched

    // Run 2's undo puts back its own steps: b.txt, and a.txt to what run 1 left (a1).
    await h.svc.undoRun('run_2');
    expect(h.read('b.txt').toString()).toBe('b0');
    expect(h.read('a.txt').toString()).toBe('a1');
  });
});

describe("the project's own git", () => {
  it('puts a commit and a new branch back, and names a pushed commit as not undone', async () => {
    h = harness();
    const f = h.folder;
    git(f, 'init', '-q', '-b', 'main');
    h.put('app.txt', 'v1');
    git(f, 'add', '-A');
    git(f, 'commit', '-q', '-m', 'first');
    const first = git(f, 'rev-parse', 'HEAD');
    h.runFor('run_1', 'msg_1');
    await h.svc.begin({ runId: 'run_1', folder: f, engine: 'builtin' });
    // The run edits, commits on main, and starts a branch.
    h.put('app.txt', 'v2');
    git(f, 'add', '-A');
    git(f, 'commit', '-q', '-m', 'second, by the run');
    git(f, 'branch', 'feature');
    await h.svc.step({ runId: 'run_1', folder: f, call: 'c1', tool: 'terminal_run' });

    const preview = await h.svc.undoRun('run_1', { preview: true });
    expect(preview.refs?.changes.map((c) => `${c.kind}:${c.name}`).sort()).toEqual([
      'created:feature',
      'moved:main',
    ]);

    // Files first, refs only when asked.
    const done = await h.svc.undoRun('run_1', { refs: true });
    expect(done.refs?.applied).toBe(true);
    expect(git(f, 'rev-parse', 'main')).toBe(first);
    expect(git(f, 'branch', '--list', 'feature')).toBe('');
    expect(readFileSync(join(f, 'app.txt'), 'utf8')).toBe('v1');
    expect(git(f, 'status', '--porcelain')).toBe('');

    // A pushed commit is not undone: it is named, and its branch stays.
    await h.svc.redo(done.undo_id as string);
    const remote = join(h.root, 'remote.git');
    git(h.root, 'init', '-q', '--bare', remote);
    git(f, 'remote', 'add', 'origin', remote);
    git(f, 'push', '-q', 'origin', 'main');
    h.runFor('run_2', 'msg_2');
    await h.svc.begin({ runId: 'run_2', folder: f, engine: 'builtin' });
    h.put('app.txt', 'v3');
    git(f, 'add', '-A');
    git(f, 'commit', '-q', '-m', 'third');
    git(f, 'push', '-q', 'origin', 'main');
    await h.svc.step({ runId: 'run_2', folder: f, call: 'c2', tool: 'terminal_run' });
    const pushed = await h.svc.undoRun('run_2', { refs: true });
    expect(pushed.refs?.not_undone.join(' ')).toContain('1 commit already pushed');
    expect(git(f, 'rev-parse', 'main')).not.toBe(first);
  });
});
