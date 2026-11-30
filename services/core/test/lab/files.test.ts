/**
 * LB46 item 2: @file. Typing `@` offers files of the thread's linked repository, fuzzy, inside it only; the chosen
 * file goes into the lab's prompt as a path to read with its normal file tool; a path outside the repository is
 * refused. Through GET /lab/files and POST /messages/:id/lab on the real routes, with real folders.
 */
import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { Hono } from 'hono';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Engine } from '../../src/lab/engine-client';
import { fileRefs, listFiles } from '../../src/lab/files';
import { labRoutes } from '../../src/lab/routes';
import { errorHandler } from '../../src/obs/errors';
import { MemoryRunStore } from '../../src/runs/store';
import { MemoryThreadRepo } from '../../src/threads/repo';

let root: string;
let outside: string;

async function put(rel: string, text = 'x') {
  const p = join(root, rel);
  await mkdir(join(p, '..'), { recursive: true });
  await writeFile(p, text);
}

beforeEach(async () => {
  const base = await mkdtemp(join(tmpdir(), 'ancile-lb46-files-'));
  root = join(base, 'repo');
  outside = join(base, 'elsewhere');
  await mkdir(root, { recursive: true });
  await mkdir(outside, { recursive: true });
  await writeFile(join(outside, 'secret.txt'), 'nope');
  await put('src/components/Button.tsx');
  await put('src/components/Card.tsx');
  await put('src/lib/button-utils.ts');
  await put('README.md');
  await put('node_modules/dep/index.js');
  await put('.git/config');
  await put('docs/my notes.md');
});
afterEach(() => rm(join(root, '..'), { recursive: true, force: true }));

describe('listFiles', () => {
  it('matches fuzzily, puts the file named for what was typed first, and leaves out folders nobody reads', async () => {
    const r = await listFiles(root, 'butt');
    expect(r.items.map((i) => i.path)).toEqual(['src/components/Button.tsx', 'src/lib/button-utils.ts']);
    expect(r.items[0]).toMatchObject({ name: 'Button.tsx', dir: 'src/components' });
    const some = await listFiles(root, 'cmpbtn');
    expect(some.items[0]?.path).toBe('src/components/Button.tsx');
    const all = (await listFiles(root, '')).items.map((i) => i.path);
    expect(all).toContain('README.md');
    expect(all.some((p) => p.startsWith('node_modules/') || p.startsWith('.git/'))).toBe(false);
  });

  it('in a git repository lists what git lists: tracked and untracked files, not the ignored ones', async () => {
    await promisify(execFile)('git', ['init', '-q'], { cwd: root, windowsHide: true });
    await put('.gitignore', 'secrets.local\n');
    await put('secrets.local', 'key');
    await put('src/new-file.ts');
    const all = (await listFiles(root, '', 100)).items.map((i) => i.path);
    expect(all).toContain('src/new-file.ts');
    expect(all).toContain('.gitignore');
    expect(all).not.toContain('secrets.local');
  });

  it('is capped and says there are more', async () => {
    for (let i = 0; i < 12; i++) await put(`many/file${i}.ts`);
    const r = await listFiles(root, 'file', 5);
    expect(r.items).toHaveLength(5);
    expect(r.more).toBe(true);
  });
});

describe('fileRefs', () => {
  it('turns @ paths that are files inside the repository into references, once each', async () => {
    const r = await fileRefs(
      'Look at @src/components/Button.tsx and @README.md, then @src/components/Button.tsx',
      root,
    );
    expect(r.refs.map((x) => x.path)).toEqual(['src/components/Button.tsx', 'README.md']);
    expect(r.refs[0]?.abs).toBe(join(root, 'src', 'components', 'Button.tsx'));
    expect(r.outside).toEqual([]);
  });

  it('takes a quoted path with spaces', async () => {
    const r = await fileRefs('Read @"docs/my notes.md" please', root);
    expect(r.refs.map((x) => x.path)).toEqual(['docs/my notes.md']);
  });

  it('refuses paths that leave the repository, whatever way they are written', async () => {
    for (const bad of [
      '@../elsewhere/secret.txt',
      `@${join(outside, 'secret.txt').replace(/\\/g, '/')}`,
      '@../../etc/passwd',
      '@~/.ssh/id_rsa',
      '@C:\\Windows\\win.ini',
      '@src/../../elsewhere/secret.txt',
    ]) {
      const r = await fileRefs(`Read ${bad}`, root);
      expect(r.refs, bad).toEqual([]);
      expect(r.outside, bad).toHaveLength(1);
    }
  });

  it('refuses a link inside the repository that points out of it', async () => {
    try {
      await symlink(outside, join(root, 'linked'), 'junction');
    } catch {
      return; // links need a privilege this machine does not give
    }
    const r = await fileRefs('Read @linked/secret.txt', root);
    expect(r.refs).toEqual([]);
    expect(r.outside).toEqual(['linked/secret.txt']);
  });

  it('leaves alone an @ that is not a path: a name, an email, a folder, a file that is not there', async () => {
    const r = await fileRefs('Ask @alice, mail bob@example.com, see @src and @nothing.ts', root);
    expect(r.refs).toEqual([]);
    expect(r.outside).toEqual([]);
  });
});

function app(opts: { link?: boolean } = { link: true }) {
  const repo = new MemoryThreadRepo();
  const runs = new MemoryRunStore();
  const engine = {} as Engine;
  const routes = labRoutes({
    engine,
    repo,
    runs,
    worker: { kick: () => undefined },
    workspaceId: 'wsp_1',
    workspaceDir: join(root, '..', 'ws'),
    workspaceRoot: '/workspace',
    undo: { routes: () => new Hono() } as never,
    repos: {
      get: async () => ({ root, name: 'shop' }),
      ...(opts.link !== false && { linkedFor: async () => ({ id: 'repo_1', name: 'shop' }) }),
    },
  });
  const root_ = new Hono().route('/', routes);
  root_.onError(errorHandler);
  return { repo, runs, call: (path: string, init?: RequestInit) => root_.request(path, init) };
}

async function seed(a: ReturnType<typeof app>, text: string) {
  await a.repo.createThread({ id: 'thr_1', workspace_id: 'wsp_1', notebook_id: 'nbk_1' });
  await a.repo.insertMessages([
    {
      id: 'msg_u',
      thread_id: 'thr_1',
      parent_id: null,
      role: 'user',
      parts: [{ type: 'text', text }],
      status: 'complete',
      trace_id: 't',
    },
  ]);
}

describe('GET /lab/files', () => {
  it('lists the linked repository’s files, fuzzy', async () => {
    const a = app();
    await seed(a, 'hi');
    const res = await a.call('/lab/files?thread_id=thr_1&q=card');
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      repo: { id: 'repo_1', name: 'shop' },
      items: [{ path: 'src/components/Card.tsx', name: 'Card.tsx', dir: 'src/components' }],
      more: false,
    });
  });

  it('says there is no repository when none is linked', async () => {
    const a = app({ link: false });
    await seed(a, 'hi');
    expect(await (await a.call('/lab/files?thread_id=thr_1&q=card')).json()).toEqual({
      repo: null,
      items: [],
      more: false,
    });
  });
});

describe('POST /messages/:id/lab with @files', () => {
  it('sends the prompt with the file as a path to read, and the thread keeps the person’s own words', async () => {
    const a = app();
    await seed(a, 'Fix the hover state in @src/components/Button.tsx');
    const res = await a.call('/messages/msg_u/lab', {
      method: 'POST',
      body: '{}',
      headers: { 'content-type': 'application/json' },
    });
    expect(res.status).toBe(202);
    const { run_id } = (await res.json()) as { run_id: string };
    const cp = (await a.runs.get(run_id))?.checkpoint as { prompt: string };
    expect(cp.prompt).toContain('Fix the hover state in @src/components/Button.tsx');
    expect(cp.prompt).toContain(join(root, 'src', 'components', 'Button.tsx'));
    expect(cp.prompt).toMatch(/read them with your file tool/i);
    expect((await a.repo.getMessage('msg_u'))?.parts).toEqual([
      { type: 'text', text: 'Fix the hover state in @src/components/Button.tsx' },
    ]);
  });

  it('refuses a path outside the repository before any run exists', async () => {
    const a = app();
    await seed(a, 'Summarise @../elsewhere/secret.txt');
    const res = await a.call('/messages/msg_u/lab', {
      method: 'POST',
      body: '{}',
      headers: { 'content-type': 'application/json' },
    });
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ error: { code: 'lab.file_outside_repo' } });
    expect(a.runs.runs.size).toBe(0);
  });
});
