/**
 * CD1a item 1: the language-server client and its manager, proved against a real child process (a fake server that
 * speaks LSP over stdio, `fake-lsp.mjs`). Held: one server per project root and language, started on first use and
 * registered with the stray-process registry; until it is ready the caller is told to answer from text search; a
 * request that is not answered times out with a typed error and leaves the server usable; a server that dies
 * mid-call is restarted once and, if it dies again, marked crashed; an idle server is stopped.
 */
import { existsSync, readFileSync } from 'node:fs';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { AncileError } from '@nvx/contracts';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { LspManager, type ManagerDeps } from '../../src/codeintel/manager';
import { OwnedProcesses } from '../../src/guard/strays';

const FAKE = fileURLToPath(new URL('./fake-lsp.mjs', import.meta.url));

let dir: string;
let managers: LspManager[] = [];
const alive = (pid: number | undefined) => {
  if (!pid) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'cd1a-mgr-'));
  await mkdir(join(dir, 'src'), { recursive: true });
  await writeFile(
    join(dir, 'src', 'a.ts'),
    'export function greet(name) {\n  return name;\n}\ngreet("x");\n',
  );
});
afterEach(async () => {
  for (const m of managers) await m.stopAll();
  managers = [];
  await rm(dir, { recursive: true, force: true });
});

function make(env: Record<string, string> = {}, extra: Partial<ManagerDeps> = {}) {
  const owned = new OwnedProcesses();
  const log = join(dir, 'lsp.log');
  const m = new LspManager({
    programs: async () => ({
      command: process.execPath,
      args: [FAKE],
      env: { FAKE_LSP_LOG: log, ...env },
    }),
    enabled: () => true,
    owned,
    requestMs: 600,
    initMs: 5000,
    waitMs: 3000,
    ...extra,
  });
  managers.push(m);
  return { m, owned, log };
}
const received = (log: string) =>
  existsSync(log) ? readFileSync(log, 'utf8').split('\n').filter(Boolean) : [];
const pos = { line: 0, character: 20 };

describe('the manager starts one server per root, on first use', () => {
  it('starts on the first call, reuses it, and registers the child as a stray-watched process', async () => {
    const { m, owned, log } = make();
    const a = await m.acquire('typescript', dir);
    expect(a.state).toBe('ready');
    if (a.state !== 'ready') return;
    const b = await m.acquire('typescript', dir);
    expect(b.state === 'ready' && b.client === a.client).toBe(true);
    expect(received(log).filter((x) => x === 'initialize')).toHaveLength(1);
    const procs = owned.alive();
    expect(procs).toHaveLength(1);
    expect(procs[0]?.owner).toBe(`lsp:typescript:${dir}`);
    // A request goes through to the real child and back.
    const defs = await a.client.definition(join(dir, 'src', 'a.ts'), 'export function greet(name) {\n', pos);
    expect(defs[0]?.range.start.line).toBe(0);
  });

  it('tells a server that asks to change a file that it may not: edits go through the gate', async () => {
    const { m, log } = make({ FAKE_LSP_APPLY_EDIT: '1' });
    const a = await m.acquire('typescript', dir);
    expect(a.state).toBe('ready');
    await sleep(300);
    const said = received(log).find((l) => l.startsWith('response:')) ?? '';
    expect(JSON.parse(said.slice('response:'.length))).toMatchObject({ applied: false });
  });

  it('a second root gets its own server', async () => {
    const other = await mkdtemp(join(tmpdir(), 'cd1a-mgr2-'));
    try {
      const { m, owned } = make();
      await m.acquire('typescript', dir);
      await m.acquire('typescript', other);
      expect(owned.alive()).toHaveLength(2);
      await m.stopAll();
    } finally {
      await rm(other, { recursive: true, force: true });
    }
  });

  it('says "off" and starts nothing when the server is not turned on', async () => {
    const { m, owned } = make({}, { enabled: () => false });
    const a = await m.acquire('typescript', dir);
    expect(a.state).toBe('off');
    expect(owned.alive()).toHaveLength(0);
  });

  it('says "off" when no program can be found (nothing installed, nothing on the PATH)', async () => {
    const { m } = make({}, { programs: async () => null });
    const a = await m.acquire('typescript', dir);
    expect(a.state).toBe('off');
  });
});

describe('a server that is slow to start does not hold the caller', () => {
  it('answers "starting" after the wait, keeps starting in the background, and is ready on the next call', async () => {
    const { m } = make({ FAKE_LSP_INIT_DELAY: '700' }, { waitMs: 100 });
    const first = await m.acquire('typescript', dir);
    expect(first.state).toBe('starting');
    expect(m.view('typescript').state).toBe('starting');
    await sleep(900);
    const second = await m.acquire('typescript', dir);
    expect(second.state).toBe('ready');
    expect(m.view('typescript').state).toBe('ready');
  });
});

describe('timeouts and crashes', () => {
  it('a request nobody answers times out with a typed error, and the server still works', async () => {
    const { m } = make({ FAKE_LSP_HANG: 'textDocument/hover' });
    const a = await m.acquire('typescript', dir);
    if (a.state !== 'ready') throw new Error('not ready');
    const file = join(dir, 'src', 'a.ts');
    const t0 = Date.now();
    const err = await a.client.hover(file, 'export function greet(name) {\n', pos).catch((e: unknown) => e);
    expect(Date.now() - t0).toBeLessThan(2500);
    expect(err).toBeInstanceOf(AncileError);
    expect((err as AncileError).code).toBe('code.timed_out');
    expect(await a.client.definition(file, 'export function greet(name) {\n', pos)).toHaveLength(1);
  });

  it('a server that dies mid-call is restarted once, then marked crashed', async () => {
    const { m, owned } = make({ FAKE_LSP_CRASH: 'textDocument/references' });
    const first = await m.acquire('typescript', dir);
    if (first.state !== 'ready') throw new Error('not ready');
    const pid1 = first.client.pid;
    const file = join(dir, 'src', 'a.ts');
    const err1 = await first.client.references(file, 'x', pos).catch((e: unknown) => e);
    expect((err1 as AncileError).code).toBe('code.server_crashed');
    // Restarted once: the next acquire gives a working server on another process.
    const second = await m.acquire('typescript', dir);
    expect(second.state).toBe('ready');
    if (second.state !== 'ready') return;
    expect(second.client.pid).not.toBe(pid1);
    expect(alive(pid1)).toBe(false);
    // It dies again on the same call: no second restart, the card says crashed.
    const err2 = await second.client.references(file, 'x', pos).catch((e: unknown) => e);
    expect((err2 as AncileError).code).toBe('code.server_crashed');
    const third = await m.acquire('typescript', dir);
    expect(third.state).toBe('crashed');
    expect(m.view('typescript').state).toBe('crashed');
    expect(m.view('typescript').detail).toMatch(/stopped|crash/i);
    await sleep(300);
    expect(owned.alive()).toHaveLength(0);
  });

  it('a crash that happens once is recovered by the restart', async () => {
    const { m } = make({ FAKE_LSP_CRASH: 'textDocument/references', FAKE_LSP_CRASH_ONCE: join(dir, 'once') });
    const a = await m.acquire('typescript', dir);
    if (a.state !== 'ready') throw new Error('not ready');
    await a.client.references(join(dir, 'src', 'a.ts'), 'x', pos).catch(() => undefined);
    // The crash happened once; the restart works and a second call goes through.
    const b = await m.acquire('typescript', dir);
    expect(b.state).toBe('ready');
    if (b.state !== 'ready') return;
    expect(await b.client.references(join(dir, 'src', 'a.ts'), 'greet(1)', pos)).toBeDefined();
  });
});

describe('idle servers are stopped', () => {
  it('stops a server unused for the idle time and ends its stray owner', async () => {
    let now = 1_000_000;
    const { m, owned } = make({}, { idleMs: 60_000, now: () => now });
    const a = await m.acquire('typescript', dir);
    if (a.state !== 'ready') throw new Error('not ready');
    const pid = a.client.pid;
    now += 30_000;
    await m.sweep();
    expect(alive(pid)).toBe(true);
    now += 40_000;
    await m.sweep();
    await sleep(200);
    expect(alive(pid)).toBe(false);
    expect(owned.alive()).toHaveLength(0);
    // The next use starts a new one.
    const b = await m.acquire('typescript', dir);
    expect(b.state).toBe('ready');
    expect(b.state === 'ready' && b.client.pid !== pid).toBe(true);
  });
});
