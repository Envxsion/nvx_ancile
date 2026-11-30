/**
 * RP2c item 2: a dependency folder is shared with the project until the run changes dependencies. Real git, a real
 * junction (or link) for node_modules, the real fixed check, and the real gate asking it on the call's real text.
 */
import { lstat, mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { dependencyChange, installCommand } from '../../src/worktrees/deps';
import { WorktreeFolderGuard } from '../../src/worktrees/folderGuard';
import { EVERYTHING, gateIn } from '../redteam/harness';
import { type Fixture, fixture } from './helpers';

let fx: Fixture;
let bravo: string;
let guard: WorktreeFolderGuard;
const repos = { resolve: async () => ({ root: '' }) } as never;

const shell = (runId: string, command: string, fresh = true) => ({
  action: 'shell.exec',
  resource: `shell:${command}`,
  args: { command },
  scope: { threadId: 'thr_b', notebookId: 'nb_1', workspaceId: 'w' },
  effective: null,
  runId,
  fresh,
});
const write = (runId: string, path: string) => ({
  action: 'fs.write',
  resource: `fs:${path.replace(/\\/g, '/')}`,
  scope: { threadId: 'thr_b', notebookId: 'nb_1', workspaceId: 'w' },
  effective: null,
  runId,
  fresh: true,
});
const isLink = async (p: string) => (await lstat(p)).isSymbolicLink();

describe('which calls change dependencies', () => {
  const cmds: [string, boolean][] = [
    ['pnpm install', true],
    ['pnpm i --frozen-lockfile', true],
    ['npm ci', true],
    ['npm install left-pad', true],
    ['yarn', true],
    ['yarn add react', true],
    ['cd app && npm install', true],
    ['CI=1 pnpm add -D vitest', true],
    ['pip install -r requirements.txt', true],
    ['python -m pip install requests', true],
    ['uv sync', true],
    ['uv add httpx', true],
    ['cargo add serde', true],
    ['cargo update', true],
    ['go get github.com/x/y', true],
    ['go mod tidy', true],
    ['pnpm test', false],
    ['npm run build', false],
    ['git status && ls node_modules', false],
    ['echo "pnpm install"', false],
    ['cargo build', false],
    ['cargo install ripgrep', false],
    ['pip list', false],
  ];
  for (const [cmd, yes] of cmds)
    it(`${yes ? 'is' : 'is not'} an install: ${cmd}`, () => expect(installCommand(cmd)).toBe(yes));

  const here = { folder: '/data/wt/run/src', project: '/home/me/proj' };
  it('a write to a manifest or lockfile counts, wherever it is in the run’s own folder', () => {
    for (const f of [
      'package.json',
      'pnpm-lock.yaml',
      'package-lock.json',
      'yarn.lock',
      'requirements.txt',
      'requirements-dev.txt',
      'pyproject.toml',
      'uv.lock',
      'Cargo.toml',
      'Cargo.lock',
      'go.mod',
      'go.sum',
    ])
      expect(
        dependencyChange({ action: 'fs.write', resource: `fs:/data/wt/run/src/sub/${f}` }, here)?.kind,
      ).toBe('manifest');
  });
  it('an ordinary file, a read, or a manifest in the project folder itself does not', () => {
    expect(dependencyChange({ action: 'fs.write', resource: 'fs:/data/wt/run/src/a.ts' }, here)).toBeNull();
    expect(
      dependencyChange({ action: 'fs.read', resource: 'fs:/data/wt/run/src/package.json' }, here),
    ).toBeNull();
    expect(
      dependencyChange({ action: 'fs.write', resource: 'fs:/home/me/proj/package.json' }, here),
    ).toBeNull();
  });
});

describe('item 2: the dependency folder stops being shared when the run changes dependencies', {
  timeout: 120_000,
}, () => {
  beforeEach(async () => {
    fx = await fixture();
    await mkdir(join(fx.work, 'node_modules', 'pkg'), { recursive: true });
    await writeFile(join(fx.work, 'node_modules', 'pkg', 'index.js'), 'shared\n');
    fx.runs.set('run_alpha1', 'live');
    fx.runs.set('run_bravo2', 'live');
    await fx.service.acquire({ runId: 'run_alpha1', engine: 'builtin', projectDir: fx.work });
    bravo = (await fx.service.acquire({ runId: 'run_bravo2', engine: 'builtin', projectDir: fx.work }))
      .folder;
    guard = new WorktreeFolderGuard(fx.service, repos);
  });
  afterEach(async () => fx.cleanup());

  it('starts shared: the worktree’s node_modules is a link to the project’s', async () => {
    expect(await isLink(join(bravo, 'node_modules'))).toBe(true);
  });

  it('an install makes it a real folder of its own, left empty for the install to fill; the project and the other run keep theirs', async () => {
    expect(await guard.evaluate(shell('run_bravo2', 'pnpm install'))).toBeNull();
    const mine = join(bravo, 'node_modules');
    expect(await isLink(mine)).toBe(false);
    expect(await readdir(mine)).toEqual([]);
    // What the install writes lands in the run's own folder only.
    await mkdir(join(mine, 'new'), { recursive: true });
    await writeFile(join(mine, 'new', 'x.js'), 'mine');
    expect(await readdir(join(fx.work, 'node_modules'))).toEqual(['pkg']);
    expect(await readFile(join(fx.work, 'node_modules', 'pkg', 'index.js'), 'utf8')).toBe('shared\n');
    const card = (await fx.service.list({ run: 'run_bravo2' }))[0];
    expect(card?.notes.join(' ')).toMatch(/node_modules is now this run's own/);
  });

  it('a manifest edit copies a small dependency folder, so the run keeps what it had and edits stay its own', async () => {
    expect(await guard.evaluate(write('run_bravo2', join(bravo, 'package.json')))).toBeNull();
    const mine = join(bravo, 'node_modules');
    expect(await isLink(mine)).toBe(false);
    expect(await readFile(join(mine, 'pkg', 'index.js'), 'utf8')).toBe('shared\n');
    await writeFile(join(mine, 'pkg', 'index.js'), 'changed by the run');
    expect(await readFile(join(fx.work, 'node_modules', 'pkg', 'index.js'), 'utf8')).toBe('shared\n');
  });

  it('a command that is not an install, an edit of an ordinary file, and a run with no copy change nothing', async () => {
    await guard.evaluate(shell('run_bravo2', 'pnpm test'));
    await guard.evaluate(write('run_bravo2', join(bravo, 'a.txt')));
    await guard.evaluate(shell('run_alpha1', 'pnpm install'));
    expect(await isLink(join(bravo, 'node_modules'))).toBe(true);
    expect(await isLink(join(fx.work, 'node_modules'))).toBe(false);
  });

  it('is done once: asking again changes nothing more and does not fail', async () => {
    await guard.evaluate(shell('run_bravo2', 'npm ci'));
    await writeFile(join(bravo, 'node_modules', 'kept.txt'), 'kept');
    await guard.evaluate(shell('run_bravo2', 'npm ci', false));
    expect(await readFile(join(bravo, 'node_modules', 'kept.txt'), 'utf8')).toBe('kept');
  });

  it('through the real gate, in the presets: the install is decided as before and the folder is the run’s own by the time it can run', async () => {
    for (const preset of ['balanced', 'auto'] as const) {
      await fx.cleanup();
      fx = await fixture();
      await mkdir(join(fx.work, 'node_modules', 'pkg'), { recursive: true });
      await writeFile(join(fx.work, 'node_modules', 'pkg', 'index.js'), 'shared\n');
      fx.runs.set('run_alpha1', 'live');
      fx.runs.set('run_bravo2', 'live');
      await fx.service.acquire({ runId: 'run_alpha1', engine: 'builtin', projectDir: fx.work });
      bravo = (await fx.service.acquire({ runId: 'run_bravo2', engine: 'builtin', projectDir: fx.work }))
        .folder;
      const gate = await gateIn(preset, {
        grants: EVERYTHING,
        fixed: new WorktreeFolderGuard(fx.service, repos),
      });
      const d = await gate.check({
        userId: 'u',
        principal: 'agent:default',
        action: 'shell.exec',
        resource: 'shell:pnpm install --frozen-lockfile',
        toolTier: 'gated',
        destructive: true,
        scope: { threadId: 'thr_b', notebookId: 'nb_1', workspaceId: 'w' },
        runId: 'run_bravo2',
        traceId: 't',
        tool: 'shell_run',
        args: { command: 'pnpm install --frozen-lockfile' },
      });
      expect(d.outcome).toBeDefined();
      expect(await isLink(join(bravo, 'node_modules'))).toBe(false);
      expect(await isLink(join(fx.work, 'node_modules'))).toBe(false);
      expect(await readdir(join(fx.work, 'node_modules'))).toEqual(['pkg']);
    }
  });
});
