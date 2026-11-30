/**
 * RP2b: the places reach is plugged into, with the real parts. The project folder every consumer asks for
 * includes the linked folders (and says which are read only); setting a folder tells reach; the system prompt
 * names the linked folders and says which are read only, and says nothing new when there are none.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { noteAnswerWork, projectFolderLine } from '../../src/conductor/turnHooks';
import { MemoryFolderStore, ProjectFolders } from '../../src/notebooks/folder';
import { personMessage } from '../../src/reach/hooks';
import { MemoryScopeStore } from '../../src/scopes';
import { MemoryStateStore } from '../../src/state/routes';
import { projectFolderFor, taskWorkHooks } from '../../src/wiring/qf15';
import { type World, world } from './fixture';

let w: World;
afterEach(() => w?.cleanup());

const rig = () => {
  const scopes = new MemoryScopeStore();
  scopes.notebooks.add('nb_app');
  const folders = new ProjectFolders({
    store: new MemoryFolderStore(),
    scopes,
    notebooks: { get: async (id) => (id === 'nb_app' ? { id, title: 'App' } : undefined) },
    state: new MemoryStateStore(),
    dataDir: () => w.data,
    home: () => w.home,
  });
  return folders;
};

describe('the project folder every consumer asks for', () => {
  it('is the folder alone when nothing is linked, and gains the linked folders as roots when something is', async () => {
    w = world();
    const folders = rig();
    await folders.set('nb_app', { path: w.app, allow_in_scope: true });
    const find = projectFolderFor(() => folders);
    expect(await find('nb_app')).toEqual({ dir: w.app, roots: [w.app] });
    folders.linkedFor = async () => [
      { path: w.payments, mode: 'read' },
      { path: w.billing, mode: 'write' },
    ];
    expect(await find('nb_app')).toEqual({
      dir: w.app,
      roots: [w.app, w.payments, w.billing],
      linked: [
        { path: w.payments, mode: 'read' },
        { path: w.billing, mode: 'write' },
      ],
    });
    // A provider that fails leaves the folder as it was.
    folders.linkedFor = async () => {
      throw new Error('store down');
    };
    expect(await find('nb_app')).toEqual({ dir: w.app, roots: [w.app] });
  });

  it('setting a folder tells reach, once, with the notebook', async () => {
    w = world();
    const folders = rig();
    const told: string[] = [];
    folders.afterSet = (nb) => void told.push(nb);
    await folders.set('nb_app', { path: w.app, allow_in_scope: true });
    expect(told).toEqual(['nb_app']);
  });

  it('lists every notebook’s folder for reach', async () => {
    w = world();
    const folders = rig();
    await folders.set('nb_app', { path: w.app, allow_in_scope: true });
    expect(await folders.mainFolders()).toEqual([{ notebookId: 'nb_app', path: w.app }]);
  });
});

describe('the person’s own message, heard after the turn', () => {
  const turn = (typed: boolean) => ({
    input: { userMessageId: 'm1', typedByPerson: typed, threadId: 'thr_h', notebookId: 'nb_app' },
    parts: [{ type: 'text', text: 'ok' }] as never,
  });
  const repo = {
    getMessage: async () => ({ parts: [{ type: 'text', text: 'Build this off the payments-api project' }] }),
  };
  const work = () =>
    taskWorkHooks({ afterAnswer: async () => undefined, toolSettled: async () => undefined } as never);
  const log = { warn: () => undefined };

  afterEach(() => personMessage.set(null));

  it('words the person typed can name a folder; a turn nobody typed has none', async () => {
    w = world();
    w.state.tier = 'manual';
    const done: Promise<unknown>[] = [];
    personMessage.set((m) => void done.push(w.svc.fromMessage(m)));
    await noteAnswerWork(work(), repo as never, 'run_h', turn(false), log);
    expect(done.length).toBe(0);
    await noteAnswerWork(work(), repo as never, 'run_h', turn(true), log);
    expect(done.length).toBe(1);
    await Promise.all(done);
    expect((await w.store.offers('nb_app')).map((o) => [o.label, o.origin, o.state])).toEqual([
      ['payments-api', 'message', 'offered'],
    ]);
  });

  it('a run that has read outside text offers nothing, even from the person’s words', async () => {
    w = world();
    w.state.tainted = true;
    const done: Promise<unknown>[] = [];
    personMessage.set((m) => void done.push(w.svc.fromMessage(m)));
    await noteAnswerWork(work(), repo as never, 'run_h', turn(true), log);
    await Promise.all(done);
    expect(await w.store.offers('nb_app')).toEqual([]);
    expect(await w.store.links('nb_app')).toEqual([]);
  });

  it('hearing never breaks a turn', async () => {
    w = world();
    personMessage.set(() => {
      throw new Error('listener broke');
    });
    await expect(noteAnswerWork(work(), repo as never, 'run_h', turn(true), log)).resolves.toBeUndefined();
  });
});

describe('what the model is told', () => {
  it('names the linked folders and which are read only, and the scratch folder; with no link, nothing changes', () => {
    const base = projectFolderLine({ dir: 'C:\\code\\app' });
    expect(base).toBe(
      "Project folder: this notebook's project folder is C:/code/app. File tools and the terminal start there, so a relative path or a command without a folder means that folder, not the shared /workspace. Work inside it.",
    );
    expect(projectFolderLine({ dir: 'C:\\code\\app' }, 'thr_1')).toBe(base);
    const line = projectFolderLine(
      {
        dir: 'C:\\code\\app',
        linked: [
          { path: 'C:\\code\\payments-api', mode: 'read' },
          { path: 'C:\\code\\shared-lib', mode: 'write' },
        ],
      },
      'thr_1',
    );
    expect(line).toContain('C:/code/payments-api (read only)');
    expect(line).toContain('C:/code/shared-lib (read and write)');
    expect(line).toContain('asks the person before any change');
    expect(line).toContain('/workspace/scratch/thr_1');
  });
});
