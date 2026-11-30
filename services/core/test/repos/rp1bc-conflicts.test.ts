/**
 * RP1bc item 3 (Core side): side-by-side conflict resolution. After a merge (or a rebase) stops on conflicts, the
 * conflicting files are listed, each one's parts are read as two sides, and the file is reassembled by code from the
 * person's choices only when Continue is chosen. Real git in temporary folders.
 */
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { ConflictFile, ConflictList } from '@nvx/contracts';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { assembleConflict, parseConflictText } from '../../src/repos/conflicts';
import { type Fixture, fixture, post, sh } from './rp1a-helpers';

let fx: Fixture;
beforeEach(async () => {
  fx = await fixture();
  await fx.add();
});
afterEach(() => fx.cleanup());

const act = (body: unknown) => fx.app().request(`/repos/${fx.id}/actions`, post(body));
const list = async () => (await (await fx.app().request(`/repos/${fx.id}/conflicts`)).json()) as ConflictList;
const file = async (path: string) => {
  const res = await fx.app().request(`/repos/${fx.id}/conflicts/file?path=${encodeURIComponent(path)}`);
  return { status: res.status, body: (await res.json()) as ConflictFile & { error?: { code: string } } };
};
const text = (rel: string) => readFile(join(fx.work, rel), 'utf8');
const unmerged = () => sh(fx.work, 'ls-files', '-u').trim();

const BASE = ['one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'];
const lines = (xs: string[]) => `${xs.join('\n')}\n`;
const edit = (xs: string[], at: Record<number, string>) => xs.map((x, i) => at[i] ?? x);

/** main and `side` both change lines 2 and 8 of a.txt, differently: two conflicting parts. Leaves the merge stopped. */
async function twoPartConflict(style?: 'diff3') {
  if (style) sh(fx.work, 'config', 'merge.conflictStyle', style);
  await fx.commit('a.txt', lines(BASE), 'base');
  sh(fx.work, 'switch', '-q', '-c', 'side');
  await fx.commit('a.txt', lines(edit(BASE, { 1: 'two (side)', 7: 'eight (side)' })), 'side edits');
  sh(fx.work, 'switch', '-q', 'main');
  await fx.commit('a.txt', lines(edit(BASE, { 1: 'two (main)', 7: 'eight (main)' })), 'main edits');
  expect((await act({ op: 'merge', branch: 'side' })).status).toBe(200);
}

describe('listing and reading the conflicts', { timeout: 90_000 }, () => {
  it('lists nothing when nothing is half done', async () => {
    expect(await list()).toMatchObject({ operation: null, files: [] });
  });

  it('lists the files of a merge that stopped, and what each side is called', async () => {
    await twoPartConflict();
    const l = await list();
    expect(l).toMatchObject({ operation: 'merge', mine: 'main', theirs: 'side' });
    expect(l.files).toEqual([{ path: 'a.txt', kind: 'both_changed', text: true, parts: 2, by_hand: false }]);
  });

  it('reads one file as text and parts, each part with the two sides', async () => {
    await twoPartConflict();
    const { status, body } = await file('a.txt');
    expect(status).toBe(200);
    expect(body).toMatchObject({ path: 'a.txt', eol: 'lf', parts: 2, mine: 'main', theirs: 'side' });
    expect(body.digest).toMatch(/^[0-9a-f]{16,}$/);
    const kinds = body.segments.map((s) => s.kind);
    expect(kinds).toEqual(['text', 'conflict', 'text', 'conflict', 'text']);
    const parts = body.segments.filter((s) => s.kind === 'conflict');
    expect(parts[0]).toMatchObject({ index: 0, mine: ['two (main)'], theirs: ['two (side)'], base: null });
    expect(parts[1]).toMatchObject({ index: 1, mine: ['eight (main)'], theirs: ['eight (side)'] });
    // The text between the parts is what both sides kept, without line endings.
    expect(body.segments[0]).toEqual({ kind: 'text', lines: ['one'] });
    // Reading wrote nothing: the folder is still as git left it.
    expect(await text('a.txt')).toContain('<<<<<<< HEAD');
  });

  it('carries what both sides started from when git was set to say so', async () => {
    await twoPartConflict('diff3');
    const { body } = await file('a.txt');
    const parts = body.segments.filter((s) => s.kind === 'conflict');
    expect(parts[0]).toMatchObject({ mine: ['two (main)'], theirs: ['two (side)'], base: ['two'] });
  });

  it('refuses a path that is not one of the conflicts, or not inside the repository', async () => {
    await twoPartConflict();
    expect((await file('README.md')).body.error?.code).toBe('repo.conflict_not_found');
    expect((await file('../outside.txt')).body.error?.code).toBe('repo.bad_path');
  });

  it('names a file git has no conflict markers in as fixed by hand, and still lists it', async () => {
    await twoPartConflict();
    await writeFile(join(fx.work, 'a.txt'), lines(BASE));
    const l = await list();
    expect(l.files).toEqual([{ path: 'a.txt', kind: 'both_changed', text: true, parts: 0, by_hand: true }]);
  });
});

describe('Continue reassembles the file by code and completes the merge', { timeout: 90_000 }, () => {
  it('writes nothing until Continue: choices alone change nothing on disk', async () => {
    await twoPartConflict();
    const before = await text('a.txt');
    await file('a.txt');
    await list();
    expect(await text('a.txt')).toBe(before);
    expect(unmerged()).not.toBe('');
  });

  it('keeps mine for one part and theirs for the other, stages the file and makes the merge commit', async () => {
    await twoPartConflict();
    const { body } = await file('a.txt');
    const res = await act({
      op: 'merge_continue',
      resolutions: [
        {
          path: 'a.txt',
          digest: body.digest,
          parts: [
            { part: 0, take: 'mine' },
            { part: 1, take: 'theirs' },
          ],
        },
      ],
    });
    expect(res.status).toBe(200);
    expect(await text('a.txt')).toBe(lines(edit(BASE, { 1: 'two (main)', 7: 'eight (side)' })));
    expect((await fx.repos.status(fx.id)).operation).toBeNull();
    expect(unmerged()).toBe('');
    // A merge commit with two parents; the work tree is clean.
    expect(sh(fx.work, 'rev-list', '--parents', '-n', '1', 'HEAD').trim().split(' ')).toHaveLength(3);
    expect(sh(fx.work, 'status', '--porcelain').trim()).toBe('');
    expect(sh(fx.work, 'log', '-1', '--format=%s').trim()).toMatch(/^Merge branch 'side'/);
  });

  it('keeps both (mine first) and takes the person’s own text for a part', async () => {
    await twoPartConflict();
    const { body } = await file('a.txt');
    await act({
      op: 'merge_continue',
      resolutions: [
        {
          path: 'a.txt',
          digest: body.digest,
          parts: [
            { part: 0, take: 'both' },
            { part: 1, take: 'edit', text: 'eight (by hand)\nand one more' },
          ],
        },
      ],
    });
    expect(await text('a.txt')).toBe(
      lines([
        'one',
        'two (main)',
        'two (side)',
        'three',
        'four',
        'five',
        'six',
        'seven',
        'eight (by hand)',
        'and one more',
        'nine',
        'ten',
      ]),
    );
  });

  it('refuses while a part is undecided, writing and staging nothing', async () => {
    await twoPartConflict();
    const { body } = await file('a.txt');
    const before = await text('a.txt');
    const res = await act({
      op: 'merge_continue',
      resolutions: [{ path: 'a.txt', digest: body.digest, parts: [{ part: 0, take: 'mine' }] }],
    });
    expect(res.status).toBe(409);
    expect(((await res.json()) as { error: { code: string; detail?: string } }).error).toMatchObject({
      code: 'repo.conflict_undecided',
    });
    expect(await text('a.txt')).toBe(before);
    expect(unmerged()).not.toBe('');
    expect((await fx.repos.status(fx.id)).operation).toBe('merge');
  });

  it('refuses when a conflicting file was left out, naming it', async () => {
    await twoPartConflict();
    await fx.write('b.txt', 'x\n');
    sh(fx.work, 'add', 'b.txt');
    const res = await act({ op: 'merge_continue', resolutions: [] });
    expect(res.status).toBe(409);
    const e = ((await res.json()) as { error: { code: string; detail?: string } }).error;
    expect(e.code).toBe('repo.conflicts_open');
    expect(e.detail).toContain('a.txt');
    expect(unmerged()).not.toBe('');
  });

  it('refuses a file that changed since it was read, writing nothing', async () => {
    await twoPartConflict();
    const { body } = await file('a.txt');
    // Someone fixes one part by hand in an editor after the file was read.
    const cur = await text('a.txt');
    await writeFile(join(fx.work, 'a.txt'), cur.replace('two (main)', 'two (edited elsewhere)'));
    const res = await act({
      op: 'merge_continue',
      resolutions: [
        {
          path: 'a.txt',
          digest: body.digest,
          parts: [
            { part: 0, take: 'mine' },
            { part: 1, take: 'mine' },
          ],
        },
      ],
    });
    expect(res.status).toBe(409);
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe('repo.conflict_changed');
    expect(await text('a.txt')).toContain('two (edited elsewhere)');
    expect(unmerged()).not.toBe('');
  });

  it('keeps the file’s own line endings: CRLF stays CRLF, even for text typed in', async () => {
    const crlf = (xs: string[]) => xs.join('\r\n');
    await fx.commit('w.txt', `${crlf(['a', 'b', 'c'])}\r\n`, 'base');
    sh(fx.work, 'switch', '-q', '-c', 'side');
    await fx.commit('w.txt', `${crlf(['a', 'b side', 'c'])}\r\n`, 'side');
    sh(fx.work, 'switch', '-q', 'main');
    await fx.commit('w.txt', `${crlf(['a', 'b main', 'c'])}\r\n`, 'main');
    await act({ op: 'merge', branch: 'side' });
    const { body } = await file('w.txt');
    expect(body.eol).toBe('crlf');
    // Lines come back without their endings.
    expect(body.segments.find((s) => s.kind === 'conflict')).toMatchObject({
      mine: ['b main'],
      theirs: ['b side'],
    });
    await act({
      op: 'merge_continue',
      resolutions: [
        {
          path: 'w.txt',
          digest: body.digest,
          parts: [{ part: 0, take: 'edit', text: 'b one\nb two' }],
        },
      ],
    });
    expect(await text('w.txt')).toBe(`${crlf(['a', 'b one', 'b two', 'c'])}\r\n`);
  });

  it('chooses a whole side for a file, the only way for a binary one', async () => {
    const bin = (b: number) => Buffer.from([0, 1, 2, b, 0, 255]);
    await writeFile(join(fx.work, 'img.bin'), bin(1));
    sh(fx.work, 'add', '.');
    sh(fx.work, 'commit', '-q', '-m', 'bin base');
    sh(fx.work, 'switch', '-q', '-c', 'side');
    await writeFile(join(fx.work, 'img.bin'), bin(2));
    sh(fx.work, 'commit', '-q', '-a', '-m', 'bin side');
    sh(fx.work, 'switch', '-q', 'main');
    await writeFile(join(fx.work, 'img.bin'), bin(3));
    sh(fx.work, 'commit', '-q', '-a', '-m', 'bin main');
    await act({ op: 'merge', branch: 'side' });
    const l = await list();
    expect(l.files).toEqual([
      { path: 'img.bin', kind: 'both_changed', text: false, parts: null, by_hand: false },
    ]);
    expect((await file('img.bin')).body.error?.code).toBe('repo.conflict_not_text');
    const res = await act({ op: 'merge_continue', resolutions: [{ path: 'img.bin', whole: 'theirs' }] });
    expect(res.status).toBe(200);
    expect(Buffer.compare(await readFile(join(fx.work, 'img.bin')), bin(2))).toBe(0);
    expect((await fx.repos.status(fx.id)).operation).toBeNull();
  });

  it('handles a file deleted on one side: keep it, or let it go', async () => {
    await fx.commit('keep.txt', 'v1\n', 'base');
    await fx.commit('drop.txt', 'v1\n', 'base 2');
    sh(fx.work, 'switch', '-q', '-c', 'side');
    sh(fx.work, 'rm', '-q', 'keep.txt', 'drop.txt');
    sh(fx.work, 'commit', '-q', '-m', 'side deletes both');
    sh(fx.work, 'switch', '-q', 'main');
    await fx.commit('keep.txt', 'v2\n', 'main edits keep');
    await fx.commit('drop.txt', 'v2\n', 'main edits drop');
    await act({ op: 'merge', branch: 'side' });
    const l = await list();
    expect(l.files.map((f) => [f.path, f.kind, f.text])).toEqual([
      ['drop.txt', 'deleted_by_theirs', false],
      ['keep.txt', 'deleted_by_theirs', false],
    ]);
    const res = await act({
      op: 'merge_continue',
      resolutions: [
        { path: 'keep.txt', whole: 'mine' },
        { path: 'drop.txt', whole: 'theirs' },
      ],
    });
    expect(res.status).toBe(200);
    expect(await text('keep.txt')).toBe('v2\n');
    expect(sh(fx.work, 'ls-files').split('\n')).not.toContain('drop.txt');
  });

  it('keeps the folder’s copy when it was fixed by hand', async () => {
    await twoPartConflict();
    await writeFile(join(fx.work, 'a.txt'), lines(edit(BASE, { 1: 'two (mine)', 7: 'eight (theirs)' })));
    const res = await act({ op: 'merge_continue', resolutions: [{ path: 'a.txt', whole: 'folder' }] });
    expect(res.status).toBe(200);
    expect(await text('a.txt')).toBe(lines(edit(BASE, { 1: 'two (mine)', 7: 'eight (theirs)' })));
    expect(unmerged()).toBe('');
  });

  it('also resolves the conflicts of changes brought back from a stash, which end with the files staged and no commit', async () => {
    await fx.commit('a.txt', lines(BASE), 'base');
    await fx.write('a.txt', lines(edit(BASE, { 1: 'two (stashed)' })));
    sh(fx.work, 'stash', 'push', '-q');
    await fx.commit('a.txt', lines(edit(BASE, { 1: 'two (committed)' })), 'main moves');
    expect(() => sh(fx.work, 'stash', 'pop')).toThrow();
    const l = await list();
    expect(l.operation).toBeNull();
    expect(l.files).toMatchObject([{ path: 'a.txt', kind: 'both_changed', text: true, parts: 1 }]);
    const { body } = await file('a.txt');
    const head = sh(fx.work, 'rev-parse', 'HEAD');
    const res = await act({
      op: 'merge_continue',
      resolutions: [{ path: 'a.txt', digest: body.digest, parts: [{ part: 0, take: 'theirs' }] }],
    });
    expect(res.status).toBe(200);
    expect(await text('a.txt')).toBe(lines(edit(BASE, { 1: 'two (stashed)' })));
    expect(unmerged()).toBe('');
    // No commit was made: the person commits when ready.
    expect(sh(fx.work, 'rev-parse', 'HEAD')).toBe(head);
  });

  it('says there is nothing to continue when nothing is half done', async () => {
    const res = await act({ op: 'merge_continue', resolutions: [] });
    expect(res.status).toBe(409);
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe('repo.no_conflicts');
  });

  it('can still be aborted instead, as before', async () => {
    await twoPartConflict();
    expect((await act({ op: 'merge_abort' })).status).toBe(200);
    expect((await fx.repos.status(fx.id)).operation).toBeNull();
  });

  it('aborts a stopped rebase or cherry-pick the same way, putting the branch back', async () => {
    await fx.commit('a.txt', lines(BASE), 'base');
    sh(fx.work, 'switch', '-q', '-c', 'feature');
    await fx.commit('a.txt', lines(edit(BASE, { 1: 'two (feature)' })), 'feature edits');
    sh(fx.work, 'switch', '-q', 'main');
    await fx.commit('a.txt', lines(edit(BASE, { 1: 'two (main)' })), 'main edits');
    const feature = sh(fx.work, 'rev-parse', 'feature').trim();
    sh(fx.work, 'switch', '-q', 'feature');
    expect(() => sh(fx.work, 'rebase', 'main')).toThrow();
    expect((await fx.repos.status(fx.id)).operation).toBe('rebase');
    const res = await act({ op: 'merge_abort' });
    expect(res.status).toBe(200);
    expect(((await res.json()) as { output: string }).output).toMatch(/rebase was aborted/);
    expect((await fx.repos.status(fx.id)).operation).toBeNull();
    expect(sh(fx.work, 'rev-parse', 'feature').trim()).toBe(feature);
    // A cherry-pick that conflicts, then abort.
    sh(fx.work, 'switch', '-q', 'main');
    expect(() => sh(fx.work, 'cherry-pick', feature)).toThrow();
    expect((await fx.repos.status(fx.id)).operation).toBe('cherry-pick');
    expect((await act({ op: 'merge_abort' })).status).toBe(200);
    expect((await fx.repos.status(fx.id)).operation).toBeNull();
  });
});

describe('a rebase stopped half way', { timeout: 90_000 }, () => {
  it('shows the conflicts with your commit as mine, and Continue goes on to the next one', async () => {
    await fx.commit('a.txt', lines(BASE), 'base');
    sh(fx.work, 'switch', '-q', '-c', 'feature');
    await fx.commit('a.txt', lines(edit(BASE, { 1: 'two (feature)' })), 'feature edits two');
    await fx.commit(
      'a.txt',
      lines(edit(BASE, { 1: 'two (feature)', 7: 'eight (feature)' })),
      'feature edits eight',
    );
    sh(fx.work, 'switch', '-q', 'main');
    await fx.commit('a.txt', lines(edit(BASE, { 1: 'two (main)', 7: 'eight (main)' })), 'main edits');
    sh(fx.work, 'switch', '-q', 'feature');
    // The rebase stops on the first of the two commits.
    expect(() => sh(fx.work, 'rebase', 'main')).toThrow();
    const l = await list();
    expect(l.operation).toBe('rebase');
    expect(l.mine).toContain('feature edits two');
    expect(l.theirs).toBe('main');
    expect(l.files).toEqual([{ path: 'a.txt', kind: 'both_changed', text: true, parts: 1, by_hand: false }]);
    const { body } = await file('a.txt');
    // "Mine" is the commit being replayed (the feature branch's), "theirs" what it is replayed onto.
    expect(body.segments.find((s) => s.kind === 'conflict')).toMatchObject({
      mine: ['two (feature)'],
      theirs: ['two (main)'],
    });
    const first = await act({
      op: 'merge_continue',
      resolutions: [{ path: 'a.txt', digest: body.digest, parts: [{ part: 0, take: 'mine' }] }],
    });
    expect(first.status).toBe(200);
    // The second commit conflicts too: the answer says so and the rebase is still going.
    const out = (await first.json()) as { conflicts?: string[] };
    expect(out.conflicts).toEqual(['a.txt']);
    expect((await fx.repos.status(fx.id)).operation).toBe('rebase');
    const next = await file('a.txt');
    const second = await act({
      op: 'merge_continue',
      resolutions: [{ path: 'a.txt', digest: next.body.digest, parts: [{ part: 0, take: 'mine' }] }],
    });
    expect(second.status).toBe(200);
    expect((await fx.repos.status(fx.id)).operation).toBeNull();
    expect((await fx.repos.status(fx.id)).branch).toBe('feature');
    expect(await text('a.txt')).toBe(lines(edit(BASE, { 1: 'two (feature)', 7: 'eight (feature)' })));
    expect(sh(fx.work, 'log', '--format=%s', '-3').trim().split('\n')).toEqual([
      'feature edits eight',
      'feature edits two',
      'main edits',
    ]);
  });
});

describe('parsing and assembling, without git', () => {
  const marked = (mine: string, theirs: string, base?: string) =>
    `before\n<<<<<<< HEAD\n${mine}${base !== undefined ? `||||||| base\n${base}` : ''}=======\n${theirs}>>>>>>> other\nafter\n`;

  it('splits text and conflict parts and keeps every byte of the lines', () => {
    const p = parseConflictText(marked('m1\nm2\n', 't1\n'), true);
    expect(p.parts).toBe(1);
    const a = assembleConflict(p, [{ part: 0, take: 'both' }]);
    expect(a).toBe('before\nm1\nm2\nt1\nafter\n');
    expect(assembleConflict(p, [{ part: 0, take: 'theirs' }])).toBe('before\nt1\nafter\n');
  });

  it('reads longer markers (a file that uses `=======` itself)', () => {
    const t = '<<<<<<<<< HEAD\nm\n=========\nt\n>>>>>>>>> other\n';
    const p = parseConflictText(t, true);
    expect(p.parts).toBe(1);
    expect(assembleConflict(p, [{ part: 0, take: 'mine' }])).toBe('m\n');
  });

  it('leaves marker-like text that does not close as plain text', () => {
    const t = 'a\n<<<<<<< HEAD\nm\nno end\n';
    const p = parseConflictText(t, true);
    expect(p.parts).toBe(0);
    expect(assembleConflict(p, [])).toBe(t);
  });

  it('keeps a byte order mark', () => {
    const bom = String.fromCharCode(0xfeff);
    const p = parseConflictText(`${bom}<<<<<<< HEAD\nm\n=======\nt\n>>>>>>> other`, true);
    expect(assembleConflict(p, [{ part: 0, take: 'both' }])).toBe(`${bom}m\nt\n`);
  });

  it('puts a line ending between two sides when the first lacks one', () => {
    // Hand-made, as git always ends a side with a line ending: the join must not run the two lines together.
    const p = parseConflictText('<<<<<<< HEAD\nm\n=======\nt\n>>>>>>> other\n', true);
    const seg = p.segments[0];
    if (seg?.kind === 'conflict') seg.ours = ['m'];
    expect(assembleConflict(p, [{ part: 0, take: 'both' }])).toBe('m\nt\n');
  });

  it('turns mine and theirs round when mine is the second side (a rebase)', () => {
    const p = parseConflictText(marked('upstream\n', 'replayed\n'), false);
    expect(assembleConflict(p, [{ part: 0, take: 'mine' }])).toBe('before\nreplayed\nafter\n');
  });

  it('names the undecided parts', () => {
    const p = parseConflictText(marked('m\n', 't\n'), true);
    expect(() => assembleConflict(p, [])).toThrow(/Choose/);
  });
});
