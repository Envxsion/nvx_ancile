/**
 * CD1b item 1: ast-grep in the catalogue. The release host is a fake that serves a small zip made here, so nothing
 * is downloaded and no ast-grep ever runs. Held: ast-grep is a catalogue entry with a pin and a hash for every
 * platform, next to (not among) the language servers; its size is known before anything is fetched; it is fetched
 * only on Turn on, its sha256 decides what is used, and a download that fails the check leaves nothing behind; a
 * program already on the PATH is offered as "Found on this computer" and used with no download (and the Linux `sg`
 * that is not ast-grep is not offered); the Settings card sees it as one more row that is off, installing or ready.
 */
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { deflateRawSync } from 'node:zlib';
import { AncileError } from '@nvx/contracts';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AST_GREP, PROGRAMS, SERVERS, type ServerDef } from '../../src/codeintel/catalogue';
import { LspInstaller } from '../../src/codeintel/install';
import { CodeServers } from '../../src/codeintel/servers';
import type { FetchLike } from '../../src/engines/runtime-fetch';

const sha256 = (b: Buffer) => createHash('sha256').update(b).digest('hex');

/** A zip of stored or deflated files, enough for unzipOne. */
function zipOf(files: { name: string; data: Buffer }[]): Buffer {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const f of files) {
    const data = deflateRawSync(f.data);
    const local = Buffer.alloc(30 + f.name.length);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(8, 8);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(f.data.length, 22);
    local.writeUInt16LE(f.name.length, 26);
    local.write(f.name, 30);
    const central = Buffer.alloc(46 + f.name.length);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(8, 10);
    central.writeUInt32LE(data.length, 20);
    central.writeUInt32LE(f.data.length, 24);
    central.writeUInt16LE(f.name.length, 28);
    central.writeUInt32LE(offset, 42);
    central.write(f.name, 46);
    locals.push(local, data);
    centrals.push(central);
    offset += local.length + data.length;
  }
  const dir = Buffer.concat(centrals);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(files.length, 8);
  eocd.writeUInt16LE(files.length, 10);
  eocd.writeUInt32LE(dir.length, 12);
  eocd.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, dir, eocd]);
}

const URL_ = 'https://github.test/ast-grep/app.zip';
const PROGRAM = Buffer.from('pretend ast-grep');

/** The catalogue's ast-grep with a pin that matches the zip made here, for the platform given. */
function defFor(zip: Buffer, platform: 'win32-x64' | 'linux-x64', hash = sha256(zip)): ServerDef {
  return {
    ...AST_GREP,
    install: {
      kind: 'release',
      label: 'ast-grep fixture',
      binary: 'ast-grep',
      assets: { [platform]: { url: URL_, sha256: hash, bytes: zip.length, format: 'zip' } },
    },
  };
}

const serve =
  (body: Buffer, calls: string[] = []): FetchLike =>
  async (url) => {
    calls.push(url);
    return url === URL_
      ? new Response(new Uint8Array(body), { status: 200 })
      : new Response('no', { status: 404 });
  };

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'cd1b-inst-'));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

const installer = (extra: Partial<ConstructorParameters<typeof LspInstaller>[0]>) =>
  new LspInstaller({ dir: join(dir, 'ci'), platform: 'win32-x64', pathDirs: () => [], ...extra });

describe('ast-grep is in the catalogue', () => {
  it('is its own entry beside the four language servers, which stay the only ones that run as servers', () => {
    expect(SERVERS.map((s) => s.id)).toEqual(['typescript', 'python', 'rust', 'go']);
    expect(PROGRAMS.map((s) => s.id)).toEqual(['typescript', 'python', 'rust', 'go', 'ast-grep']);
    expect(AST_GREP.extensions).toEqual({});
    expect(AST_GREP.onPath.names).toEqual(['ast-grep', 'sg']);
  });

  it('has a pin and a sha256 for every platform, on the maker’s own release page', () => {
    const i = AST_GREP.install;
    expect(i.kind).toBe('release');
    if (i.kind !== 'release') return;
    expect(Object.keys(i.assets).sort()).toEqual([
      'darwin-arm64',
      'darwin-x64',
      'linux-arm64',
      'linux-x64',
      'win32-arm64',
      'win32-x64',
    ]);
    for (const a of Object.values(i.assets)) {
      expect(a.sha256).toMatch(/^[0-9a-f]{64}$/);
      expect(a.url.startsWith('https://github.com/ast-grep/ast-grep/releases/download/')).toBe(true);
      expect(a.format).toBe('zip');
      expect(a.bytes).toBeGreaterThan(1_000_000);
    }
  });

  it('knows its size before anything is fetched, and fetches nothing to say so', async () => {
    const calls: string[] = [];
    const inst = installer({ fetch: serve(Buffer.alloc(0), calls) });
    const d = await inst.describe('ast-grep');
    expect(d.sizeBytes).toBe(16_612_321);
    expect(d.fetched).toBe(false);
    expect(d.canFetch).toBe(true);
    expect(calls).toEqual([]);
  });
});

describe('Turn on fetches the pinned copy', () => {
  it('checks the sha256, takes the program out of the zip and offers it (Windows)', async () => {
    const zip = zipOf([
      { name: 'ast-grep.exe', data: PROGRAM },
      { name: 'sg.exe', data: Buffer.from('the other name') },
    ]);
    const calls: string[] = [];
    const inst = installer({ servers: [defFor(zip, 'win32-x64')], fetch: serve(zip, calls) });
    expect(inst.enabled('ast-grep')).toBe(false);
    await inst.turnOn('ast-grep');
    expect(calls).toEqual([URL_]);
    expect(inst.enabled('ast-grep')).toBe(true);
    expect(inst.sourceOf('ast-grep')).toBe('fetched');
    const launch = await inst.program('ast-grep');
    expect(launch?.command).toMatch(/ast-grep\.exe$/);
    expect(launch?.args).toEqual([]);
    expect((await readFile(launch?.command as string)).toString()).toBe('pretend ast-grep');
  });

  it('takes the program with no .exe out of a macOS or Linux zip', async () => {
    const zip = zipOf([
      { name: 'ast-grep', data: PROGRAM },
      { name: 'sg', data: Buffer.from('the other name') },
    ]);
    const inst = installer({ platform: 'linux-x64', servers: [defFor(zip, 'linux-x64')], fetch: serve(zip) });
    await inst.turnOn('ast-grep');
    const launch = await inst.program('ast-grep');
    expect(launch?.command).toMatch(/ast-grep$/);
    expect(launch?.command).not.toMatch(/\.exe$/);
    expect((await readFile(launch?.command as string)).toString()).toBe('pretend ast-grep');
  });

  it('is off until turned on: nothing is fetched and no program is offered', async () => {
    const zip = zipOf([{ name: 'ast-grep.exe', data: PROGRAM }]);
    const calls: string[] = [];
    const inst = installer({ servers: [defFor(zip, 'win32-x64')], fetch: serve(zip, calls) });
    await inst.load();
    expect(await inst.program('ast-grep')).toBeNull();
    expect(calls).toEqual([]);
  });

  it('refuses a download that is not the pinned file, uses nothing from it, and leaves nothing behind', async () => {
    const zip = zipOf([{ name: 'ast-grep.exe', data: PROGRAM }]);
    const other = zipOf([{ name: 'ast-grep.exe', data: Buffer.from('something else') }]);
    const inst = installer({ servers: [defFor(zip, 'win32-x64')], fetch: serve(other) });
    const err = await inst.turnOn('ast-grep').catch((e: unknown) => e);
    expect(err).toBeInstanceOf(AncileError);
    expect((err as AncileError).code).toBe('code.install_failed');
    expect(inst.enabled('ast-grep')).toBe(false);
    expect(await inst.program('ast-grep')).toBeNull();
    expect(existsSync(join(dir, 'ci', 'servers', 'ast-grep', 'ast-grep_fixture'))).toBe(false);
  });

  it('refuses a zip that does not hold the program', async () => {
    const zip = zipOf([{ name: 'README.md', data: Buffer.from('hello') }]);
    const inst = installer({ servers: [defFor(zip, 'win32-x64')], fetch: serve(zip) });
    const err = await inst.turnOn('ast-grep').catch((e: unknown) => e);
    expect((err as AncileError).code).toBe('code.install_failed');
    expect(inst.enabled('ast-grep')).toBe(false);
  });
});

/** A program on a PATH folder that prints `says` when asked its version (and exits 0), or exits with 1. */
async function program(bin: string, name: string, says: string, exitCode = 0): Promise<void> {
  await mkdir(bin, { recursive: true });
  const win = process.platform === 'win32';
  const file = join(bin, win ? `${name}.cmd` : name);
  await writeFile(
    file,
    win ? `@echo ${says}\r\n@exit /b ${exitCode}\r\n` : `#!/bin/sh\necho "${says}"\nexit ${exitCode}\n`,
  );
  if (!win) await chmod(file, 0o755);
}

describe('Found on this computer', () => {
  it('offers ast-grep on the PATH and uses it without fetching anything', async () => {
    const bin = join(dir, 'path');
    await program(bin, 'ast-grep', 'ast-grep 0.51.3');
    const calls: string[] = [];
    const inst = installer({
      fetch: serve(Buffer.alloc(0), calls),
      pathDirs: () => [bin],
      pathExt: () => ['.cmd'],
      allowScripts: true,
    });
    expect((await inst.describe('ast-grep')).foundOnPath).toBe(true);
    await inst.turnOn('ast-grep');
    expect(inst.sourceOf('ast-grep')).toBe('found');
    expect((await inst.program('ast-grep'))?.command).toMatch(/ast-grep(\.cmd)?$/);
    expect(calls).toEqual([]);
  });

  it('offers the short name `sg` when it says it is ast-grep', async () => {
    const bin = join(dir, 'sgonly');
    await program(bin, 'sg', 'ast-grep 0.51.3');
    const inst = installer({ pathDirs: () => [bin], pathExt: () => ['.cmd'], allowScripts: true });
    expect((await inst.describe('ast-grep')).foundOnPath).toBe(true);
  });

  it('does not offer a different program that is also called sg (Linux has one for groups)', async () => {
    const bin = join(dir, 'shadow');
    await program(bin, 'sg', 'sg: usage: sg group [command]');
    const inst = installer({ pathDirs: () => [bin], pathExt: () => ['.cmd'], allowScripts: true });
    expect((await inst.describe('ast-grep')).foundOnPath).toBe(false);
    const err = await inst.turnOn('ast-grep', 'found').catch((e: unknown) => e);
    expect((err as AncileError).code).toBe('code.install_failed');
    expect(inst.enabled('ast-grep')).toBe(false);
  });

  it.skipIf(process.platform !== 'win32')(
    'does not offer a command script (an npm install) on Windows: a pattern cannot be passed through one safely',
    async () => {
      const bin = join(dir, 'npmbin');
      await program(bin, 'ast-grep', 'ast-grep 0.51.3');
      const inst = installer({ pathDirs: () => [bin], pathExt: () => ['.cmd'] });
      const d = await inst.describe('ast-grep');
      expect(d.foundOnPath).toBe(false);
      // The card then offers the pinned download, which is a real program.
      expect(d.canFetch).toBe(true);
    },
  );

  it('does not offer one that exits with an error when asked its version', async () => {
    const bin = join(dir, 'broken');
    await program(bin, 'ast-grep', 'ast-grep broken', 1);
    const inst = installer({ pathDirs: () => [bin], pathExt: () => ['.cmd'], allowScripts: true });
    expect((await inst.describe('ast-grep')).foundOnPath).toBe(false);
  });
});

describe('the Settings card sees ast-grep as one more row', () => {
  const manager = {
    view: (id: string) => {
      if (id === 'ast-grep') throw new Error('ast-grep is not a language server and has no running state');
      return { state: 'off' as const, running: 0, detail: null };
    },
    stopServer: async (id: string) => {
      if (id === 'ast-grep') throw new Error('nothing to stop for ast-grep');
    },
  };

  it('lists it last, as a search tool and not a language server, off until turned on', async () => {
    const inst = installer({});
    const card = new CodeServers(inst, manager as never);
    const views = await card.views();
    expect(views.map((v) => v.id)).toEqual(['typescript', 'python', 'rust', 'go', 'ast-grep']);
    expect(views.map((v) => v.kind)).toEqual([
      'language_server',
      'language_server',
      'language_server',
      'language_server',
      'structure_search',
    ]);
    const a = views[4];
    expect(a).toMatchObject({ state: 'off', enabled: false, running: 0, name: 'ast-grep' });
    expect(a?.size_bytes).toBeGreaterThan(1_000_000);
  });

  it('is ready once turned on with a fetched copy, and off again when turned off', async () => {
    const zip = zipOf([{ name: 'ast-grep.exe', data: PROGRAM }]);
    const inst = installer({ servers: [defFor(zip, 'win32-x64')], fetch: serve(zip) });
    const card = new CodeServers(inst, manager as never);
    // Only ast-grep is in this installer's catalogue; the card asks the installer for it by id.
    await inst.load();
    await card.turnOn('ast-grep');
    expect(await card.view('ast-grep')).toMatchObject({ state: 'ready', enabled: true, source: 'fetched' });
    await card.turnOff('ast-grep');
    expect(await card.view('ast-grep')).toMatchObject({ state: 'off', enabled: false });
  });

  it('says so when the fetched program has gone, instead of showing ready', async () => {
    const zip = zipOf([{ name: 'ast-grep.exe', data: PROGRAM }]);
    const inst = installer({ servers: [defFor(zip, 'win32-x64')], fetch: serve(zip) });
    const card = new CodeServers(inst, manager as never);
    await inst.load();
    await card.turnOn('ast-grep');
    await rm(join(dir, 'ci', 'servers'), { recursive: true, force: true });
    const v = await card.view('ast-grep');
    expect(v.state).toBe('crashed');
    expect(v.detail).toMatch(/turn it off and on/i);
  });
});
