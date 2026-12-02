/**
 * ------------------------------------------------------------------
 *  Title    |  terminal_run and test_run in a notebook's project folder
 *  Ref      |  docs/terminal.md · QF15b (live lab 14 Nov: "cd /workspace && git status")
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Commands start in the notebook's project folder when it has
 *           |  one, in the workspace when it has none, and never leave it
 *           |  through "..", an absolute path or a link.
 *  How      |  The real tool specs with a runner that only records the
 *           |  folder it was asked to start in.
 * ------------------------------------------------------------------
 */
import { mkdirSync, mkdtempSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { terminalTools } from '../../src/terminal/agent/tools';
import type { ToolSpec } from '../../src/tools/registry';
import { linkTo, shortNameOf } from '../support/spellings';

let ws: string;
let repo: string;
let elsewhere: string;
let longRepo: string;
let canLink = true;
const ran: { command: string; cwd: string }[] = [];

const tools = () =>
  terminalTools({
    manager: {} as never,
    store: {} as never,
    runner: {
      run: async (o: { command: string; cwd: string }) => {
        ran.push({ command: o.command, cwd: o.cwd });
        return { ok: true };
      },
    } as never,
    baseDir: (scope) => scope?.project?.dir ?? ws,
  });
const by = (n: string) => tools().find((t) => t.name === n) as ToolSpec;
const ctx = (project?: { dir: string; roots: string[] }) => ({
  idempotencyKey: 'k',
  signal: new AbortController().signal,
  runId: 'run_1',
  scope: { workspaceId: 'w', ...(project && { project }) },
});

beforeAll(() => {
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'qf15b-t-')));
  ws = join(base, 'workspace');
  repo = join(base, 'repo');
  elsewhere = join(base, 'elsewhere');
  longRepo = join(base, 'a-project-with-a-long-name');
  for (const d of [ws, join(repo, 'src'), elsewhere, join(longRepo, 'src'), join(longRepo, 'lib')])
    mkdirSync(d, { recursive: true });
  writeFileSync(join(repo, 'package.json'), JSON.stringify({ scripts: { test: 'vitest run' } }));
  try {
    symlinkSync(elsewhere, join(repo, 'out'), 'junction');
  } catch {
    canLink = false;
  }
});

describe('commands start in the project folder', () => {
  it('terminal_run starts there, and in the workspace for a notebook without one', async () => {
    await by('terminal_run').execute({ command: 'git status' }, ctx({ dir: repo, roots: [repo] }));
    await by('terminal_run').execute({ command: 'git status' }, ctx());
    expect(ran[0]?.cwd).toBe(repo);
    expect(ran[1]?.cwd).toBe(ws);
  });

  it('a cwd goes deeper inside the folder, as a relative or an absolute path', async () => {
    const project = { dir: repo, roots: [repo] };
    await by('terminal_run').execute({ command: 'ls', cwd: 'src' }, ctx(project));
    await by('terminal_run').execute({ command: 'ls', cwd: join(repo, 'src') }, ctx(project));
    expect(ran.at(-2)?.cwd).toBe(join(repo, 'src'));
    expect(ran.at(-1)?.cwd).toBe(join(repo, 'src'));
  });

  it('test_run finds the folder own test command, and the gate reads that command', async () => {
    const project = { dir: repo, roots: [repo] };
    const spec = by('test_run');
    expect(spec.resource({}, ctx(project).scope)).toBe('shell:npm test');
    await spec.execute({}, ctx(project));
    expect(ran.at(-1)).toMatchObject({ command: 'npm test', cwd: repo });
  });

  it('never leaves the folder through "..", another folder or a link', async () => {
    const project = { dir: repo, roots: [repo] };
    const before = ran.length;
    for (const cwd of ['..', '../elsewhere', elsewhere, ...(canLink ? ['out'] : [])])
      await expect(by('terminal_run').execute({ command: 'ls', cwd }, ctx(project))).rejects.toMatchObject({
        code: 'fs.path_escape',
      });
    expect(ran.length).toBe(before);
  });
});

describe('the project folder given by another spelling of it', () => {
  // A hosted Windows runner reaches its temp folder by a short name while a path a tool prints is the long one; a
  // link (macOS's /var) is the same. As text they differ, so a folder inside the project looked like one outside it.
  it('takes a cwd printed as the real path, and one relative to it, when the project is given through a link', async (c) => {
    if (!canLink) return c.skip('links cannot be made here');
    const alias = linkTo(longRepo, join(dirname(longRepo), 'alias-of-the-project'));
    const project = { dir: alias, roots: [alias] };
    await by('terminal_run').execute({ command: 'ls', cwd: join(longRepo, 'src') }, ctx(project));
    await by('terminal_run').execute({ command: 'ls', cwd: 'src' }, ctx(project));
    expect(ran.at(-2)?.cwd.toLowerCase()).toBe(join(longRepo, 'src').toLowerCase());
    expect(ran.at(-1)?.cwd.toLowerCase()).toBe(join(alias, 'src').toLowerCase());
    for (const cwd of ['..', elsewhere, join(alias, '..')])
      await expect(by('terminal_run').execute({ command: 'ls', cwd }, ctx(project))).rejects.toMatchObject({
        code: 'fs.path_escape',
      });
  });

  it('takes a cwd printed as the long path when the project is given by its short name', async (c) => {
    const short = shortNameOf(longRepo);
    if (!short) return c.skip('this computer has no 8.3 short names');
    const project = { dir: short, roots: [short] };
    await by('terminal_run').execute({ command: 'ls', cwd: join(longRepo, 'src') }, ctx(project));
    expect(ran.at(-1)?.cwd.toLowerCase()).toBe(join(longRepo, 'src').toLowerCase());
    await expect(
      by('terminal_run').execute({ command: 'ls', cwd: elsewhere }, ctx(project)),
    ).rejects.toMatchObject({
      code: 'fs.path_escape',
    });
  });

  it('keeps a limited folder to its allowed part whichever way the folder is spelt', async (c) => {
    if (!canLink) return c.skip('links cannot be made here');
    const alias = linkTo(longRepo, join(dirname(longRepo), 'alias-of-the-limited-project'));
    const project = { dir: alias, roots: [join(alias, 'src')] };
    await by('terminal_run').execute({ command: 'ls', cwd: join(longRepo, 'src') }, ctx(project));
    expect(ran.at(-1)?.cwd.toLowerCase()).toBe(join(longRepo, 'src').toLowerCase());
    await expect(
      by('terminal_run').execute({ command: 'ls', cwd: join(longRepo, 'lib') }, ctx(project)),
    ).rejects.toMatchObject({ code: 'fs.path_escape' });
  });
});
