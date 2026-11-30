/**
 * RP1a item 6: commit by part or line. Hunks and single lines are staged (and unstaged) by building a patch from
 * the selection and applying it to the index. Real git in temporary folders.
 */
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { FileHunks } from '@nvx/contracts';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { type Fixture, fixture, post, sh } from './rp1a-helpers';

let fx: Fixture;
beforeEach(async () => {
  fx = await fixture();
  await fx.add();
});
afterEach(() => fx.cleanup());

const numbered = (n: number) => Array.from({ length: n }, (_, i) => `line ${i + 1}`);
const text = (lines: string[]) => `${lines.join('\n')}\n`;
const hunks = async (path: string, staged = false) => {
  const res = await fx
    .app()
    .request(`/repos/${fx.id}/hunks?path=${encodeURIComponent(path)}&staged=${staged}`);
  return { status: res.status, body: (await res.json()) as FileHunks };
};
const stage = (body: Record<string, unknown>) =>
  fx.app().request(`/repos/${fx.id}/actions`, post({ op: 'stage_patch', ...body }));
const indexOf = (path: string) => sh(fx.work, 'show', `:${path}`);

/** 30 lines committed; then line 3 edited and line 28 edited: two hunks far apart. */
async function twoHunks() {
  await fx.commit('big.txt', text(numbered(30)), 'adds big');
  const edited = numbered(30);
  edited[2] = 'line 3 EDITED';
  edited[27] = 'line 28 EDITED';
  await fx.write('big.txt', text(edited));
  return edited;
}

describe('the hunks of a file', { timeout: 60_000 }, () => {
  it('lists each hunk with numbered lines, and a digest of the diff', async () => {
    await twoHunks();
    const { status, body } = await hunks('big.txt');
    expect(status).toBe(200);
    expect(body).toMatchObject({ path: 'big.txt', staged: false, patchable: true, reason: null });
    expect(body.hunks).toHaveLength(2);
    const first = body.hunks[0];
    expect(first?.lines.filter((l) => l.kind === 'add').map((l) => l.text)).toEqual(['line 3 EDITED']);
    expect(first?.lines.filter((l) => l.kind === 'del').map((l) => l.text)).toEqual(['line 3']);
    expect(first?.lines.find((l) => l.kind === 'add')).toMatchObject({ old_no: null, new_no: 3 });
    expect(body.digest).toMatch(/^[0-9a-f]{16,}$/);
  });
});

describe('stage by hunk', { timeout: 60_000 }, () => {
  it('stages one hunk, leaves the other unstaged, and the commit holds only the staged part', async () => {
    const edited = await twoHunks();
    const h = await hunks('big.txt');
    const res = await stage({ path: 'big.txt', selection: [{ hunk: 0 }], digest: h.body.digest });
    expect(res.status).toBe(200);

    const idx = (await indexOf('big.txt')).split('\n');
    expect(idx[2]).toBe('line 3 EDITED');
    expect(idx[27]).toBe('line 28');
    const s = await fx.repos.status(fx.id);
    expect(s.files).toEqual([{ path: 'big.txt', staged: 'M', unstaged: 'M' }]);

    await fx.repos.act(fx.id, { op: 'commit', message: 'feat: only the first hunk' });
    const committed = sh(fx.work, 'show', 'HEAD:big.txt').split('\n');
    expect(committed[2]).toBe('line 3 EDITED');
    expect(committed[27]).toBe('line 28');
    // The work tree still has both edits.
    expect(await readFile(join(fx.work, 'big.txt'), 'utf8')).toBe(text(edited));
  });

  it('takes a staged hunk back out of the index, keeping the file as it is', async () => {
    await twoHunks();
    sh(fx.work, 'add', 'big.txt');
    const staged = await hunks('big.txt', true);
    expect(staged.body.hunks).toHaveLength(2);
    const res = await stage({
      path: 'big.txt',
      unstage: true,
      selection: [{ hunk: 1 }],
      digest: staged.body.digest,
    });
    expect(res.status).toBe(200);
    const idx = (await indexOf('big.txt')).split('\n');
    expect(idx[2]).toBe('line 3 EDITED');
    expect(idx[27]).toBe('line 28');
    expect((await readFile(join(fx.work, 'big.txt'), 'utf8')).split('\n')[27]).toBe('line 28 EDITED');
  });
});

describe('stage by line', { timeout: 60_000 }, () => {
  /** One hunk that replaces two adjacent lines: lines are 2 context, del a, del b, add A, add B, context. */
  async function replacePair() {
    await fx.commit('pair.txt', text(['top', 'alpha', 'bravo', 'bottom']), 'adds pair');
    await fx.write('pair.txt', text(['top', 'ALPHA', 'BRAVO', 'bottom']));
    return (await hunks('pair.txt')).body;
  }
  const idxOf = (h: FileHunks, kind: 'add' | 'del', text: string) =>
    h.hunks[0]?.lines.findIndex((l) => l.kind === kind && l.text === text) ?? -1;

  it('stages one added and one deleted line of a hunk and nothing else', async () => {
    const h = await replacePair();
    const sel = [{ hunk: 0, lines: [idxOf(h, 'del', 'alpha'), idxOf(h, 'add', 'ALPHA')] }];
    expect((await stage({ path: 'pair.txt', selection: sel, digest: h.digest })).status).toBe(200);
    // Lines keep the order of the diff: the deleted block, then the added block.
    expect(await indexOf('pair.txt')).toBe(text(['top', 'bravo', 'ALPHA', 'bottom']));
    expect(await readFile(join(fx.work, 'pair.txt'), 'utf8')).toBe(text(['top', 'ALPHA', 'BRAVO', 'bottom']));
  });

  it('an added line chosen without its deleted line keeps the old line beside it, as an unselected delete stays', async () => {
    const h = await replacePair();
    const sel = [{ hunk: 0, lines: [idxOf(h, 'add', 'ALPHA')] }];
    expect((await stage({ path: 'pair.txt', selection: sel })).status).toBe(200);
    expect(await indexOf('pair.txt')).toBe(text(['top', 'alpha', 'bravo', 'ALPHA', 'bottom']));
  });

  it('a deleted line chosen without its added line removes just that line', async () => {
    const h = await replacePair();
    const sel = [{ hunk: 0, lines: [idxOf(h, 'del', 'bravo')] }];
    expect((await stage({ path: 'pair.txt', selection: sel })).status).toBe(200);
    expect(await indexOf('pair.txt')).toBe(text(['top', 'alpha', 'bottom']));
  });

  it('unstages single lines from a staged change', async () => {
    const h0 = await replacePair();
    expect(h0.hunks).toHaveLength(1);
    sh(fx.work, 'add', 'pair.txt');
    const h = (await hunks('pair.txt', true)).body;
    const sel = [{ hunk: 0, lines: [idxOf(h, 'del', 'bravo'), idxOf(h, 'add', 'BRAVO')] }];
    expect((await stage({ path: 'pair.txt', unstage: true, selection: sel })).status).toBe(200);
    expect(await indexOf('pair.txt')).toBe(text(['top', 'bravo', 'ALPHA', 'bottom']));
  });

  it('parts of two hunks at once keep their line positions right', async () => {
    await twoHunks();
    const h = (await hunks('big.txt')).body;
    // Take only the second hunk's added line; the first hunk (a different size) is skipped.
    const second = h.hunks[1];
    const add = second?.lines.findIndex((l) => l.kind === 'add') ?? -1;
    expect((await stage({ path: 'big.txt', selection: [{ hunk: 1, lines: [add] }] })).status).toBe(200);
    const idx = (await indexOf('big.txt')).split('\n');
    expect(idx[2]).toBe('line 3');
    expect(idx).toContain('line 28 EDITED');
    expect(idx).toContain('line 28'); // its deleted twin was not chosen, so it stays
    // Now the first hunk too, whole: both land in the right places.
    const again = (await hunks('big.txt')).body;
    expect((await stage({ path: 'big.txt', selection: [{ hunk: 0 }], digest: again.digest })).status).toBe(
      200,
    );
    expect((await indexOf('big.txt')).split('\n')[2]).toBe('line 3 EDITED');
  });
});

describe('new files, and what can only go in whole', { timeout: 60_000 }, () => {
  it('stages the first lines of a file that is not tracked yet', async () => {
    await fx.write('fresh.txt', text(['one', 'two', 'three', 'four', 'five']));
    const h = (await hunks('fresh.txt')).body;
    expect(h).toMatchObject({ patchable: true });
    expect(h.hunks).toHaveLength(1);
    const first = h.hunks[0];
    const picked = (first?.lines ?? [])
      .map((l, i) => ({ l, i }))
      .filter(({ l }) => l.kind === 'add' && ['one', 'two'].includes(l.text));
    const sel = [{ hunk: 0, lines: picked.map((p) => p.i) }];
    expect((await stage({ path: 'fresh.txt', selection: sel })).status).toBe(200);
    expect(await indexOf('fresh.txt')).toBe(text(['one', 'two']));
    expect(await readFile(join(fx.work, 'fresh.txt'), 'utf8')).toBe(
      text(['one', 'two', 'three', 'four', 'five']),
    );
    const s = await fx.repos.status(fx.id);
    expect(s.files.find((f) => f.path === 'fresh.txt')).toMatchObject({ staged: 'A', unstaged: 'M' });
  });

  it('a binary file and a deleted file are stage-whole only, and say why', async () => {
    await writeFile(join(fx.work, 'pic.bin'), Buffer.from([0, 1, 2, 3, 0, 255]));
    await fx.commit('gone.txt', 'bye\n', 'adds gone and pic');
    await writeFile(join(fx.work, 'pic.bin'), Buffer.from([0, 9, 9, 9, 0, 255]));
    const bin = await hunks('pic.bin');
    expect(bin.body).toMatchObject({ patchable: false, reason: expect.stringMatching(/binary/i) });
    const refused = await stage({ path: 'pic.bin', selection: [{ hunk: 0 }] });
    expect(refused.status).toBe(409);
    expect(((await refused.json()) as { error: { code: string } }).error.code).toBe('repo.patch_unsupported');

    sh(fx.work, 'rm', '-q', 'gone.txt');
    const del = await hunks('gone.txt', true);
    expect(del.body).toMatchObject({ patchable: false, reason: expect.stringMatching(/delet/i) });
  });

  it('keeps Windows line endings in the index', async () => {
    await fx.write(
      'win.txt',
      'a\r\nb\r\nc\r\nd\r\ne\r\nf\r\ng\r\nh\r\ni\r\nj\r\nk\r\nl\r\nm\r\nn\r\no\r\np\r\nq\r\nr\r\ns\r\nt\r\n',
    );
    sh(fx.work, 'add', 'win.txt');
    sh(fx.work, 'commit', '-q', '-m', 'adds win');
    await fx.write(
      'win.txt',
      'a\r\nB\r\nc\r\nd\r\ne\r\nf\r\ng\r\nh\r\ni\r\nj\r\nk\r\nl\r\nm\r\nn\r\no\r\np\r\nq\r\nr\r\ns\r\nT\r\n',
    );
    const h = (await hunks('win.txt')).body;
    expect(h.hunks).toHaveLength(2);
    expect((await stage({ path: 'win.txt', selection: [{ hunk: 0 }] })).status).toBe(200);
    const idx = await indexOf('win.txt');
    expect(idx).toContain('B\r\n');
    expect(idx).toContain('t\r\n');
    expect(idx).not.toContain('T\r\n');
  });

  it('a hunk at the end of a file with no final newline can go in whole but not by line', async () => {
    await fx.write('noeol.txt', 'a\nb\nc');
    sh(fx.work, 'add', 'noeol.txt');
    sh(fx.work, 'commit', '-q', '-m', 'adds noeol');
    await fx.write('noeol.txt', 'a\nb\nCHANGED');
    const h = (await hunks('noeol.txt')).body;
    expect(h.hunks[0]?.whole_only).toBe(true);
    const line = await stage({ path: 'noeol.txt', selection: [{ hunk: 0, lines: [0] }] });
    expect(line.status).toBe(400);
    expect(((await line.json()) as { error: { code: string } }).error.code).toBe('repo.bad_selection');
    expect((await stage({ path: 'noeol.txt', selection: [{ hunk: 0 }] })).status).toBe(200);
    expect(await indexOf('noeol.txt')).toBe('a\nb\nCHANGED');
  });
});

describe('a selection that no longer matches the file', { timeout: 60_000 }, () => {
  it('stages nothing when the file changed since the hunks were read', async () => {
    await twoHunks();
    const h = (await hunks('big.txt')).body;
    await fx.write('big.txt', text(numbered(30).map((l) => `${l}!`)));
    const res = await stage({ path: 'big.txt', selection: [{ hunk: 0 }], digest: h.digest });
    expect(res.status).toBe(409);
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe('repo.diff_changed');
    expect(sh(fx.work, 'diff', '--cached', '--name-only').trim()).toBe('');
  });

  it('refuses a hunk or a line that is not there, and a line that is only context', async () => {
    await twoHunks();
    const bad = await stage({ path: 'big.txt', selection: [{ hunk: 9 }] });
    expect(bad.status).toBe(400);
    expect(((await bad.json()) as { error: { code: string } }).error.code).toBe('repo.bad_selection');
    const ctx = await stage({ path: 'big.txt', selection: [{ hunk: 0, lines: [0] }] });
    expect(ctx.status).toBe(400);
    expect((await stage({ path: '../outside', selection: [{ hunk: 0 }] })).status).toBe(400);
  });

  it('a file with nothing to stage says so; the whole-file case still goes through plain add', async () => {
    await fx.commit('same.txt', 'x\n', 'adds same');
    const res = await stage({ path: 'same.txt', selection: [{ hunk: 0 }] });
    expect(res.status).toBe(409);
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe('repo.nothing_to_stage');
  });
});
