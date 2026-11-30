/**
 * A notebook's project folder (WS3): every state the resolver can answer, every refusal of a typed
 * path with its code, and each path comparison with a faked platform and a faked volume probe
 * (a case variant inside the scope refused on a case-sensitive volume and allowed on a blind one;
 * unknown is exact to allow and folded to protect). The disk is a fake, so nothing here touches a
 * real folder.
 */
import type { AncileError } from '@nvx/contracts';
import { beforeEach, describe, expect, it } from 'vitest';
import { MemoryEventBus } from '../../src/events/bus';
import type { CaseMode, CaseProbe } from '../../src/files/pathrules';
import {
  type DiskKind,
  type FolderDisk,
  importBinder,
  MemoryFolderStore,
  ProjectFolders,
  RECENT_CAP,
  RECENT_KEY,
} from '../../src/notebooks/folder';
import { MemoryScopeStore } from '../../src/scopes';
import { MemoryStateStore } from '../../src/state/routes';

class FakeDisk implements FolderDisk {
  kinds = new Map<string, DiskKind>();
  links = new Map<string, string>();
  git = new Map<string, string>();
  hang = new Set<string>();
  /** Folders the fake disk has, so a test only names what exists. */
  dirs(...paths: string[]) {
    for (const p of paths) this.kinds.set(p, 'dir');
    return this;
  }
  async kind(path: string): Promise<DiskKind> {
    if (this.hang.has(path)) return new Promise<DiskKind>(() => undefined);
    return this.kinds.get(path) ?? 'missing';
  }
  async realpath(path: string) {
    return this.links.get(path) ?? path;
  }
  async gitRoot(path: string) {
    return this.git.get(path) ?? null;
  }
}

const probe =
  (mode: CaseMode): CaseProbe =>
  async () =>
    mode;

interface Rig {
  folders: ProjectFolders;
  disk: FakeDisk;
  scopes: MemoryScopeStore;
  state: MemoryStateStore;
  bus: MemoryEventBus;
  store: MemoryFolderStore;
  titles: Map<string, string>;
  excluded: string[];
  bound: [string, string][];
  events: { type: string; notebook_id?: string; state?: string; path?: string | null }[];
}

function rig(
  opts: { platform?: NodeJS.Platform; mode?: CaseMode; home?: string; data?: string; limit?: number } = {},
): Rig {
  const platform = opts.platform ?? 'linux';
  const disk = new FakeDisk();
  const scopes = new MemoryScopeStore();
  const state = new MemoryStateStore();
  const bus = new MemoryEventBus();
  const store = new MemoryFolderStore();
  const titles = new Map<string, string>();
  const excluded: string[] = [];
  const bound: [string, string][] = [];
  const folders = new ProjectFolders({
    store,
    scopes,
    notebooks: { get: async (id) => (titles.has(id) ? { id, title: titles.get(id) as string } : undefined) },
    state,
    bus,
    disk,
    platform,
    probe: probe(opts.mode ?? 'sensitive'),
    home: () => opts.home ?? '/home/me',
    dataDir: () => opts.data ?? '/home/me/.ancile',
    excluded: async (p) => excluded.some((e) => p === e || p.startsWith(`${e}/`)),
    bind: async (p, n) => {
      bound.push([p, n]);
    },
    diskLimitMs: opts.limit ?? 30,
  });
  const events: Rig['events'] = [];
  bus.subscribe(0, (e) => events.push(e as Rig['events'][number]));
  return { folders, disk, scopes, state, bus, store, titles, excluded, bound, events };
}

const nb = (r: Rig, id: string, title = id, priv = false) => {
  r.titles.set(id, title);
  r.scopes.notebooks.add(id);
  if (priv) void r.scopes.setPrivate(id, true);
};

const codeOf = async (p: Promise<unknown>) => {
  try {
    await p;
  } catch (e) {
    return (e as AncileError).code;
  }
  return 'no error';
};

describe('setting a folder', () => {
  let r: Rig;
  beforeEach(() => {
    r = rig();
    nb(r, 'a', 'Garden notes');
    r.disk.dirs('/home/me/code/app', '/home/me/code', '/home/me');
  });

  it('stores the folder, tells the others and binds it for Claude Code imports', async () => {
    const f = await r.folders.set('a', { path: '/home/me/code/app' });
    expect(f).toMatchObject({
      path: '/home/me/code/app',
      state: 'ready',
      reach: 'whole',
      allowed_inside: [],
    });
    expect((await r.store.get('a'))?.path).toBe('/home/me/code/app');
    expect(r.bound).toEqual([['/home/me/code/app', 'a']]);
    expect(r.events).toMatchObject([
      { type: 'project_folder.changed', notebook_id: 'a', state: 'ready', path: '/home/me/code/app' },
    ]);
  });

  it('publishes project_folder.changed with no path when the folder is removed', async () => {
    await r.folders.set('a', { path: '/home/me/code/app' });
    r.events.length = 0;
    await r.folders.clear('a');
    expect(r.events).toMatchObject([{ type: 'project_folder.changed', notebook_id: 'a', path: null }]);
  });

  it('stores the real spelling of a link, not the typed path', async () => {
    r.disk.dirs('/mnt/projects/app');
    r.disk.links.set('/home/me/link-to-app', '/mnt/projects/app');
    r.disk.kinds.set('/home/me/link-to-app', 'dir');
    await r.folders.set('a', { path: '/home/me/link-to-app/' });
    expect((await r.store.get('a'))?.path).toBe('/mnt/projects/app');
  });

  it('expands ~ to the home folder', async () => {
    await r.folders.set('a', { path: '~/code/app' });
    expect((await r.store.get('a'))?.path).toBe('/home/me/code/app');
  });

  it('refuses a relative path as not found, saying to use a full path', async () => {
    const err = await r.folders.set('a', { path: 'code/app' }).catch((e) => e as AncileError);
    expect((err as AncileError).code).toBe('project_folder.not_found');
    expect((err as AncileError).detail).toMatch(/full path/);
  });

  it.each([
    ['a path that is not there', '/home/me/nope', 'project_folder.not_found'],
    ['a file', '/home/me/code/readme.md', 'project_folder.not_a_folder'],
    ['a folder it cannot open', '/home/me/locked', 'project_folder.unreadable'],
  ])('refuses %s with its own code', async (_n, path, code) => {
    r.disk.kinds.set('/home/me/code/readme.md', 'file');
    r.disk.kinds.set('/home/me/locked', 'unreadable');
    expect(await codeOf(r.folders.set('a', { path }))).toBe(code);
    expect(await r.store.get('a')).toBeUndefined();
    expect(r.bound).toEqual([]);
  });

  it('says unreachable when the disk does not answer within the limit', async () => {
    r.disk.dirs('/net/share/app');
    r.disk.hang.add('/net/share/app');
    expect(await codeOf(r.folders.set('a', { path: '/net/share/app' }))).toBe('project_folder.unreachable');
  });

  it('refuses a missing notebook', async () => {
    expect(await codeOf(r.folders.set('gone', { path: '/home/me/code/app' }))).toBe(
      'project_folder.not_found',
    );
  });

  it('removes the folder and says so', async () => {
    await r.folders.set('a', { path: '/home/me/code/app' });
    expect(await r.folders.clear('a')).toBe(true);
    expect(await r.folders.resolveProjectFolder({ notebookId: 'a' })).toBeNull();
    expect(await r.folders.clear('a')).toBe(false);
  });
});

describe('an absent drive is unreachable, not missing (Windows)', () => {
  it('tells a gone drive from a gone folder', async () => {
    const r = rig({ platform: 'win32', home: 'C:\\Users\\me', data: 'C:\\Users\\me\\.ancile' });
    nb(r, 'a');
    r.disk.dirs('C:\\', 'C:\\code');
    expect(await codeOf(r.folders.set('a', { path: 'C:\\code\\nope' }))).toBe('project_folder.not_found');
    expect(await codeOf(r.folders.set('a', { path: 'Z:\\code\\app' }))).toBe('project_folder.unreachable');
    expect(await codeOf(r.folders.set('a', { path: '\\\\nas\\share\\app' }))).toBe(
      'project_folder.unreachable',
    );
  });
});

describe('too broad, and Core’s own data', () => {
  it('refuses a drive root, the home folder and a folder that holds the home folder', async () => {
    const r = rig();
    nb(r, 'a');
    r.disk.dirs('/', '/home', '/home/me');
    for (const p of ['/', '/home/me', '/home']) {
      expect(await codeOf(r.folders.set('a', { path: p }))).toBe('project_folder.too_broad');
    }
    const w = rig({ platform: 'win32', home: 'C:\\Users\\me', data: 'C:\\Users\\me\\.ancile' });
    nb(w, 'a');
    w.disk.dirs('C:\\', 'C:\\Users', 'c:/users');
    expect(await codeOf(w.folders.set('a', { path: 'C:\\' }))).toBe('project_folder.too_broad');
    expect(await codeOf(w.folders.set('a', { path: 'c:/users' }))).toBe('project_folder.too_broad');
  });

  it('refuses the data folder, a folder inside it and a folder that holds it', async () => {
    const r = rig({ data: '/srv/work/ancile-data' });
    nb(r, 'a');
    r.disk.dirs('/srv/work/ancile-data', '/srv/work/ancile-data/db', '/srv/work', '/srv');
    for (const p of ['/srv/work/ancile-data', '/srv/work/ancile-data/db', '/srv/work']) {
      expect(await codeOf(r.folders.set('a', { path: p }))).toBe('project_folder.protected');
    }
  });

  it('protects with case ignored when the volume is unknown (a variant cannot slip past)', async () => {
    const r = rig({ data: '/srv/work/Ancile-Data', mode: 'unknown' });
    nb(r, 'a');
    r.disk.dirs('/srv/work/ancile-data/db');
    expect(await codeOf(r.folders.set('a', { path: '/srv/work/ancile-data/db' }))).toBe(
      'project_folder.protected',
    );
  });

  it('keeps case apart on a volume known to be case-sensitive', async () => {
    const r = rig({ data: '/srv/work/Ancile-Data', mode: 'sensitive' });
    nb(r, 'a');
    r.disk.dirs('/srv/work/ancile-data/db');
    expect(await r.folders.set('a', { path: '/srv/work/ancile-data/db' })).toMatchObject({ state: 'ready' });
  });

  it('refuses a folder inside one taken out of Claude Code', async () => {
    const r = rig();
    nb(r, 'a');
    r.excluded.push('/home/me/secret-project');
    r.disk.dirs('/home/me/secret-project/sub');
    expect(await codeOf(r.folders.set('a', { path: '/home/me/secret-project/sub' }))).toBe(
      'project_folder.protected',
    );
  });
});

describe('scope', () => {
  let r: Rig;
  beforeEach(() => {
    r = rig();
    nb(r, 'a');
    r.disk.dirs('/home/me/code/app', '/home/me/code/app/src', '/home/me/code/app/docs', '/home/me/other');
  });
  const narrow = (folders: string[]) => r.scopes.mergePatch('notebook', 'a', { folders });

  it('has the whole folder when the scope names no folders', async () => {
    const f = await r.folders.set('a', { path: '/home/me/code/app' });
    expect(f).toMatchObject({ reach: 'whole', allowed_inside: [] });
  });

  it('has the whole folder when it is inside an allowed folder', async () => {
    await narrow(['/home/me/code']);
    expect(await r.folders.set('a', { path: '/home/me/code/app' })).toMatchObject({ reach: 'whole' });
  });

  it('is limited to the allowed folders inside it when the scope is narrower', async () => {
    await narrow(['/home/me/code/app/src', '/home/me/code/app/docs']);
    const f = await r.folders.set('a', { path: '/home/me/code/app' });
    expect(f).toMatchObject({ state: 'ready', reach: 'limited' });
    expect(f.allowed_inside.sort()).toEqual(['/home/me/code/app/docs', '/home/me/code/app/src']);
    const live = await r.folders.resolveProjectFolder({ notebookId: 'a' });
    expect(live).toMatchObject({ reach: 'limited' });
  });

  it('refuses a folder outside the scope, and Allow this folder adds it (and only it)', async () => {
    await narrow(['/home/me/code']);
    expect(await codeOf(r.folders.set('a', { path: '/home/me/other' }))).toBe('project_folder.outside_scope');
    expect((await r.scopes.getPatch('notebook', 'a')).patch.folders).toEqual(['/home/me/code']);
    const f = await r.folders.set('a', { path: '/home/me/other', allow_in_scope: true });
    expect(f.state).toBe('ready');
    expect((await r.scopes.getPatch('notebook', 'a')).patch.folders).toEqual([
      '/home/me/code',
      '/home/me/other',
    ]);
  });

  it('does not touch the scope when the folder was already allowed', async () => {
    await narrow(['/home/me/code']);
    await r.folders.set('a', { path: '/home/me/code/app', allow_in_scope: true });
    expect((await r.scopes.getPatch('notebook', 'a')).patch.folders).toEqual(['/home/me/code']);
  });

  it('shows outside_scope when the scope is narrowed after the folder was set', async () => {
    await r.folders.set('a', { path: '/home/me/code/app' });
    await narrow(['/home/me/elsewhere']);
    expect(await r.folders.resolveProjectFolder({ notebookId: 'a' })).toMatchObject({
      state: 'outside_scope',
    });
    expect(await codeOf(r.folders.requireProjectFolder({ notebookId: 'a' }))).toBe(
      'project_folder.outside_scope',
    );
  });

  it('a case variant inside the scope is refused on a case-sensitive volume', async () => {
    const s = rig({ mode: 'sensitive' });
    nb(s, 'a');
    s.disk.dirs('/Work/app', '/work/app');
    await s.scopes.mergePatch('notebook', 'a', { folders: ['/Work'] });
    expect(await codeOf(s.folders.set('a', { path: '/work/app' }))).toBe('project_folder.outside_scope');
    expect(await s.folders.set('a', { path: '/Work/app' })).toMatchObject({ state: 'ready' });
  });

  it('a case variant inside the scope is allowed on a volume that ignores case', async () => {
    const s = rig({ mode: 'insensitive' });
    nb(s, 'a');
    s.disk.dirs('/work/app');
    await s.scopes.mergePatch('notebook', 'a', { folders: ['/Work'] });
    expect(await s.folders.set('a', { path: '/work/app' })).toMatchObject({ state: 'ready', reach: 'whole' });
  });

  it('an unknown volume is exact when it would allow', async () => {
    const s = rig({ mode: 'unknown' });
    nb(s, 'a');
    s.disk.dirs('/work/app');
    await s.scopes.mergePatch('notebook', 'a', { folders: ['/Work'] });
    expect(await codeOf(s.folders.set('a', { path: '/work/app' }))).toBe('project_folder.outside_scope');
  });

  it('Windows ignores case without asking the disk', async () => {
    const s = rig({
      platform: 'win32',
      mode: 'sensitive',
      home: 'C:\\Users\\me',
      data: 'C:\\Users\\me\\.ancile',
    });
    nb(s, 'a');
    s.disk.dirs('C:\\', 'c:\\work\\app');
    await s.scopes.mergePatch('notebook', 'a', { folders: ['C:\\Work'] });
    expect(await s.folders.set('a', { path: 'c:\\work\\app' })).toMatchObject({ state: 'ready' });
  });
});

describe('sharing a folder between notebooks', () => {
  let r: Rig;
  beforeEach(() => {
    r = rig();
    nb(r, 'a', 'Garden notes');
    nb(r, 'b', 'Allotment');
    nb(r, 'p', 'Diary', true);
    r.disk.dirs('/home/me/code/app', '/home/me/code/app/sub', '/home/me/code');
  });

  it('lets two notebooks of the same privacy share a folder, and says who else uses it', async () => {
    await r.folders.set('a', { path: '/home/me/code/app' });
    const f = await r.folders.set('b', { path: '/home/me/code/app' });
    expect(f.shared_with).toEqual([{ id: 'a', title: 'Garden notes' }]);
    const view = await r.folders.view('a');
    expect(view.folder?.shared_with).toEqual([{ id: 'b', title: 'Allotment' }]);
  });

  it('counts a folder inside or around another as shared', async () => {
    await r.folders.set('a', { path: '/home/me/code/app' });
    expect((await r.folders.set('b', { path: '/home/me/code/app/sub' })).shared_with).toHaveLength(1);
  });

  it('refuses a private notebook sharing with one that is not, either way round', async () => {
    await r.folders.set('a', { path: '/home/me/code/app' });
    expect(await codeOf(r.folders.set('p', { path: '/home/me/code/app' }))).toBe(
      'project_folder.private_overlap',
    );
    expect(await codeOf(r.folders.set('p', { path: '/home/me/code/app/sub' }))).toBe(
      'project_folder.private_overlap',
    );
    await r.folders.set('p', { path: '/home/me/code' }).catch(() => undefined);
    // and the other way: a folder inside a private notebook's folder
    const q = rig();
    nb(q, 'p', 'Diary', true);
    nb(q, 'a');
    q.disk.dirs('/home/me/code/diary', '/home/me/code/diary/x');
    await q.folders.set('p', { path: '/home/me/code/diary' });
    expect(await codeOf(q.folders.set('a', { path: '/home/me/code/diary/x' }))).toBe(
      'project_folder.private_overlap',
    );
  });

  it('lets two private notebooks share', async () => {
    nb(r, 'p2', 'Journal', true);
    await r.folders.set('p', { path: '/home/me/code/app' });
    expect((await r.folders.set('p2', { path: '/home/me/code/app' })).shared_with).toEqual([
      { id: 'p', title: 'Diary' },
    ]);
  });

  it('compares overlap with case ignored when the volume is unknown (protect)', async () => {
    const q = rig({ mode: 'unknown' });
    nb(q, 'p', 'Diary', true);
    nb(q, 'a');
    q.disk.dirs('/home/me/Diary', '/home/me/diary');
    await q.folders.set('p', { path: '/home/me/Diary' });
    expect(await codeOf(q.folders.set('a', { path: '/home/me/diary' }))).toBe(
      'project_folder.private_overlap',
    );
  });
});

describe('the resolver at the moment of use', () => {
  let r: Rig;
  beforeEach(async () => {
    r = rig();
    nb(r, 'a');
    r.disk.dirs('/home/me/code/app');
    await r.folders.set('a', { path: '/home/me/code/app' });
  });

  it('answers null for a notebook without a folder, a thread without a notebook, and nothing', async () => {
    nb(r, 'b');
    r.scopes.threads.set('t0', null);
    expect(await r.folders.resolveProjectFolder({ notebookId: 'b' })).toBeNull();
    expect(await r.folders.resolveProjectFolder({ threadId: 't0' })).toBeNull();
    expect(await r.folders.resolveProjectFolder({})).toBeNull();
    expect(await codeOf(r.folders.requireProjectFolder({ notebookId: 'b' }))).toBe('project_folder.not_set');
  });

  it('finds the notebook through the thread, whatever notebook the caller names', async () => {
    r.scopes.threads.set('t1', 'a');
    expect(await r.folders.resolveProjectFolder({ threadId: 't1', notebookId: 'zzz' })).toMatchObject({
      path: '/home/me/code/app',
      state: 'ready',
      case_mode: 'sensitive',
    });
  });

  it.each([
    ['moved or deleted', 'missing', 'project_folder.not_found'],
    ['replaced by a file', 'file', 'project_folder.not_a_folder'],
    ['no longer readable', 'unreadable', 'project_folder.unreadable'],
  ] as const)('a folder %s is %s, never a fallback', async (_n, kind, code) => {
    r.disk.kinds.set('/home/me/code/app', kind === 'missing' ? 'missing' : kind);
    const f = await r.folders.resolveProjectFolder({ notebookId: 'a' });
    expect(f?.state).toBe(kind === 'missing' ? 'missing' : kind === 'file' ? 'not_a_folder' : 'unreadable');
    expect(await codeOf(r.folders.requireProjectFolder({ notebookId: 'a' }))).toBe(code);
  });

  it('a disk that does not answer is unreachable, then ready again when it does', async () => {
    r.disk.hang.add('/home/me/code/app');
    expect((await r.folders.resolveProjectFolder({ notebookId: 'a' }))?.state).toBe('unreachable');
    r.disk.hang.clear();
    expect((await r.folders.resolveProjectFolder({ notebookId: 'a' }))?.state).toBe('ready');
  });

  it('is excluded once the folder lands inside an excluded Claude Code folder', async () => {
    r.excluded.push('/home/me/code');
    expect((await r.folders.resolveProjectFolder({ notebookId: 'a' }))?.state).toBe('excluded');
  });

  it('keeps the folder row when it is gone, so the header can offer to point elsewhere', async () => {
    r.disk.kinds.delete('/home/me/code/app');
    await r.folders.resolveProjectFolder({ notebookId: 'a' });
    expect((await r.store.get('a'))?.path).toBe('/home/me/code/app');
  });

  it('reports the git repository the folder is in', async () => {
    r.disk.git.set('/home/me/code/app', '/home/me/code');
    expect((await r.folders.view('a')).folder?.git).toEqual({ root: '/home/me/code' });
  });
});

describe('recent folders', () => {
  it('keeps each folder once, newest first, capped, and marks a gone one', async () => {
    const r = rig();
    nb(r, 'a');
    for (let i = 0; i < RECENT_CAP + 3; i++) r.disk.dirs(`/home/me/p${i}`);
    for (let i = 0; i < RECENT_CAP + 3; i++) await r.folders.set('a', { path: `/home/me/p${i}` });
    const stored = (await r.state.getUi(RECENT_KEY)) as string[];
    expect(stored).toHaveLength(RECENT_CAP);
    expect(stored[0]).toBe(`/home/me/p${RECENT_CAP + 1}`);
    // choosing an old one again moves it to the front, not twice into the list
    await r.folders.set('a', { path: '/home/me/p5' });
    const again = (await r.state.getUi(RECENT_KEY)) as string[];
    expect(again.filter((p) => p === '/home/me/p5')).toHaveLength(1);
    // the current folder is not offered, a deleted one is greyed
    r.disk.kinds.delete('/home/me/p13');
    const { recent } = await r.folders.view('a');
    expect(recent.map((x) => x.path)).not.toContain('/home/me/p5');
    expect(recent.find((x) => x.path === '/home/me/p13')).toMatchObject({
      exists: false,
      label: 'p13',
      source: 'recent',
    });
    expect(recent.length).toBeLessThanOrEqual(8);
  });

  it('counts two spellings of one folder once (unknown volume folds)', async () => {
    const r = rig({ mode: 'unknown' });
    await r.folders.remember('/home/me/App');
    await r.folders.remember('/home/me/app');
    expect(await r.state.getUi(RECENT_KEY)).toEqual(['/home/me/app']);
  });

  it('offers Claude Code folders and repositories after the recent ones, each once', async () => {
    const r = rig();
    nb(r, 'a');
    const f = new ProjectFolders({
      store: r.store,
      scopes: r.scopes,
      notebooks: { get: async (id) => ({ id, title: id }) },
      state: r.state,
      disk: r.disk,
      platform: 'linux',
      probe: probe('sensitive'),
      home: () => '/home/me',
      dataDir: () => '/home/me/.ancile',
      suggestions: async () => [
        { path: '/home/me/cc', source: 'claude_code' },
        { path: '/home/me/repo', source: 'repo' },
        { path: '/home/me/cc', source: 'repo' },
      ],
    });
    r.disk.dirs('/home/me/cc', '/home/me/repo', '/home/me/old');
    await f.remember('/home/me/old');
    const { recent } = await f.view('a');
    expect(recent.map((x) => [x.path, x.source])).toEqual([
      ['/home/me/old', 'recent'],
      ['/home/me/cc', 'claude_code'],
      ['/home/me/repo', 'repo'],
    ]);
  });
});

describe('binding a folder for Claude Code imports', () => {
  const make = (
    over: { excluded?: boolean; bound?: { cwd: string; notebook_id: string }[]; dismissed?: string[] } = {},
  ) => {
    const put: [string, string][] = [];
    const bind = importBinder({
      workspaceId: 'w',
      platform: 'linux',
      store: {
        projects: async () =>
          (over.bound ?? []).map((b) => ({ ...b, cwd_key: b.cwd, created_notebook: false })),
        putProject: async (_w, cwd, nb) => {
          put.push([cwd, nb]);
          return { cwd, cwd_key: cwd, notebook_id: nb, created_notebook: false };
        },
        dismissed: async () => new Set(over.dismissed ?? []),
      },
      excluded: async () => over.excluded ?? false,
    });
    return { bind, put };
  };

  it('binds a free folder', async () => {
    const { bind, put } = make();
    expect(await bind('/p/app', 'a')).toBe(true);
    expect(put).toEqual([['/p/app', 'a']]);
  });

  it('leaves a folder another notebook has alone', async () => {
    const { bind, put } = make({ bound: [{ cwd: '/p/app', notebook_id: 'b' }] });
    expect(await bind('/p/app', 'a')).toBe(false);
    expect(put).toEqual([]);
  });

  it('knows a folder already bound to this notebook', async () => {
    const { bind, put } = make({ bound: [{ cwd: '/p/app', notebook_id: 'a' }] });
    expect(await bind('/p/app', 'a')).toBe(true);
    expect(put).toEqual([]);
  });

  it('skips an excluded or dismissed folder', async () => {
    expect(await make({ excluded: true }).bind('/p/app', 'a')).toBe(false);
    const d = make({ dismissed: ['/p/app'] });
    expect(await d.bind('/p/app', 'a')).toBe(false);
    expect(d.put).toEqual([]);
  });
});
