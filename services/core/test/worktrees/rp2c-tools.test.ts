/**
 * RP2c item 1: the agent's repository tools act on the run's own copy. Real git in a temporary folder, the real
 * tools through their `execute` and `preview`, and the real gate (Balanced, Auto) for the fixed check that asks
 * before a run in a worktree touches the main project folder.
 * AB1 follow-up: the main folder is reached by one dedicated tool (`git_in_project_folder`), not by an option on
 * every repository tool (which cost about 650 tokens in each request once a repository was registered).
 */
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { RepoService } from '../../src/repos/service';
import { repoTools } from '../../src/repos/tools';
import { MemorySettings } from '../../src/settings';
import type { ToolSpec } from '../../src/tools/registry';
import { WorktreeFolderGuard } from '../../src/worktrees/folderGuard';
import { repoCopyHook } from '../../src/worktrees/hook';
import { EVERYTHING, gateIn } from '../redteam/harness';
import { type Fixture, fixture, sh } from './helpers';

let fx: Fixture;
let repos: RepoService;
let tools: Map<string, ToolSpec>;
let alpha: string;
let bravo: string;
const noGitHub = {} as never;
const signal = new AbortController().signal;

const scopeOf = (dir: string) => ({
  threadId: null,
  notebookId: 'nb_1',
  project: { dir, roots: [dir] },
});
const call = (tool: string, args: Record<string, unknown>, dir: string, runId = 'run_bravo2') =>
  tools.get(tool)?.execute(args, { idempotencyKey: `k${Math.random()}`, signal, scope: scopeOf(dir), runId });

beforeEach(async () => {
  fx = await fixture();
  repos = new RepoService({ settings: new MemorySettings(), pollMs: 0 });
  await repos.add(fx.work, 'work');
  fx.runs.set('run_alpha1', 'live');
  fx.runs.set('run_bravo2', 'live');
  alpha = (await fx.service.acquire({ runId: 'run_alpha1', engine: 'builtin', projectDir: fx.work })).folder;
  bravo = (
    await fx.service.acquire({
      runId: 'run_bravo2',
      engine: 'builtin',
      projectDir: fx.work,
      slug: 'Fix the login page',
    })
  ).folder;
  repoCopyHook.bind((folder, root) => fx.service.copyOfFolder(folder, root));
  tools = new Map(repoTools(repos, noGitHub).map((t) => [t.name, t]));
});
afterEach(async () => {
  repoCopyHook.bind(null);
  repos.stop();
  await fx.cleanup();
});

describe('item 1: the git tools act on the run’s own copy', { timeout: 120_000 }, () => {
  it('the two runs have different folders (the test starts from here)', () => {
    expect(alpha).toBe(fx.work);
    expect(bravo).not.toBe(fx.work);
  });

  it('status shows the run’s own changes, not the project folder’s', async () => {
    await writeFile(join(bravo, 'mine.txt'), 'mine\n');
    await writeFile(join(fx.work, 'theirs.txt'), 'theirs\n');
    const st = (await call('git_status', {}, bravo)) as { branch: string; files: { path: string }[] };
    expect(st.files.map((f) => f.path)).toEqual(['mine.txt']);
    expect(st.branch).toMatch(/^ancile\/bravo2-/);
    const main = (await call('git_status', {}, fx.work, 'run_alpha1')) as { files: { path: string }[] };
    expect(main.files.map((f) => f.path)).toEqual(['theirs.txt']);
  });

  it('add and commit land on the run’s branch, with the run in the trailers, and leave the project folder alone', async () => {
    const before = sh(fx.work, 'rev-parse', 'HEAD').trim();
    await writeFile(join(bravo, 'mine.txt'), 'mine\n');
    await call('git_add', { paths: ['mine.txt'] }, bravo);
    await call('git_commit', { message: 'feat: mine' }, bravo);
    expect(sh(fx.work, 'rev-parse', 'HEAD').trim()).toBe(before);
    expect(sh(fx.work, 'branch', '--list', '--format=%(refname:short)', 'ancile/*').trim()).toMatch(/bravo2/);
    const branch = sh(fx.work, 'branch', '--list', '--format=%(refname:short)', 'ancile/*').trim();
    const msg = sh(fx.work, 'log', '-1', '--format=%B', branch);
    expect(msg).toContain('feat: mine');
    expect(msg).toContain('Ancile-Run: run_bravo2');
    // The project folder is on main, still clean.
    expect(sh(fx.work, 'status', '--porcelain').trim()).toBe('');
  });

  it('the approval’s preview is built from the run’s copy', async () => {
    await writeFile(join(bravo, 'mine.txt'), 'mine\n');
    const p = (await tools.get('git_commit')?.preview?.({ message: 'x', all: true }, scopeOf(bravo))) as {
      files: string[];
      branch: string;
    };
    expect(p.files).toEqual(['mine.txt']);
    expect(p.branch).toMatch(/^ancile\/bravo2-/);
  });

  it('diff and branches read the copy too', async () => {
    await writeFile(join(bravo, 'a.txt'), 'changed\n');
    const d = (await call('git_diff', { path: 'a.txt' }, bravo)) as { diff: string };
    expect(d.diff).toContain('+changed');
    const branches = (await call('git_branches', {}, bravo)) as { name: string; current: boolean }[];
    expect(branches.find((b) => b.current)?.name).toMatch(/^ancile\/bravo2-/);
  });

  it('a run with no copy of its own acts on the project folder, as before', async () => {
    await writeFile(join(fx.work, 'theirs.txt'), 'theirs\n');
    const st = (await call('git_status', {}, fx.work, 'run_alpha1')) as { branch: string };
    expect(st.branch).toBe('main');
  });

  it('the dedicated tool acts on the project folder, not on the copy', async () => {
    await writeFile(join(fx.work, 'theirs.txt'), 'theirs\n');
    const st = (await call('git_in_project_folder', { tool: 'git_status' }, bravo)) as {
      branch: string;
      files: { path: string }[];
    };
    expect(st.branch).toBe('main');
    expect(st.files.map((f) => f.path)).toEqual(['theirs.txt']);
    // Its own arguments go to the tool it names: stage and commit there, and the copy is untouched.
    await call('git_in_project_folder', { tool: 'git_add', arguments: { paths: ['theirs.txt'] } }, bravo);
    await call('git_in_project_folder', { tool: 'git_commit', arguments: { message: 'Theirs' } }, bravo);
    expect(sh(fx.work, 'log', '-1', '--format=%s').trim()).toBe('Theirs');
    expect(sh(bravo, 'log', '-1', '--format=%s').trim()).not.toBe('Theirs');
    const copy = (await call('git_status', {}, bravo)) as { branch: string };
    expect(copy.branch).toMatch(/^ancile\/bravo2-/);
  });

  it('the old option is gone: no tool has a folder argument, and one that is passed is ignored', async () => {
    for (const t of tools.values())
      expect(Object.keys((t.inputSchema as { properties: object }).properties), t.name).not.toContain(
        'folder',
      );
    await writeFile(join(fx.work, 'theirs.txt'), 'theirs\n');
    const st = (await call('git_status', { folder: 'project' }, bravo)) as { branch: string };
    expect(st.branch).toMatch(/^ancile\/bravo2-/);
  });

  it('the dedicated tool costs far less than an option on every tool', () => {
    const weight = (t: ToolSpec) => JSON.stringify(t.inputSchema).length;
    const one = tools.get('git_in_project_folder');
    if (!one) throw new Error('no dedicated tool');
    expect(weight(one)).toBeLessThan(1100);
    // The old option added about 190 characters (about 30 tokens) to each of the 22 tools: 4,000 characters in all.
    const others = [...tools.values()].filter((t) => t !== one);
    expect(others.length).toBeGreaterThan(20);
    expect(JSON.stringify(others.map((t) => t.inputSchema))).not.toContain('main project folder');
  });

  it('only the local git tools can be named, and a name it does not know is refused with the list', async () => {
    await expect(call('git_in_project_folder', { tool: 'git_push' }, bravo)).rejects.toThrow(/Name one of/);
    await expect(call('git_in_project_folder', { tool: 'gh_pr_merge' }, bravo)).rejects.toThrow(
      /Name one of/,
    );
    await expect(call('git_in_project_folder', { tool: 'rm' }, bravo)).rejects.toThrow(/git_status/);
    const dedicated = tools.get('git_in_project_folder');
    if (!dedicated) throw new Error('no dedicated tool');
    const names = (dedicated.inputSchema as { properties: { tool: { enum: string[] } } }).properties.tool
      .enum;
    expect(names).toContain('git_merge');
    expect(names).not.toContain('git_push');
    expect(names).not.toContain('git_push_force_with_lease');
    expect(names.every((n) => n.startsWith('git_'))).toBe(true);
  });

  it('a run that works in the project folder itself is told to call the tool directly, so nothing slips past a tool’s own tier', async () => {
    await expect(
      call('git_in_project_folder', { tool: 'git_status' }, fx.work, 'run_alpha1'),
    ).rejects.toThrow(/Call git_status directly/);
  });

  it('its preview says which tool, on which folder', async () => {
    const p = (await tools
      .get('git_in_project_folder')
      ?.preview?.({ tool: 'git_status' }, scopeOf(bravo))) as Record<string, unknown>;
    expect(JSON.stringify(p)).toContain('git_status');
    expect(JSON.stringify(p)).toContain('main project folder');
  });

  it('the repository panel’s own status is not changed by a run’s calls (no branch notice, no cached copy)', async () => {
    await call('git_status', {}, bravo);
    const panel = await repos.status((await repos.get('work')).id);
    expect(panel.branch).toBe('main');
  });

  it('with nothing bound the tools are exactly as they were', async () => {
    repoCopyHook.bind(null);
    await writeFile(join(fx.work, 'theirs.txt'), 'theirs\n');
    const st = (await call('git_status', {}, bravo)) as { branch: string };
    expect(st.branch).toBe('main');
  });
});

describe('item 1: acting on the project folder from such a run asks through the gate, naming the folder', () => {
  const request = (runId: string, args: Record<string, unknown>) => ({
    userId: 'u',
    principal: 'agent:default',
    action: 'git.status',
    resource: 'repo:work',
    toolTier: 'auto' as const,
    destructive: false,
    scope: { threadId: 'thr_b', notebookId: 'nb_1', workspaceId: 'w' },
    runId,
    traceId: 't',
    tool: 'git_status',
    args,
  });
  /** The same run asking through the dedicated tool, on the real arguments the model would send. */
  const mainFolder = (runId: string, tool = 'git_status') => ({
    ...request(runId, { tool }),
    action: 'git.project_folder',
    resource: 'repo:work/project-folder',
    toolTier: 'auto' as const,
    tool: 'git_in_project_folder',
  });

  for (const preset of ['balanced', 'auto'] as const) {
    it(`${preset}: a read of the copy passes, the project folder from a run with a copy asks, a run without a copy does not`, async () => {
      const gate = await gateIn(preset, {
        grants: EVERYTHING,
        fixed: new WorktreeFolderGuard(fx.service, repos),
      });
      expect((await gate.check(request('run_bravo2', {}))).outcome).toBe('allow');
      const asked = await gate.check(mainFolder('run_bravo2'));
      expect(asked.outcome).toBe('ask');
      expect(JSON.stringify(asked)).toContain(fx.work.replace(/\\/g, '\\\\'));
      expect(JSON.stringify(asked)).toContain('own copy');
      // It says which tool it wants to run there.
      expect(JSON.stringify(asked)).toContain('git_commit'.replace('commit', 'status'));
      // Run alpha works in the project folder itself: nothing to protect, so the gate lets the tool through
      // and the tool itself refuses (it names the tool to call directly, and that tool's own tier decides).
      expect((await gate.check(mainFolder('run_alpha1'))).outcome).toBe('allow');
    });
  }

  it('a person’s approval is not remembered: asking again asks again', async () => {
    const gate = await gateIn('balanced', {
      grants: EVERYTHING,
      fixed: new WorktreeFolderGuard(fx.service, repos),
    });
    const r = mainFolder('run_bravo2');
    expect((await gate.check(r)).outcome).toBe('ask');
    expect((await gate.check(r)).outcome).toBe('ask');
  });
});
