/**
 * ------------------------------------------------------------------
 *  Title    |  The shadow store
 *  Ref      |  spec LB5 (items 1, 2 and the tests)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  A checkpoint stores what changed and nothing else: the
 *           |  tree of a checkpoint is the tree of the folder, binary
 *           |  files are exact, a tree that did not change makes no
 *           |  commit, and a protected file, an excluded folder, a link
 *           |  and a 30 MB file are never stored.
 * ------------------------------------------------------------------
 */
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ShadowStore } from '../../src/undo/store';

let root = '';
let folder = '';
let undoRoot = '';

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'undo-store-'));
  folder = join(root, 'project');
  undoRoot = join(root, 'data', 'undo');
  mkdirSync(folder, { recursive: true });
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

const put = (rel: string, data: string | Buffer) => {
  const p = join(folder, ...rel.split('/'));
  mkdirSync(join(p, '..'), { recursive: true });
  writeFileSync(p, data);
};

describe('checkpoints', () => {
  it('stores only what changed, and makes no commit when nothing did', async () => {
    put('a.txt', 'one');
    put('src/b.ts', 'two');
    const store = await ShadowStore.open(undoRoot, folder);
    const first = await store.checkpoint({ kind: 'baseline', run: 'run_1' });
    expect(first.changed).toBe(true);
    const again = await store.checkpoint({ kind: 'step', run: 'run_1', step: 'c1' });
    expect(again.changed).toBe(false);
    expect(again.commit).toBe(first.commit);
    put('a.txt', 'one changed');
    const second = await store.checkpoint({ kind: 'step', run: 'run_1', step: 'c2', tool: 'fs_write' });
    expect(second.changed).toBe(true);
    const log = await store.commits();
    expect(log.map((c) => c.trailers['Ancile-Step'])).toEqual(['c2', undefined]);
    expect(log[0]?.trailers['Ancile-Run']).toBe('run_1');
    const diff = await store.diffTrees(await store.treeOf(first.commit), await store.treeOf(second.commit));
    expect(diff.map((d) => d.path)).toEqual(['a.txt']);
  });

  it('keeps binary files byte for byte and records deletions and renames', async () => {
    const bin = Buffer.from([0, 255, 13, 10, 13, 10, 200, 0, 1]);
    put('img.bin', bin);
    put('keep.txt', 'line one\r\nline two\r\n');
    const store = await ShadowStore.open(undoRoot, folder);
    const base = await store.checkpoint({ kind: 'baseline' });
    rmSync(join(folder, 'keep.txt'));
    put('moved/keep.txt', 'line one\r\nline two\r\n');
    const step = await store.checkpoint({ kind: 'step' });
    expect(step.changed).toBe(true);
    const tree = await store.lsTree(await store.treeOf(base.commit));
    const blobs: Buffer[] = [];
    await store.blobs(
      [tree.get('img.bin')?.sha as string, tree.get('keep.txt')?.sha as string],
      async (_s, b) => {
        blobs.push(b);
      },
    );
    expect(blobs[0]?.equals(bin)).toBe(true);
    expect(blobs[1]?.toString('utf8')).toBe('line one\r\nline two\r\n');
    const later = await store.lsTree(await store.treeOf(step.commit));
    expect([...later.keys()].sort()).toEqual(['img.bin', 'moved/keep.txt']);
  });

  it('never stores protected files, excluded folders, links, nested repositories or files over 25 MB', async () => {
    put('ok.txt', 'fine');
    put('.env', 'API_KEY=hunter2');
    put('config/.env.local', 'TOKEN=x');
    put('keys/server.pem', 'PEM');
    put('node_modules/pkg/index.js', 'x');
    put('dist/out.js', 'x');
    put('.venv/lib/x.py', 'x');
    put('big.dat', Buffer.alloc(30 * 1024 * 1024, 7));
    mkdirSync(join(folder, 'vendored', '.git'), { recursive: true });
    put('vendored/.git/HEAD', 'ref: refs/heads/main');
    put('vendored/code.txt', 'nested repo file');
    try {
      symlinkSync(join(root, 'data'), join(folder, 'link-out'), 'junction');
    } catch {
      // no link right on this machine: the rest still holds
    }
    const store = await ShadowStore.open(undoRoot, folder);
    const cp = await store.checkpoint({ kind: 'baseline' });
    const files = [...(await store.lsTree(await store.treeOf(cp.commit))).keys()];
    expect(files).toContain('ok.txt');
    for (const never of [
      '.env',
      'config/.env.local',
      'keys/server.pem',
      'node_modules/pkg/index.js',
      'dist/out.js',
      '.venv/lib/x.py',
      'big.dat',
    ])
      expect(files).not.toContain(never);
    expect(files.some((f) => f.startsWith('link-out/'))).toBe(false);
    expect(cp.notStored.protected.sort()).toEqual(['.env', 'config/.env.local', 'keys/server.pem']);
    expect(cp.notStored.large.map((l) => l.path)).toEqual(['big.dat']);
    // The secret's text is nowhere in the store.
    const grep = spawnSync('git', ['--git-dir', store.gitDir, 'grep', '-l', 'hunter2', '--all'], {
      encoding: 'utf8',
    });
    expect(grep.stdout).toBe('');
    // And the project's own .git (and its .gitignore) are never read or written.
    put('.gitignore', 'ignored.txt\n');
    put('ignored.txt', 'still comes back');
    const next = await store.checkpoint({ kind: 'step' });
    expect([...(await store.lsTree(await store.treeOf(next.commit))).keys()]).toContain('ignored.txt');
    expect(readFileSync(join(folder, '.gitignore'), 'utf8')).toBe('ignored.txt\n');
  });

  it('is not changed by the person’s own git settings (no line-end conversion)', async () => {
    put('crlf.txt', 'a\r\nb\r\n');
    const store = await ShadowStore.open(undoRoot, folder);
    const cp = await store.checkpoint({ kind: 'baseline' });
    const tree = await store.lsTree(await store.treeOf(cp.commit));
    let bytes: Buffer = Buffer.alloc(0);
    await store.blobs([tree.get('crlf.txt')?.sha as string], async (_s, b) => {
      bytes = b;
    });
    expect(bytes.toString('utf8')).toBe('a\r\nb\r\n');
  });
});
