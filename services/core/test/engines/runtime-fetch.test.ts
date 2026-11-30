/**
 * EH1f: an engine SDK's runtime is fetched inside NVX Ancile, not shipped (Copilot's, about 197 MB). The registry is
 * a fake: it serves a package document and a small tarball made here. Nothing is downloaded from the network and no
 * runtime runs. What is held: the size is known before fetching; the pinned hash decides what is used (a changed
 * file, a registry that now publishes another hash, a path out of the folder and a link are all refused and leave
 * nothing behind); removal works; a platform with no pin keeps the engine over ACP; the pins are the lockfile's.
 */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  COPILOT_RUNTIME,
  COPILOT_RUNTIME_VERSION,
  EngineRuntimes,
  type FetchLike,
  RUNTIME_PLATFORMS,
  type RuntimeSpec,
} from '../../src/engines/runtime-fetch';

const REGISTRY = 'https://registry.test';
const PKG = '@github/copilot-sdk-win32-x64';
const DOC_URL = `${REGISTRY}/@github%2fcopilot-sdk-win32-x64/${COPILOT_RUNTIME_VERSION}`;
const TARBALL_URL = `${REGISTRY}/${PKG}/-/copilot-sdk-win32-x64-${COPILOT_RUNTIME_VERSION}.tgz`;

/** One tar entry: a 512-byte header, the data, padding to a block. */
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
const integrityOf = (b: Buffer) => `sha512-${createHash('sha512').update(b).digest('base64')}`;

/** A whole, small runtime package: the wrapper and the node addon the SDK needs, under package/. */
const goodTgz = () =>
  tgzOf([
    entry('package/package.json', '{"name":"@github/copilot-sdk-win32-x64"}'),
    entry('package/prebuilds/', '', '5'),
    entry('package/prebuilds/win32-x64/', '', '5'),
    entry('package/prebuilds/win32-x64/copilot-runtime.exe', 'MZ wrapper'),
    entry('package/prebuilds/win32-x64/runtime.node', 'addon'),
  ]);

interface Fake {
  fetch: FetchLike;
  calls: string[];
}

function fakeRegistry(tgz: Buffer, docIntegrity: string, opts: { tarballHost?: string } = {}): Fake {
  const calls: string[] = [];
  const f: FetchLike = async (url) => {
    calls.push(url);
    if (url === DOC_URL)
      return new Response(
        JSON.stringify({
          dist: {
            integrity: docIntegrity,
            tarball: opts.tarballHost ? `${opts.tarballHost}/x.tgz` : TARBALL_URL,
          },
        }),
        { status: 200 },
      );
    if (url === TARBALL_URL || (opts.tarballHost && url.startsWith(opts.tarballHost)))
      return new Response(new Uint8Array(tgz), { status: 200 });
    return new Response('not found', { status: 404 });
  };
  return { fetch: f, calls };
}

const specFor = (tgz: Buffer, unpackedBytes = 100_000): RuntimeSpec => ({
  ...COPILOT_RUNTIME,
  pins: {
    'win32-x64': {
      package: PKG,
      version: COPILOT_RUNTIME_VERSION,
      integrity: integrityOf(tgz),
      unpackedBytes,
    },
  },
});

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'ancile-runtime-'));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
});

const make = (
  fake: Fake,
  spec: RuntimeSpec,
  extra: Partial<ConstructorParameters<typeof EngineRuntimes>[0]> = {},
) =>
  new EngineRuntimes({
    dir,
    fetch: fake.fetch,
    registry: REGISTRY,
    specs: [spec],
    platform: 'win32-x64',
    ...extra,
  });

describe('the size is shown before anything downloads', () => {
  it('the real pin for this platform says about 197 MB, and nothing has been fetched', async () => {
    const fake = fakeRegistry(Buffer.alloc(0), 'x');
    const rt = new EngineRuntimes({ dir, fetch: fake.fetch, platform: 'win32-x64' });
    const card = await rt.describe('copilot');
    expect(card).toMatchObject({
      name: 'Copilot runtime',
      version: COPILOT_RUNTIME_VERSION,
      state: 'absent',
      size_bytes: 196_758_289,
      path: null,
    });
    expect(Math.round((card?.size_bytes ?? 0) / 1_048_576)).toBe(188);
    expect(fake.calls).toEqual([]);
    expect(await rt.path('copilot')).toBeNull();
    // An engine with no runtime to fetch has no card entry.
    expect(rt.has('gemini')).toBe(false);
    expect(await rt.describe('gemini')).toBeNull();
  });
});

describe('fetching', () => {
  it('unpacks the pinned package into Ancile’s data folder, after the hash matches', async () => {
    const tgz = goodTgz();
    const fake = fakeRegistry(tgz, integrityOf(tgz));
    const changed: string[] = [];
    const rt = make(fake, specFor(tgz), { changed: (e) => changed.push(e) });
    await rt.fetch('copilot');
    const path = await rt.path('copilot');
    expect(path).toBe(
      join(
        dir,
        'runtimes',
        'copilot',
        `${COPILOT_RUNTIME_VERSION}-win32-x64`,
        'prebuilds',
        'win32-x64',
        'copilot-runtime.exe',
      ),
    );
    expect(readFileSync(path as string, 'utf8')).toBe('MZ wrapper');
    const card = await rt.describe('copilot');
    expect(card?.state).toBe('ready');
    expect(card?.path).toBe(join(dir, 'runtimes', 'copilot', `${COPILOT_RUNTIME_VERSION}-win32-x64`));
    // The registry was asked for the document, then the file; the card was told twice (started, ended).
    expect(fake.calls).toEqual([DOC_URL, TARBALL_URL]);
    expect(changed).toEqual(['copilot', 'copilot']);
    // Nothing is left in a staging folder.
    expect((await readdir(join(dir, 'runtimes', 'copilot'))).filter((n) => n.startsWith('.fetch-'))).toEqual(
      [],
    );
  });

  it('two presses of Fetch are one download', async () => {
    const tgz = goodTgz();
    const fake = fakeRegistry(tgz, integrityOf(tgz));
    const rt = make(fake, specFor(tgz));
    await Promise.all([rt.fetch('copilot'), rt.fetch('copilot')]);
    expect(fake.calls.filter((c) => c === TARBALL_URL)).toHaveLength(1);
  });

  it('refuses a file that is not the pinned one, uses nothing of it, and says why', async () => {
    const good = goodTgz();
    // The registry still publishes the pinned hash, but the bytes served are different (changed in transit).
    const evil = tgzOf([
      entry('package/prebuilds/win32-x64/copilot-runtime.exe', 'MZ evil'),
      entry('package/prebuilds/win32-x64/runtime.node', 'addon'),
    ]);
    const fake = fakeRegistry(evil, integrityOf(good));
    const rt = make(fake, specFor(good));
    await expect(rt.fetch('copilot')).rejects.toMatchObject({ code: 'engine.runtime_failed' });
    expect(await rt.path('copilot')).toBeNull();
    expect(existsSync(join(dir, 'runtimes', 'copilot', `${COPILOT_RUNTIME_VERSION}-win32-x64`))).toBe(false);
    expect((await readdir(join(dir, 'runtimes', 'copilot'))).filter((n) => n.startsWith('.fetch-'))).toEqual(
      [],
    );
    const card = await rt.describe('copilot');
    expect(card?.state).toBe('failed');
    expect(card?.detail).toMatch(/did not match/);
  });

  it('refuses a registry that now publishes another hash, before downloading anything', async () => {
    const tgz = goodTgz();
    const fake = fakeRegistry(tgz, 'sha512-AAAA');
    const rt = make(fake, specFor(tgz));
    await expect(rt.fetch('copilot')).rejects.toMatchObject({ code: 'engine.runtime_failed' });
    expect(fake.calls).toEqual([DOC_URL]);
  });

  it('refuses a download from another host than the registry', async () => {
    const tgz = goodTgz();
    const fake = fakeRegistry(tgz, integrityOf(tgz), { tarballHost: 'https://elsewhere.test' });
    const rt = make(fake, specFor(tgz));
    await expect(rt.fetch('copilot')).rejects.toMatchObject({ code: 'engine.runtime_failed' });
    expect(fake.calls).toEqual([DOC_URL]);
  });

  it('refuses a package with a path out of its folder, or a link', async () => {
    for (const bad of [
      entry('package/../../escape.txt', 'x'),
      entry('package/prebuilds/win32-x64/link', '', '2'),
    ]) {
      const tgz = tgzOf([bad]);
      const rt = make(fakeRegistry(tgz, integrityOf(tgz)), specFor(tgz));
      await expect(rt.fetch('copilot')).rejects.toMatchObject({ code: 'engine.runtime_failed' });
      expect(existsSync(join(dir, 'escape.txt'))).toBe(false);
      expect(await rt.path('copilot')).toBeNull();
    }
  });

  it('refuses a package that is larger than its pin says, and one without the runtime’s files', async () => {
    const tgz = goodTgz();
    const small = make(fakeRegistry(tgz, integrityOf(tgz)), specFor(tgz, 100));
    await expect(small.fetch('copilot')).rejects.toMatchObject({ code: 'engine.runtime_failed' });
    const bare = tgzOf([entry('package/package.json', '{}')]);
    const rt = make(fakeRegistry(bare, integrityOf(bare)), specFor(bare));
    await expect(rt.fetch('copilot')).rejects.toMatchObject({ code: 'engine.runtime_failed' });
    expect(await rt.path('copilot')).toBeNull();
  });

  it('a registry that cannot be reached leaves the engine over ACP: no path, a failed card', async () => {
    const tgz = goodTgz();
    const down: FetchLike = async () => new Response('down', { status: 503 });
    const rt = make({ fetch: down, calls: [] }, specFor(tgz), { maxMs: 5_000 });
    await expect(rt.fetch('copilot')).rejects.toMatchObject({ code: 'engine.runtime_failed' });
    expect(await rt.path('copilot')).toBeNull();
  }, 20_000);
});

describe('removing it', () => {
  it('deletes the folder from Ancile’s data folder, and the engine is back over ACP', async () => {
    const tgz = goodTgz();
    const rt = make(fakeRegistry(tgz, integrityOf(tgz)), specFor(tgz));
    await rt.fetch('copilot');
    expect(await rt.path('copilot')).not.toBeNull();
    await rt.remove('copilot');
    expect(await rt.path('copilot')).toBeNull();
    expect(existsSync(join(dir, 'runtimes', 'copilot'))).toBe(false);
    expect((await rt.describe('copilot'))?.state).toBe('absent');
  });

  it('a runtime whose marker is for another version is not used', async () => {
    const tgz = goodTgz();
    const fake = fakeRegistry(tgz, integrityOf(tgz));
    await make(fake, specFor(tgz)).fetch('copilot');
    // The pin moved on (the SDK was bumped): the old folder is not the pinned runtime.
    const other = tgzOf([entry('package/x', 'y')]);
    expect(await make(fake, specFor(other)).path('copilot')).toBeNull();
  });
});

describe('a platform with nothing published', () => {
  it('has no fetch: the card says Copilot keeps running over ACP', async () => {
    const tgz = goodTgz();
    const rt = new EngineRuntimes({ dir, fetch: fakeRegistry(tgz, '').fetch, platform: null });
    const card = await rt.describe('copilot');
    expect(card).toMatchObject({ state: 'unsupported', size_bytes: null });
    expect(card?.detail).toMatch(/ACP/);
    await expect(rt.fetch('copilot')).rejects.toMatchObject({ code: 'engine.runtime_unavailable' });
  });
});

describe('the pins', () => {
  const lock = readFileSync(join(__dirname, '..', '..', '..', '..', 'pnpm-lock.yaml'), 'utf8');
  const pkg = JSON.parse(readFileSync(join(__dirname, '..', '..', 'package.json'), 'utf8')) as {
    dependencies: Record<string, string>;
  };

  it('are for the SDK version Core uses, and are the hashes the lockfile holds, on every platform', () => {
    expect(pkg.dependencies['@github/copilot-sdk']).toBe(COPILOT_RUNTIME_VERSION);
    for (const p of RUNTIME_PLATFORMS) {
      const pin = COPILOT_RUNTIME.pins[p];
      expect(pin, p).toBeTruthy();
      expect(pin?.package).toBe(`@github/copilot-sdk-${p}`);
      const at = lock.indexOf(`'@github/copilot-sdk-${p}@${COPILOT_RUNTIME_VERSION}':`);
      expect(at, `${p} in the lockfile`).toBeGreaterThan(-1);
      expect(lock.slice(at, at + 300)).toContain(pin?.integrity);
      expect(pin?.unpackedBytes).toBeGreaterThan(100 * 1024 * 1024);
    }
  });

  it('name the wrapper the SDK starts and the addon it needs, by platform', () => {
    expect(COPILOT_RUNTIME.required('win32-x64')).toEqual([
      join('prebuilds', 'win32-x64', 'copilot-runtime.exe'),
      join('prebuilds', 'win32-x64', 'runtime.node'),
    ]);
    expect(COPILOT_RUNTIME.entry('linux-x64')).toEqual(['prebuilds', 'linux-x64', 'copilot-runtime']);
  });
});
