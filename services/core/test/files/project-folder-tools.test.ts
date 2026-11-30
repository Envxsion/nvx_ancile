/**
 * ------------------------------------------------------------------
 *  Title    |  File tools in a notebook's project folder
 *  Ref      |  DESIGN.md §4.1 (project folder), §5.2 · QF15b (live lab 14 Nov, scenarios 30 and 51)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  The lab's agent wrote "token.txt" and "budget.py" into the shared
 *           |  data/workspace while the notebook's project folder was a git repo
 *           |  elsewhere. With scope.project set, relative paths start in that
 *           |  folder; without it, nothing changes; "..", links and other
 *           |  folders are never reached.
 *  How      |  Real temporary folders, the real fs tools, the real normaliser
 *           |  with the workspace's probe (what the gate sees).
 * ------------------------------------------------------------------
 */
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { normalizeFsPath } from '../../src/permissions/normalize';
import { fsTools, Workspace } from '../../src/tools/builtin/fs';

let ws: Workspace;
let repo: string;
let elsewhere: string;
let canLink = true;
const tools = () => Object.fromEntries(fsTools(ws).map((t) => [t.name, t]));
const ctx = (project?: { dir: string; roots: string[] }) => ({
  idempotencyKey: 'k',
  signal: new AbortController().signal,
  scope: { workspaceId: 'w', notebookId: 'nb_1', ...(project && { project }) },
});
const asScope = (project?: { dir: string; roots: string[] }) => ctx(project).scope;

beforeAll(() => {
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'qf15b-')));
  const wsDir = join(base, 'data', 'workspace');
  repo = join(base, 'repo');
  elsewhere = join(base, 'elsewhere');
  for (const d of [wsDir, repo, elsewhere]) mkdirSync(d, { recursive: true });
  writeFileSync(join(elsewhere, 'secret.txt'), 'not yours');
  try {
    symlinkSync(elsewhere, join(repo, 'out'), 'junction');
  } catch {
    canLink = false;
  }
  ws = new Workspace(wsDir);
});

describe('a notebook with a project folder', () => {
  it('writes a relative path in the project folder, not in the shared workspace', async () => {
    const project = { dir: repo, roots: [repo] };
    const r = (await tools().fs_write?.execute({ path: 'budget.py', content: 'x = 1' }, ctx(project))) as {
      path: string;
    };
    expect(readFileSync(join(repo, 'budget.py'), 'utf8')).toBe('x = 1');
    expect(existsSync(join(ws.dir, 'budget.py'))).toBe(false);
    expect(r.path.endsWith('/budget.py')).toBe(true);
  });

  it('reads and lists from the project folder', async () => {
    const project = { dir: repo, roots: [repo] };
    writeFileSync(join(repo, 'a.txt'), 'hello');
    const read = (await tools().fs_read?.execute({ path: 'a.txt' }, ctx(project))) as { content: string };
    expect(read.content).toBe('hello');
    const list = (await tools().fs_list?.execute({}, ctx(project))) as { entries: { name: string }[] };
    expect(list.entries.map((e) => e.name)).toContain('a.txt');
  });

  it('names the real file in the resource the gate decides on, and the gate sees the same path', async () => {
    const project = { dir: repo, roots: [repo] };
    const res = tools().fs_write?.resource({ path: '.env' }, asScope(project)) as string;
    expect(res.startsWith('fs:/')).toBe(true);
    expect(res.endsWith('/.env')).toBe(true);
    const norm = await normalizeFsPath(res.slice(3), { workspaceRoot: ws.root, fs: ws.probe() });
    expect(norm).toMatchObject({ ok: true, outsideRoot: true });
    if (norm.ok) expect(norm.resource.endsWith('/repo/.env')).toBe(true);
  });

  it('refuses ".." out of the folder, and the resource names where it would really land', async () => {
    const project = { dir: repo, roots: [repo] };
    await expect(
      tools().fs_write?.execute({ path: '../elsewhere/x.txt', content: 'no' }, ctx(project)),
    ).rejects.toMatchObject({ code: 'fs.path_escape' });
    expect(existsSync(join(elsewhere, 'x.txt'))).toBe(false);
    const res = tools().fs_write?.resource({ path: '../elsewhere/x.txt' }, asScope(project)) as string;
    expect(res).not.toContain('/repo/');
  });

  it('refuses a link inside the folder that points out of it', async () => {
    if (!canLink) return;
    const project = { dir: repo, roots: [repo] };
    await expect(tools().fs_read?.execute({ path: 'out/secret.txt' }, ctx(project))).rejects.toMatchObject({
      code: 'fs.path_escape',
    });
    await expect(
      tools().fs_write?.execute({ path: 'out/new.txt', content: 'no' }, ctx(project)),
    ).rejects.toMatchObject({ code: 'fs.path_escape' });
    expect(existsSync(join(elsewhere, 'new.txt'))).toBe(false);
  });

  it('refuses an absolute path in another folder', async () => {
    const project = { dir: repo, roots: [repo] };
    await expect(
      tools().fs_read?.execute({ path: join(elsewhere, 'secret.txt') }, ctx(project)),
    ).rejects.toMatchObject({ code: 'fs.path_escape' });
  });

  it('keeps the shared workspace reachable by its own name', async () => {
    const project = { dir: repo, roots: [repo] };
    await tools().fs_write?.execute({ path: '/workspace/shared.txt', content: 's' }, ctx(project));
    expect(readFileSync(join(ws.dir, 'shared.txt'), 'utf8')).toBe('s');
  });
});

describe('a notebook without a project folder', () => {
  it('keeps data/workspace and the /workspace paths', async () => {
    const r = (await tools().fs_write?.execute({ path: 'plain.txt', content: 'p' }, ctx())) as {
      path: string;
    };
    expect(r.path).toBe('/workspace/plain.txt');
    expect(readFileSync(join(ws.dir, 'plain.txt'), 'utf8')).toBe('p');
    expect(tools().fs_write?.resource({ path: 'plain.txt' }, asScope())).toBe('fs:/workspace/plain.txt');
  });
});
