/**
 * CD1a item 2: the catalogue and the in-app fetch. The registry, the release host and the Go toolchain are fakes: a
 * package document and small tarballs made here, a gzip and a zip of a pretend program, and a recorded `go install`.
 * Nothing is downloaded and no language server runs. Held: the card knows each size before fetching; a server is
 * fetched only when turned on; the pinned hash decides what is used (a registry that now publishes another hash, a
 * file that does not match the pin, a path out of the folder are all refused and leave nothing behind); a program
 * already on the PATH is offered as found and used without any download; the pins in the catalogue are well formed.
 */
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { chmod, mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { deflateRawSync, gzipSync } from 'node:zlib';
import { AncileError } from '@nvx/contracts';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SERVERS, type ServerDef } from '../../src/codeintel/catalogue';
import { type GoRunner, LspInstaller, unzipOne } from '../../src/codeintel/install';
import type { FetchLike } from '../../src/engines/runtime-fetch';

const REGISTRY = 'https://registry.test';

function entry(name: string, data: Buffer | string, type = '0'): Buffer {
  const body = Buffer.from(data);
  const h = Buffer.alloc(512);
  h.write(name, 0, 'utf8');
  h.write('0000644\0', 100);
  h.write(`${body.length.toString(8).padStart(11, '0')}\0`, 124);
  h.write(type, 156);
  h.write('ustar\0', 257);
  return Buffer.concat([h, body, Buffer.alloc((512 - (body.length % 512)) % 512)]);
}
const tgzOf = (entries: Buffer[]) => gzipSync(Buffer.concat([...entries, Buffer.alloc(1024)]));
const sha512 = (b: Buffer) => `sha512-${createHash('sha512').update(b).digest('base64')}`;
const sha256 = (b: Buffer) => createHash('sha256').update(b).digest('hex');

const tsls = () =>
  tgzOf([
    entry('package/package.json', '{"name":"typescript-language-server"}'),
    entry('package/lib/', '', '5'),
    entry('package/lib/cli.mjs', 'console.log("tsls")'),
  ]);
const typescript = () =>
  tgzOf([
    entry('package/package.json', '{"name":"typescript"}'),
    entry('package/lib/', '', '5'),
    entry('package/lib/tsserver.js', 'console.log("tsserver")'),
  ]);

const base = (id: string) => {
  const def = SERVERS.find((s) => s.id === id) as ServerDef;
  return def;
};

/** The catalogue's TypeScript entry with pins that match the tarballs made here. */
function tsDef(tarballs: { tsls: Buffer; ts: Buffer }): ServerDef {
  return {
    ...base('typescript'),
    install: {
      kind: 'npm',
      label: 'fixture 1.0',
      packages: [
        {
          package: 'typescript-language-server',
          version: '1.0.0',
          integrity: sha512(tarballs.tsls),
          unpackedBytes: 100_000,
        },
        { package: 'typescript', version: '2.0.0', integrity: sha512(tarballs.ts), unpackedBytes: 100_000 },
      ],
    },
  };
}

function fakeRegistry(files: Record<string, { tgz: Buffer; docIntegrity?: string }>) {
  const calls: string[] = [];
  const f: FetchLike = async (url) => {
    calls.push(url);
    for (const [pkg, { tgz, docIntegrity }] of Object.entries(files)) {
      const [name, version] = pkg.split('@') as [string, string];
      if (url === `${REGISTRY}/${name}/${version}`)
        return new Response(
          JSON.stringify({
            dist: {
              integrity: docIntegrity ?? sha512(tgz),
              tarball: `${REGISTRY}/${name}/-/${name}-${version}.tgz`,
            },
          }),
          { status: 200 },
        );
      if (url === `${REGISTRY}/${name}/-/${name}-${version}.tgz`)
        return new Response(new Uint8Array(tgz), { status: 200 });
    }
    return new Response('not found', { status: 404 });
  };
  return { fetch: f, calls };
}

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'cd1a-inst-'));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

const installer = (
  extra: ConstructorParameters<typeof LspInstaller>[0] extends infer T ? Partial<T> : never,
) => new LspInstaller({ dir: join(dir, 'ci'), platform: 'win32-x64', pathDirs: () => [], ...extra });

describe('the catalogue', () => {
  it('has the four servers, each with a pin and a hash of the right shape', () => {
    expect(SERVERS.map((s) => s.id)).toEqual(['typescript', 'python', 'rust', 'go']);
    for (const s of SERVERS) {
      const i = s.install;
      if (i.kind === 'npm')
        for (const p of i.packages) expect(p.integrity).toMatch(/^sha512-[A-Za-z0-9+/]{86}==$/);
      if (i.kind === 'release')
        for (const a of Object.values(i.assets)) {
          expect(a.sha256).toMatch(/^[0-9a-f]{64}$/);
          expect(a.url.startsWith('https://github.com/rust-lang/rust-analyzer/releases/download/')).toBe(
            true,
          );
        }
      if (i.kind === 'go') expect(i.commit).toMatch(/^[0-9a-f]{40}$/);
    }
  });

  it('knows each size before anything is fetched, and fetches nothing to say so', async () => {
    const reg = fakeRegistry({});
    const inst = installer({ fetch: reg.fetch });
    const ts = await inst.describe('typescript');
    expect(ts.sizeBytes).toBeGreaterThan(20_000_000);
    expect(ts.fetched).toBe(false);
    expect(ts.canFetch).toBe(true);
    const rust = await inst.describe('rust');
    expect(rust.sizeBytes).toBe(18_054_633);
    expect(reg.calls).toEqual([]);
  });
});

describe('Turn on fetches the pinned copy', () => {
  it('fetches both npm packages, checks their hashes, and gives a launch that runs them with Node', async () => {
    const t = { tsls: tsls(), ts: typescript() };
    const reg = fakeRegistry({
      'typescript-language-server@1.0.0': { tgz: t.tsls },
      'typescript@2.0.0': { tgz: t.ts },
    });
    const inst = installer({ fetch: reg.fetch, registry: REGISTRY, servers: [tsDef(t)] });
    expect(inst.enabled('typescript')).toBe(false);
    await inst.turnOn('typescript');
    expect(inst.enabled('typescript')).toBe(true);
    const launch = await inst.program('typescript');
    expect(launch?.command).toBe(process.execPath);
    expect(launch?.args[0]).toMatch(/typescript-language-server[\\/]lib[\\/]cli\.mjs$/);
    expect(launch?.args).toContain('--stdio');
    const init = launch?.initialization as { tsserver: { path: string } } | undefined;
    expect(init?.tsserver.path).toMatch(/typescript[\\/]lib[\\/]tsserver\.js$/);
    // State survives a restart of Core: a fresh installer on the same folder reads it.
    const again = installer({ servers: [tsDef(t)] });
    await again.load();
    expect(again.enabled('typescript')).toBe(true);
    expect((await again.program('typescript'))?.command).toBe(process.execPath);
  });

  it('is off until turned on: nothing is fetched and no program is offered', async () => {
    const t = { tsls: tsls(), ts: typescript() };
    const reg = fakeRegistry({});
    const inst = installer({ fetch: reg.fetch, registry: REGISTRY, servers: [tsDef(t)] });
    await inst.load();
    expect(inst.enabled('typescript')).toBe(false);
    expect(await inst.program('typescript')).toBeNull();
    expect(reg.calls).toEqual([]);
  });

  it('refuses a registry that now publishes another hash, and leaves nothing behind', async () => {
    const t = { tsls: tsls(), ts: typescript() };
    const reg = fakeRegistry({
      'typescript-language-server@1.0.0': { tgz: t.tsls, docIntegrity: 'sha512-AAAA' },
      'typescript@2.0.0': { tgz: t.ts },
    });
    const inst = installer({ fetch: reg.fetch, registry: REGISTRY, servers: [tsDef(t)] });
    const err = await inst.turnOn('typescript').catch((e: unknown) => e);
    expect(err).toBeInstanceOf(AncileError);
    expect((err as AncileError).code).toBe('code.install_failed');
    expect(inst.enabled('typescript')).toBe(false);
    expect(reg.calls.some((u) => u.endsWith('.tgz'))).toBe(false);
    const left = existsSync(join(dir, 'ci', 'servers', 'typescript'))
      ? await readdir(join(dir, 'ci', 'servers', 'typescript'))
      : [];
    expect(left).toEqual([]);
    expect(inst.failure('typescript')).toMatch(/hash/i);
  });

  it('refuses a download whose bytes are not the pinned file', async () => {
    const t = { tsls: tsls(), ts: typescript() };
    // The pin is for the real tarball; the registry hands over another one that is still a valid tarball.
    const other = tgzOf([entry('package/lib/cli.mjs', 'evil()')]);
    const reg = fakeRegistry({
      'typescript-language-server@1.0.0': { tgz: other, docIntegrity: sha512(t.tsls) },
      'typescript@2.0.0': { tgz: t.ts },
    });
    const inst = installer({ fetch: reg.fetch, registry: REGISTRY, servers: [tsDef(t)] });
    const err = await inst.turnOn('typescript').catch((e: unknown) => e);
    expect((err as AncileError).code).toBe('code.install_failed');
    expect(await inst.program('typescript')).toBeNull();
    expect(existsSync(join(dir, 'ci', 'servers', 'typescript', 'fixture_1.0'))).toBe(false);
  });

  it('refuses a package that holds a link, and writes nothing outside its folder', async () => {
    const evil = tgzOf([entry('package/../../escape.txt', 'x'), entry('package/lib/link', '', '2')]);
    const t = { tsls: evil, ts: typescript() };
    const reg = fakeRegistry({
      'typescript-language-server@1.0.0': { tgz: evil },
      'typescript@2.0.0': { tgz: t.ts },
    });
    const inst = installer({ fetch: reg.fetch, registry: REGISTRY, servers: [tsDef(t)] });
    await expect(inst.turnOn('typescript')).rejects.toBeTruthy();
    expect(existsSync(join(dir, 'ci', 'escape.txt'))).toBe(false);
    expect(existsSync(join(dir, 'escape.txt'))).toBe(false);
  });

  it('removes what it fetched and turns the server off', async () => {
    const t = { tsls: tsls(), ts: typescript() };
    const reg = fakeRegistry({
      'typescript-language-server@1.0.0': { tgz: t.tsls },
      'typescript@2.0.0': { tgz: t.ts },
    });
    const inst = installer({ fetch: reg.fetch, registry: REGISTRY, servers: [tsDef(t)] });
    await inst.turnOn('typescript');
    await inst.remove('typescript');
    expect(inst.enabled('typescript')).toBe(false);
    expect(existsSync(join(dir, 'ci', 'servers', 'typescript'))).toBe(false);
  });
});

describe('a release asset (Rust)', () => {
  const program = Buffer.from('MZ pretend rust-analyzer');
  const rustDef = (asset: {
    url: string;
    sha256: string;
    bytes: number;
    format: 'gz' | 'zip';
  }): ServerDef => ({
    ...base('rust'),
    install: {
      kind: 'release',
      label: 'ra fixture',
      binary: 'rust-analyzer',
      assets: { 'win32-x64': asset },
    },
  });
  const URL_ = 'https://github.test/ra.gz';
  const serve =
    (body: Buffer): FetchLike =>
    async (url) =>
      url === URL_
        ? new Response(new Uint8Array(body), { status: 200 })
        : new Response('no', { status: 404 });

  it('checks the sha256, unpacks the gzip and offers the program', async () => {
    const gz = gzipSync(program);
    const inst = installer({
      fetch: serve(gz),
      servers: [rustDef({ url: URL_, sha256: sha256(gz), bytes: gz.length, format: 'gz' })],
    });
    await inst.turnOn('rust');
    const launch = await inst.program('rust');
    expect(launch?.command).toMatch(/rust-analyzer(\.exe)?$/);
    expect(existsSync(launch?.command ?? '')).toBe(true);
  });

  it('refuses a file that is not the pinned one', async () => {
    const gz = gzipSync(program);
    const inst = installer({
      fetch: serve(gzipSync(Buffer.from('something else'))),
      servers: [rustDef({ url: URL_, sha256: sha256(gz), bytes: gz.length + 100, format: 'gz' })],
    });
    const err = await inst.turnOn('rust').catch((e: unknown) => e);
    expect((err as AncileError).code).toBe('code.install_failed');
    expect(await inst.program('rust')).toBeNull();
  });

  it('reads the one program out of a zip (Windows)', () => {
    const name = 'rust-analyzer.exe';
    const data = deflateRawSync(program);
    const local = Buffer.alloc(30 + name.length);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(8, 8);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(program.length, 22);
    local.writeUInt16LE(name.length, 26);
    local.write(name, 30);
    const central = Buffer.alloc(46 + name.length);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(8, 10);
    central.writeUInt32LE(data.length, 20);
    central.writeUInt32LE(program.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt32LE(0, 42);
    central.write(name, 46);
    const eocd = Buffer.alloc(22);
    eocd.writeUInt32LE(0x06054b50, 0);
    eocd.writeUInt16LE(1, 8);
    eocd.writeUInt16LE(1, 10);
    eocd.writeUInt32LE(central.length, 12);
    eocd.writeUInt32LE(local.length + data.length, 16);
    const zip = Buffer.concat([local, data, central, eocd]);
    expect(unzipOne(zip, name, 1_000_000).toString()).toBe(program.toString());
    expect(() => unzipOne(zip, 'other.exe', 1_000_000)).toThrow(/not in it/);
    expect(() => unzipOne(zip, name, 5)).toThrow(/larger than expected/);
  });
});

describe('Go: gopls is built by this computer’s Go toolchain', () => {
  const goDef = (): ServerDef => base('go');

  it('runs go install for the pinned version into our folder', async () => {
    const calls: { args: string[]; gobin: string }[] = [];
    const runGo: GoRunner = async (args, opts) => {
      calls.push({ args, gobin: opts.env.GOBIN ?? '' });
      await mkdir(opts.env.GOBIN ?? '', { recursive: true });
      await writeFile(
        join(opts.env.GOBIN ?? '', process.platform === 'win32' ? 'gopls.exe' : 'gopls'),
        'bin',
      );
      return { code: 0, stderr: '' };
    };
    // A fake `go` on the PATH so describe() says it can be built.
    const bin = join(dir, 'gobin');
    await mkdir(bin, { recursive: true });
    await writeFile(join(bin, 'go'), '');
    const inst = installer({ servers: [goDef()], runGo, pathDirs: () => [bin], pathExt: () => [''] });
    expect((await inst.describe('go')).canFetch).toBe(true);
    await inst.turnOn('go');
    expect(calls).toHaveLength(1);
    expect(calls[0]?.args).toEqual(['install', 'golang.org/x/tools/gopls@v0.24.0']);
    expect((await inst.program('go'))?.command).toMatch(/gopls(\.exe)?$/);
  });

  it('says Go is needed when there is no Go on this computer, and a failed build is an install error', async () => {
    const inst = installer({ servers: [goDef()] });
    const d = await inst.describe('go');
    expect(d.canFetch).toBe(false);
    expect(d.why).toMatch(/needs Go/);
    const failing = installer({
      servers: [goDef()],
      runGo: async () => ({ code: 1, stderr: 'module not found' }),
    });
    const err = await failing.turnOn('go').catch((e: unknown) => e);
    expect((err as AncileError).code).toBe('code.install_failed');
  });
});

/** A program on a PATH folder that answers every question with the given exit code (0 works, 1 is a stand-in). */
async function program(bin: string, base: string, exitCode: number): Promise<string> {
  await mkdir(bin, { recursive: true });
  const win = process.platform === 'win32';
  const file = join(bin, win ? `${base}.cmd` : base);
  await writeFile(file, win ? `@exit /b ${exitCode}\r\n` : `#!/bin/sh\nexit ${exitCode}\n`);
  if (!win) await chmod(file, 0o755);
  return file;
}

describe('Found on this computer', () => {
  it('does not offer a stand-in that says "unknown binary" (rustup leaves one on the PATH)', async () => {
    const bin = join(dir, 'standin');
    await program(bin, 'rust-analyzer', 1);
    const reg = fakeRegistry({});
    const inst = installer({
      fetch: reg.fetch,
      registry: REGISTRY,
      pathDirs: () => [bin],
      pathExt: () => ['.cmd'],
    });
    expect((await inst.describe('rust')).foundOnPath).toBe(false);
    const err = await inst.turnOn('rust', 'found').catch((e: unknown) => e);
    expect((err as AncileError).code).toBe('code.install_failed');
    expect(inst.enabled('rust')).toBe(false);
  });

  it('offers a program that answers its version question', async () => {
    const bin = join(dir, 'real');
    await program(bin, 'rust-analyzer', 0);
    const inst = installer({ pathDirs: () => [bin], pathExt: () => ['.cmd'] });
    expect((await inst.describe('rust')).foundOnPath).toBe(true);
  });

  it('offers a program on the PATH and uses it without fetching anything', async () => {
    const bin = join(dir, 'path');
    const found = await program(bin, 'typescript-language-server', 0);
    const name = found.slice(bin.length + 1);
    const reg = fakeRegistry({});
    const inst = installer({
      fetch: reg.fetch,
      registry: REGISTRY,
      pathDirs: () => [bin],
      pathExt: () => ['.cmd'],
    });
    const d = await inst.describe('typescript');
    expect(d.foundOnPath).toBe(true);
    await inst.turnOn('typescript');
    expect(inst.sourceOf('typescript')).toBe('found');
    const launch = await inst.program('typescript');
    expect(launch?.command).toBe(join(bin, name));
    expect(launch?.args).toEqual(['--stdio']);
    expect(reg.calls).toEqual([]);
  });

  it('says nothing is found when the PATH has none', async () => {
    const inst = installer({});
    expect((await inst.describe('python')).foundOnPath).toBe(false);
  });
});
