/**
 * ------------------------------------------------------------------
 *  Title    |  Tabs that come back after a restart (TS3)
 *  Ref      |  docs/terminal.md (Tabs after a restart)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  A restart brings each of Your shell's tabs back as a
 *           |  fresh shell in the same folder, in order, saying it
 *           |  was restored, and never runs a program again. Agent
 *           |  and sign-in tabs do not come back. A folder that is
 *           |  gone opens the home folder and says so. A write cut
 *           |  short leaves the old file whole; a damaged file is no
 *           |  tabs. Closing a tab forgets it.
 * ------------------------------------------------------------------
 */

import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { TerminalManager } from '../../src/terminal/manager';
import { MAX_RESTORED_TABS, TabStore, tabsPath } from '../../src/terminal/restore';
import { gateIn } from '../redteam/harness';
import { FakeHelper } from './fake-helper';

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'ts3-restore-'));
});
afterEach(() => rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 }));

async function boot(opts: { gone?: string[]; store?: TabStore } = {}) {
  const helper = new FakeHelper();
  const gate = await gateIn('balanced');
  const store = opts.store ?? new TabStore(tabsPath(dir));
  const terminals = new TerminalManager({
    helper,
    gateFor: () => gate,
    folderFor: async (id) => (id === 'nb_proj' ? { path: '/project', state: 'ready' } : null),
    dataDir: dir,
    identity: { userId: 'u', workspaceId: 'w' },
    platform: 'linux',
    env: { SHELL: '/bin/sh', HOME: '/home/t' },
    home: () => '/home/t',
    isDir: (p) => !(opts.gone ?? []).includes(p),
    writeFiles: false,
    tabs: store,
  });
  return { helper, terminals, store };
}

describe('the saved file', () => {
  it('is written whole by a rename, and read back in order', () => {
    const store = new TabStore(tabsPath(dir));
    expect(
      store.save([
        { title: 'Your shell', cwd: '/a' },
        { title: 'Your shell', cwd: null },
      ]),
    ).toBe(true);
    expect(store.load()).toEqual([
      { title: 'Your shell', cwd: '/a' },
      { title: 'Your shell', cwd: null },
    ]);
    expect(existsSync(`${tabsPath(dir)}.tmp`)).toBe(false);
  });

  it('a write interrupted mid-save leaves the old file readable', () => {
    const file = tabsPath(dir);
    const good = new TabStore(file);
    good.save([{ title: 'Your shell', cwd: '/old' }]);
    // The new content is written to the temporary file, then the rename fails (power cut, a locked file).
    const cut = new TabStore(file, {
      write: (p, d) => writeFileSync(p, d.slice(0, 10), 'utf8'),
      rename: () => {
        throw new Error('cut short');
      },
    });
    expect(cut.save([{ title: 'Your shell', cwd: '/new' }])).toBe(false);
    expect(new TabStore(file).load()).toEqual([{ title: 'Your shell', cwd: '/old' }]);
    expect(existsSync(`${file}.tmp`)).toBe(false);
  });

  it('a leftover temporary file from a crash is ignored and removed', () => {
    const file = tabsPath(dir);
    const store = new TabStore(file);
    store.save([{ title: 'Your shell', cwd: '/a' }]);
    writeFileSync(`${file}.tmp`, '{"tabs": [{"cwd": "/half');
    expect(store.load()).toEqual([{ title: 'Your shell', cwd: '/a' }]);
    expect(existsSync(`${file}.tmp`)).toBe(false);
  });

  it('a missing, empty or damaged file is no tabs and never throws', () => {
    const file = tabsPath(dir);
    const store = new TabStore(file);
    expect(store.load()).toEqual([]);
    store.save([]);
    writeFileSync(file, '');
    expect(store.load()).toEqual([]);
    writeFileSync(file, '{not json');
    expect(store.load()).toEqual([]);
    writeFileSync(file, JSON.stringify({ tabs: [null, 5, { title: 3, cwd: 7 }, { cwd: '/ok' }] }));
    expect(store.load()).toEqual([
      { title: 'Your shell', cwd: null },
      { title: 'Your shell', cwd: '/ok' },
    ]);
  });

  it('never holds more than a few tabs', () => {
    const file = tabsPath(dir);
    new TabStore(file).save([]);
    writeFileSync(file, JSON.stringify({ tabs: Array.from({ length: 50 }, (_, i) => ({ cwd: `/p${i}` })) }));
    expect(new TabStore(file).load()).toHaveLength(MAX_RESTORED_TABS);
  });
});

describe('after a restart', () => {
  it('each shell tab returns in its folder and order, says it was restored, and nothing is typed', async () => {
    const first = await boot();
    const a = await first.terminals.openShell({ notebookId: 'nb_proj' });
    const b = await first.terminals.openShell({});
    first.helper.print(a.id, 'secret output that must not be kept\r\n');
    first.helper.print(a.id, '\u001b]133;C;cnVuLWRlcGxveQ==\u0007'); // a program is running in the first tab
    first.terminals.shutdown();

    const second = await boot();
    expect(await second.terminals.restore()).toBe(2);
    const tabs = second.terminals.list();
    expect(tabs.map((t) => t.cwd)).toEqual(['/project', '/home/t']);
    expect(tabs.every((t) => t.restored === true && t.kind === 'shell' && t.state === 'running')).toBe(true);
    expect(tabs.every((t) => t.running === null)).toBe(true);
    // A fresh shell: it was opened, and nothing was typed into it (no program is run again).
    expect(second.helper.opened).toHaveLength(2);
    expect(second.helper.typed).toEqual([]);
    // Neither the output nor the command word was kept on disk.
    const raw = readFileSync(tabsPath(dir), 'utf8');
    expect(raw).not.toContain('secret output');
    expect(raw).not.toContain('run-deploy');
    expect(b.id).not.toBe(tabs[1]?.id);
  });

  it('agent tabs and sign-in tabs do not come back', async () => {
    const first = await boot();
    await first.terminals.openShell({});
    first.terminals.agentTab({ runId: 'run_1', title: 'Haiku, run 0001' }).write('hi\n');
    await first.terminals.openProgram({
      title: 'Sign in',
      cmd: 'x',
      args: [],
      env: {},
      cwd: dir,
      engineId: 'e',
    });
    first.terminals.shutdown();
    const saved = JSON.parse(readFileSync(tabsPath(dir), 'utf8')) as { tabs: unknown[] };
    expect(saved.tabs).toHaveLength(1);
    const second = await boot();
    expect(await second.terminals.restore()).toBe(1);
    expect(second.terminals.list().map((t) => t.kind)).toEqual(['shell']);
  });

  it('a folder that is gone opens the home folder and says so', async () => {
    const first = await boot();
    await first.terminals.openShell({ notebookId: 'nb_proj' });
    first.terminals.shutdown();
    const second = await boot({ gone: ['/project'] });
    expect(await second.terminals.restore()).toBe(1);
    expect(second.terminals.list()[0]).toMatchObject({
      cwd: '/home/t',
      restored: true,
      restored_folder_missing: true,
    });
  });

  it('a tab that was closed is forgotten, and a shell that ended is not brought back', async () => {
    const first = await boot();
    const a = await first.terminals.openShell({});
    const b = await first.terminals.openShell({});
    await first.terminals.openShell({ notebookId: 'nb_proj' });
    first.terminals.close(a.id);
    first.helper.exit(b.id, 0);
    first.terminals.close(await first.terminals.openShell({}).then((t) => t.id)); // persist again after the exit
    first.terminals.shutdown();
    const second = await boot();
    await second.terminals.restore();
    expect(second.terminals.list().map((t) => t.cwd)).toEqual(['/project']);
  });

  it('with the helper missing nothing is restored and nothing throws', async () => {
    const first = await boot();
    await first.terminals.openShell({});
    first.terminals.shutdown();
    const second = await boot();
    second.helper.state = { state: 'missing', hint: 'x' };
    expect(await second.terminals.restore()).toBe(0);
    second.helper.state = { state: 'ok' };
    second.helper.startError = new Error('no');
    expect(await second.terminals.restore()).toBe(0);
  });

  it('restoring does not overwrite the saved list until it is done', async () => {
    const file = tabsPath(dir);
    new TabStore(file).save([
      { title: 'Your shell', cwd: '/a' },
      { title: 'Your shell', cwd: '/b' },
      { title: 'Your shell', cwd: '/c' },
    ]);
    const second = await boot();
    await second.terminals.restore();
    expect((JSON.parse(readFileSync(file, 'utf8')) as { tabs: unknown[] }).tabs).toHaveLength(3);
  });

  it('without a store the manager behaves as before', async () => {
    const helper = new FakeHelper();
    const gate = await gateIn('balanced');
    const t = new TerminalManager({
      helper,
      gateFor: () => gate,
      folderFor: async () => null,
      dataDir: dir,
      identity: { userId: 'u', workspaceId: 'w' },
      platform: 'linux',
      env: { SHELL: '/bin/sh' },
      home: () => '/h',
      isDir: () => true,
      writeFiles: false,
    });
    expect(await t.restore()).toBe(0);
    expect((await t.openShell({})).restored).toBe(false);
  });
});
