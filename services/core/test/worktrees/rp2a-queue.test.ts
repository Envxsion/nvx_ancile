/**
 * RP2a item 9: the merge queue. Finished runs merge one at a time; each takes the target's newest head into
 * its own worktree first, runs its checks again (through the gate), merges, and the checks run once more on the
 * merged result. Conflicts that are only both sides adding lines are joined by code and shown for a yes;
 * every other conflict stops the queue and is left for the side-by-side resolver; nothing is resolved silently.
 * Real git in temporary folders.
 */
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { joinAppends } from '../../src/worktrees/join';
import { type Fixture, fixture, sh } from './helpers';

let fx: Fixture;
let ran: { command: string; cwd: string }[] = [];
let failWhen: (c: { command: string; cwd: string }) => boolean = () => false;

async function start(
  files: Record<string, string> = {},
  config: Record<string, unknown> = { checks: ['npm test'] },
) {
  ran = [];
  failWhen = () => false;
  fx = await fixture({
    deps: {
      runCommand: async (c) => {
        ran.push(c);
        return failWhen(c) ? { code: 1, output: 'FAIL: 1 test failed' } : { code: 0, output: 'ok' };
      },
    },
  });
  for (const [f, t] of Object.entries(files)) await fx.commit(f, t, `add ${f}`);
  await fx.commit('.ancile/worktree.json', JSON.stringify(config), 'list');
}
afterEach(() => fx?.cleanup());

const run = async (id: string, work: (folder: string) => Promise<void>) => {
  fx.runs.set(id, 'live');
  const got = await fx.service.acquire({
    runId: id,
    engine: 'builtin',
    model: null,
    projectDir: fx.work,
    slug: id,
    parallel: true,
  });
  await work(got.folder);
  fx.runs.set(id, 'completed');
  await fx.service.card(got.worktree_id as string);
  return got;
};
const queue = (id: string | null) => fx.service.act(id as string, { op: 'queue' });
const confirm = (id: string | null) => fx.service.act(id as string, { op: 'confirm' });

describe('joining what two sides only added', () => {
  const base = 'export const a = 1;\n';
  const mk = (ours: string, theirs: string, b = base) =>
    `<<<<<<< HEAD\n${ours}||||||| base\n${b}=======\n${theirs}>>>>>>> branch\n`;

  it('both sides added lines after the same base: both kept, ours first', () => {
    const j = joinAppends(
      `top\n${mk(`${base}export const b = 2;\n`, `${base}export const c = 3;\n`)}bottom\n`,
    );
    expect(j).toEqual({
      text: 'top\nexport const a = 1;\nexport const b = 2;\nexport const c = 3;\nbottom\n',
      hunks: 1,
    });
  });
  it('both sides added at the end of an empty base', () => {
    expect(joinAppends(mk('x\n', 'y\n', ''))?.text).toBe('x\ny\n');
  });
  it('the same import added by both is kept once', () => {
    const j = joinAppends(
      mk(
        `${base}import a from 'a';\nimport b from 'b';\n`,
        `${base}import a from 'a';\nimport c from 'c';\n`,
      ),
    );
    expect(j?.text).toBe(`${base}import a from 'a';\nimport b from 'b';\nimport c from 'c';\n`);
  });
  it('a changed or removed line on either side is not joined, and neither is a part with no base', () => {
    expect(joinAppends(mk('export const a = 9;\n', `${base}export const c = 3;\n`))).toBeNull();
    expect(joinAppends(mk('', `${base}export const c = 3;\n`))).toBeNull();
    expect(joinAppends('<<<<<<< HEAD\nx\n=======\ny\n>>>>>>> b\n')).toBeNull();
    expect(joinAppends('no markers here\n')).toBeNull();
  });
  it('one part that is not an addition makes the whole file not joinable; line endings are kept', () => {
    const ok = mk(`${base}x\n`, `${base}y\n`);
    const bad = mk('changed\n', `${base}y\n`);
    expect(joinAppends(`${ok}middle\n${bad}`)).toBeNull();
    expect(joinAppends(ok.replace(/\n/g, '\r\n'))?.text).toBe(`${base}x\ny\n`.replace(/\n/g, '\r\n'));
  });
});

describe('the queue', { timeout: 120_000 }, () => {
  it('runs merge one at a time; each takes the new head and runs its checks before and after', async () => {
    await start();
    const a = await run('run_alpha1', (f) => writeFile(join(f, 'one.txt'), '1\n'));
    const b = await run('run_bravo2', (f) => writeFile(join(f, 'two.txt'), '2\n'));
    const c = await run('run_charl3', (f) => writeFile(join(f, 'three.txt'), '3\n'));

    const first = await queue(a.worktree_id);
    expect(first.card.queue).toMatchObject({ state: 'merged' });
    expect(first.card.status).toBe('merged');
    expect(await fx.read('one.txt')).toBe('1\n');

    await queue(b.worktree_id);
    await queue(c.worktree_id);
    expect(await fx.read('two.txt')).toBe('2\n');
    expect(await fx.read('three.txt')).toBe('3\n');
    // Each branch took the head that the one before it made, before it merged: no merge of a stale base.
    const tipOf = async (id: string | null) => (await fx.service.card(id as string)).branch as string;
    expect(
      sh(
        fx.work,
        'merge-base',
        '--is-ancestor',
        await tipOf(a.worktree_id),
        await tipOf(b.worktree_id),
      ).trim(),
    ).toBe('');
    expect(
      sh(
        fx.work,
        'merge-base',
        '--is-ancestor',
        await tipOf(b.worktree_id),
        await tipOf(c.worktree_id),
      ).trim(),
    ).toBe('');
    // Checks: in the run's own folder, then on the merged project folder, for each run in order.
    expect(ran.map((r) => (r.cwd === fx.work ? 'merged' : 'own'))).toEqual([
      'own',
      'merged',
      'own',
      'merged',
      'own',
      'merged',
    ]);
    expect(ran.every((r) => r.command === 'npm test')).toBe(true);
    // Nothing was rewritten: the history is merges, and the runs' own commits are still there.
    expect(sh(fx.work, 'log', '--oneline').split('\n').length).toBeGreaterThan(6);
  });

  it('both sides added to the end of one list: joined by code, shown, and only merged after a yes', async () => {
    await start({ 'index.ts': 'export const a = 1;\n' });
    const a = await run('run_alpha1', (f) =>
      writeFile(join(f, 'index.ts'), 'export const a = 1;\nexport const b = 2;\n'),
    );
    const b = await run('run_bravo2', (f) =>
      writeFile(join(f, 'index.ts'), 'export const a = 1;\nexport const c = 3;\n'),
    );
    await queue(a.worktree_id);
    const before = sh(fx.work, 'rev-parse', 'HEAD');
    const second = await queue(b.worktree_id);
    expect(second.card.queue).toMatchObject({
      state: 'needs_confirm',
      joins: [expect.objectContaining({ path: 'index.ts', hunks: 1 })],
    });
    expect(second.card.offers).toContain('confirm');
    // Nothing moved, and the run's folder is clean (the trial merge was taken back).
    expect(sh(fx.work, 'rev-parse', 'HEAD')).toBe(before);
    expect(sh(b.folder, 'status', '--porcelain').trim()).toBe('');
    expect(await fx.read('index.ts')).not.toContain('const c');

    const done = await confirm(b.worktree_id);
    expect(done.card.queue?.state).toBe('merged');
    expect(await fx.read('index.ts')).toBe('export const a = 1;\nexport const b = 2;\nexport const c = 3;\n');
    expect(sh(fx.work, 'log', '--format=%B', '-n', '5')).toMatch(/Join both sides' additions \(index\.ts\)/);
  });

  it('any other conflict stops the queue for the side-by-side resolver, and nothing is resolved for it', async () => {
    await start();
    const a = await run('run_alpha1', (f) =>
      writeFile(join(f, 'a.txt'), 'alpha edits one\ntwo\nthree\nfour\nfive\nsix\nseven\n'),
    );
    const b = await run('run_bravo2', (f) =>
      writeFile(join(f, 'a.txt'), 'bravo edits one\ntwo\nthree\nfour\nfive\nsix\nseven\n'),
    );
    const c = await run('run_charl3', (f) => writeFile(join(f, 'c.txt'), 'c\n'));
    await queue(a.worktree_id);
    const head = sh(fx.work, 'rev-parse', 'HEAD');
    const stopped = await queue(b.worktree_id);
    expect(stopped.card.queue).toMatchObject({ state: 'needs_resolution', conflicts: ['a.txt'] });
    expect(stopped.card.queue?.note).toMatch(/a\.txt conflicts with main/);
    expect(sh(fx.work, 'rev-parse', 'HEAD')).toBe(head);
    expect(sh(fx.work, 'status', '--porcelain').trim()).toBe('');
    expect(sh(b.folder, 'status', '--porcelain').trim()).toBe('');
    // The one behind it waits its turn; it does not jump the line.
    const behind = await queue(c.worktree_id);
    expect(behind.card.queue?.state).toBe('waiting');
    expect(await readFile(join(fx.work, 'a.txt'), 'utf8')).toContain('alpha edits');
  });

  it('a failing check stops that run with the end of its output; the merge does not happen', async () => {
    await start();
    failWhen = (c) => c.cwd !== fx.work;
    const a = await run('run_alpha1', (f) => writeFile(join(f, 'one.txt'), '1\n'));
    const res = await queue(a.worktree_id);
    expect(res.card.queue).toMatchObject({
      state: 'checks_failed',
      output_tail: expect.stringContaining('1 test failed'),
    });
    expect(res.card.status).not.toBe('merged');
    await expect(readFile(join(fx.work, 'one.txt'), 'utf8')).rejects.toThrow();
    // Fixed, and queued again: it goes through.
    failWhen = () => false;
    expect((await queue(a.worktree_id)).card.queue?.state).toBe('merged');
  });

  it('a check the gate asks about waits for a yes, then runs; a refusal stands', async () => {
    await start();
    const a = await run('run_alpha1', (f) => writeFile(join(f, 'one.txt'), '1\n'));
    fx.gateAnswer = { outcome: 'ask' };
    const res = await queue(a.worktree_id);
    expect(res.card.queue).toMatchObject({ state: 'needs_confirm', approval: 'npm test' });
    expect(ran).toEqual([]);
    expect((await confirm(a.worktree_id)).card.queue?.state).toBe('merged');
    expect(ran.length).toBe(2);

    const b = await run('run_bravo2', (f) => writeFile(join(f, 'two.txt'), '2\n'));
    fx.gateAnswer = { outcome: 'deny', reason: 'That command is blocked.' };
    const denied = await queue(b.worktree_id);
    expect(denied.card.queue).toMatchObject({ state: 'checks_failed', note: 'That command is blocked.' });
  });

  it('checks that fail on the merged result are said, with the merge kept; a yes lets the line move on', async () => {
    await start();
    failWhen = (c) => c.cwd === fx.work;
    const a = await run('run_alpha1', (f) => writeFile(join(f, 'one.txt'), '1\n'));
    const b = await run('run_bravo2', (f) => writeFile(join(f, 'two.txt'), '2\n'));
    const first = await queue(a.worktree_id);
    expect(first.card.queue).toMatchObject({
      state: 'merged_checks_failed',
      output_tail: expect.stringContaining('FAIL'),
    });
    expect(await fx.read('one.txt')).toBe('1\n');
    // The line is held while the target is broken.
    expect((await queue(b.worktree_id)).card.queue?.state).toBe('waiting');
    failWhen = () => false;
    await confirm(a.worktree_id);
    expect(await fx.read('two.txt')).toBe('2\n');
  });

  it('with no checks named, the ones the run ran itself are used', async () => {
    await start({}, {});
    const f2 = fx;
    await f2.cleanup();
    ran = [];
    fx = await fixture({
      deps: {
        ranChecks: async () => ['pnpm test'],
        runCommand: async (c) => (ran.push(c), { code: 0, output: '' }),
      },
    });
    await fx.commit('.ancile/worktree.json', '{}', 'list');
    const a = await run('run_alpha1', (f) => writeFile(join(f, 'one.txt'), '1\n'));
    await queue(a.worktree_id);
    expect(ran.map((r) => r.command)).toEqual(['pnpm test', 'pnpm test']);
  });
});
