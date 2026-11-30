/**
 * RP2a items 1 and 2: when a run gets its own worktree, and how it is made ready (the checked-in list, links,
 * the setup command through the gate). Real git in temporary folders.
 */
import { lstat, mkdir, readdir, readFile, stat, writeFile } from 'node:fs/promises';
import { join, relative, sep } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { type Fixture, fixture, sh } from './helpers';

let fx: Fixture;
beforeEach(async () => {
  fx = await fixture();
});
afterEach(() => fx.cleanup());

const req = (runId: string, extra: Record<string, unknown> = {}) => ({
  runId,
  engine: 'builtin',
  model: 'anthropic/claude-test',
  projectDir: fx.work,
  slug: 'Fix the login page!',
  ...extra,
});

describe('when a run gets its own worktree', { timeout: 60_000 }, () => {
  it('a single run with the folder to itself works in place, as before', async () => {
    fx.runs.set('run_alpha1', 'live');
    const a = await fx.service.acquire(req('run_alpha1'));
    expect(a).toMatchObject({ mode: 'in_place', folder: fx.work, worktree_id: null });
    expect(sh(fx.work, 'worktree', 'list', '--porcelain').match(/^worktree /gm)).toHaveLength(1);
    expect(sh(fx.work, 'branch', '--list', 'ancile/*').trim()).toBe('');
  });

  it('two runs at once: the second gets a branch and a worktree under the data folder, and neither sees the other', async () => {
    fx.runs.set('run_alpha1', 'live');
    fx.runs.set('run_bravo2', 'live');
    const first = await fx.service.acquire(req('run_alpha1'));
    const second = await fx.service.acquire(req('run_bravo2', { engine: 'claude-code' }));
    expect(first.mode).toBe('in_place');
    expect(second.mode).toBe('worktree');
    // Never inside the project folder; always inside NVX Ancile's data folder.
    expect(relative(fx.work, second.folder).startsWith('..')).toBe(true);
    expect(relative(fx.data, second.folder).startsWith('..')).toBe(false);
    expect(sh(fx.work, 'branch', '--list', '--format=%(refname:short)', 'ancile/*').trim()).toBe(
      'ancile/bravo2-fix-the-login-page',
    );
    expect(sh(second.folder, 'rev-parse', '--abbrev-ref', 'HEAD').trim()).toBe(
      'ancile/bravo2-fix-the-login-page',
    );

    // The first run writes in the project folder; the second in its own. Neither sees the other's edit.
    await writeFile(join(first.folder, 'a.txt'), 'first run was here\n');
    await writeFile(join(second.folder, 'a.txt'), 'second run was here\n');
    await writeFile(join(second.folder, 'only-second.txt'), 'x\n');
    expect(await readFile(join(first.folder, 'a.txt'), 'utf8')).toBe('first run was here\n');
    expect(await readFile(join(second.folder, 'a.txt'), 'utf8')).toBe('second run was here\n');
    await expect(stat(join(fx.work, 'only-second.txt'))).rejects.toThrow();
  });

  it('a third run does not wait for the first two: it gets its own as well', async () => {
    for (const id of ['run_alpha1', 'run_bravo2', 'run_charl3']) fx.runs.set(id, 'live');
    const folders = [];
    for (const id of ['run_alpha1', 'run_bravo2', 'run_charl3'])
      folders.push(await fx.service.acquire(req(id)));
    expect(folders.map((f) => f.mode)).toEqual(['in_place', 'worktree', 'worktree']);
    expect(new Set(folders.map((f) => f.folder)).size).toBe(3);
  });

  it('a run the person starts as parallel gets one even when the folder is free', async () => {
    fx.runs.set('run_alpha1', 'live');
    const a = await fx.service.acquire(req('run_alpha1', { parallel: true }));
    expect(a.mode).toBe('worktree');
    expect(sh(a.folder, 'rev-parse', 'HEAD').trim()).toBe(sh(fx.work, 'rev-parse', 'HEAD').trim());
  });

  it('a run that ended no longer holds the folder', async () => {
    fx.runs.set('run_alpha1', 'live');
    await fx.service.acquire(req('run_alpha1'));
    fx.runs.set('run_alpha1', 'completed');
    fx.runs.set('run_bravo2', 'live');
    expect((await fx.service.acquire(req('run_bravo2'))).mode).toBe('in_place');
  });

  it('asking again for the same run (a retry) gives the same folder, not a second worktree', async () => {
    fx.runs.set('run_alpha1', 'live');
    fx.runs.set('run_bravo2', 'live');
    await fx.service.acquire(req('run_alpha1'));
    const one = await fx.service.acquire(req('run_bravo2'));
    const two = await fx.service.acquire(req('run_bravo2'));
    expect(two.folder).toBe(one.folder);
    expect(sh(fx.work, 'branch', '--list', 'ancile/*').trim().split('\n')).toHaveLength(1);
  });

  it('a project folder inside the repository gets the same place inside the worktree, and the record says where', async () => {
    await fx.write('packages/api/src/x.txt', 'x\n');
    sh(fx.work, 'add', '-A');
    sh(fx.work, 'commit', '-q', '-m', 'api');
    fx.runs.set('run_alpha1', 'live');
    fx.runs.set('run_bravo2', 'live');
    const sub = join(fx.work, 'packages', 'api');
    await fx.service.acquire({ ...req('run_alpha1'), projectDir: sub });
    const b = await fx.service.acquire({ ...req('run_bravo2'), projectDir: sub });
    expect(b.mode).toBe('worktree');
    expect(b.folder.split(sep).slice(-2)).toEqual(['packages', 'api']);
    const card = await fx.service.card(b.worktree_id as string);
    expect(card.rel).toBe('packages/api');
  });

  it('a project with no first commit falls back to a copy, and says so', async () => {
    const { mkdtemp } = await import('node:fs/promises');
    const { execFileSync } = await import('node:child_process');
    const fresh = await mkdtemp(join(fx.root, 'fresh-'));
    execFileSync('git', ['init', '-q', '-b', 'main', fresh]);
    await writeFile(join(fresh, 'x.txt'), 'x\n');
    fx.runs.set('run_alpha1', 'live');
    fx.runs.set('run_bravo2', 'live');
    await fx.service.acquire({ ...req('run_alpha1'), projectDir: fresh });
    const b = await fx.service.acquire({ ...req('run_bravo2'), projectDir: fresh });
    expect(b.mode).toBe('snapshot');
  });
});

describe('ready to work', { timeout: 60_000 }, () => {
  const config = (c: unknown) => fx.commit('.ancile/worktree.json', JSON.stringify(c), 'worktree list');

  it('copies the listed ignored files and links the listed folders, so nothing big is copied', async () => {
    await config({ copy: ['.env.local'], link: ['node_modules'] });
    await fx.write('.env.local', 'PORT=1\n');
    await fx.write('node_modules/dep/index.js', 'module.exports = 1;\n');
    fx.runs.set('run_alpha1', 'live');
    fx.runs.set('run_bravo2', 'live');
    await fx.service.acquire(req('run_alpha1'));
    const b = await fx.service.acquire(req('run_bravo2'));

    // The ignored file came across as a copy.
    expect(await readFile(join(b.folder, '.env.local'), 'utf8')).toBe('PORT=1\n');
    expect((await lstat(join(b.folder, '.env.local'))).isSymbolicLink()).toBe(false);
    // The folder is a link (a junction on Windows), and what is inside it is the project's own.
    expect((await lstat(join(b.folder, 'node_modules'))).isSymbolicLink()).toBe(true);
    expect(await readFile(join(b.folder, 'node_modules', 'dep', 'index.js'), 'utf8')).toContain('exports');
    const card = await fx.service.card(b.worktree_id as string);
    expect(card.notes.join(' ')).toMatch(/Copied \.env\.local/);
    expect(card.notes.join(' ')).toMatch(/Linked node_modules/);
  });

  it('dependency folders are linked even when the list is missing', async () => {
    await fx.write('node_modules/dep/index.js', 'x\n');
    fx.runs.set('run_alpha1', 'live');
    fx.runs.set('run_bravo2', 'live');
    await fx.service.acquire(req('run_alpha1'));
    const b = await fx.service.acquire(req('run_bravo2'));
    expect((await lstat(join(b.folder, 'node_modules'))).isSymbolicLink()).toBe(true);
  });

  it('a list that reaches outside the project is refused in words and nothing outside is touched', async () => {
    await config({ copy: ['../secret.txt'], link: ['/etc'] });
    await writeFile(join(fx.root, 'secret.txt'), 'outside\n');
    fx.runs.set('run_alpha1', 'live');
    fx.runs.set('run_bravo2', 'live');
    await fx.service.acquire(req('run_alpha1'));
    const b = await fx.service.acquire(req('run_bravo2'));
    expect(b.mode).toBe('worktree');
    const card = await fx.service.card(b.worktree_id as string);
    expect(card.notes.join(' ')).toMatch(/worktree\.json/);
    expect((await readdir(b.folder)).includes('secret.txt')).toBe(false);
  });

  it('the setup command asks the gate on its real command and folder; an allow runs it there', async () => {
    await config({ setup: 'pnpm install --offline' });
    fx.runs.set('run_alpha1', 'live');
    fx.runs.set('run_bravo2', 'live');
    await fx.service.acquire(req('run_alpha1'));
    const b = await fx.service.acquire(req('run_bravo2'));
    expect(fx.gateCalls).toEqual([{ command: 'pnpm install --offline', cwd: b.folder, confirmed: false }]);
    expect(fx.commands).toEqual([{ command: 'pnpm install --offline', cwd: b.folder }]);
    expect((await fx.service.card(b.worktree_id as string)).setup).toMatchObject({ state: 'done' });
  });

  it('an ask runs nothing until the person presses Run setup; a refusal never runs', async () => {
    await config({ setup: 'make deps' });
    fx.runs.set('run_alpha1', 'live');
    fx.runs.set('run_bravo2', 'live');
    fx.gateAnswer = { outcome: 'ask' };
    await fx.service.acquire(req('run_alpha1'));
    const b = await fx.service.acquire(req('run_bravo2'));
    expect(fx.commands).toEqual([]);
    const waiting = await fx.service.card(b.worktree_id as string);
    expect(waiting.setup).toMatchObject({ state: 'needs_approval', command: 'make deps' });
    expect(waiting.offers).toContain('setup');

    // The person's click is the approval; the gate is asked again on the same real arguments.
    await fx.service.act(b.worktree_id as string, { op: 'setup' });
    expect(fx.gateCalls.at(-1)).toMatchObject({ command: 'make deps', confirmed: true });
    expect(fx.commands).toHaveLength(1);

    // A refusal (a floor) stays refused, with its reason.
    fx.runs.set('run_charl3', 'live');
    fx.gateAnswer = { outcome: 'deny', reason: 'That command is blocked.' };
    const c = await fx.service.acquire(req('run_charl3'));
    expect((await fx.service.card(c.worktree_id as string)).setup).toMatchObject({
      state: 'refused',
      reason: 'That command is blocked.',
    });
    expect(fx.commands).toHaveLength(1);
  });

  it('a failing setup is said, with the end of its output, and the run still gets its folder', async () => {
    const f2 = await fixture({
      deps: { runCommand: async () => ({ code: 1, output: 'line1\nERR! network' }) },
    });
    try {
      await mkdir(join(f2.work, '.ancile'), { recursive: true });
      await f2.commit('.ancile/worktree.json', JSON.stringify({ setup: 'npm ci' }), 'list');
      f2.runs.set('run_alpha1', 'live');
      f2.runs.set('run_bravo2', 'live');
      await f2.service.acquire({ ...req('run_alpha1'), projectDir: f2.work });
      const b = await f2.service.acquire({ ...req('run_bravo2'), projectDir: f2.work });
      expect(b.mode).toBe('worktree');
      expect((await f2.service.card(b.worktree_id as string)).setup).toMatchObject({
        state: 'failed',
        exit_code: 1,
        output_tail: expect.stringContaining('ERR! network'),
      });
    } finally {
      await f2.cleanup();
    }
  });

  it('a long path in the project comes across to the worktree', async () => {
    const deep = Array.from({ length: 12 }, (_, i) => `directory-number-${i}-with-a-long-name`).join('/');
    await fx.write(`${deep}/file.txt`, 'deep\n');
    sh(fx.work, '-c', 'core.longpaths=true', 'add', '-A');
    sh(fx.work, '-c', 'core.longpaths=true', 'commit', '-q', '-m', 'deep');
    fx.runs.set('run_alpha1', 'live');
    fx.runs.set('run_bravo2', 'live');
    await fx.service.acquire(req('run_alpha1'));
    const b = await fx.service.acquire(req('run_bravo2'));
    expect(join(b.folder, deep, 'file.txt').length).toBeGreaterThan(260);
    expect(await readFile(join(b.folder, ...deep.split('/'), 'file.txt'), 'utf8')).toBe('deep\n');
  });
});
