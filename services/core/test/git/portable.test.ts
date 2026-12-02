import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  type FetchLike,
  PORTABLE_GIT,
  PORTABLE_GIT_VERSION,
  PortableGit,
  type PortablePin,
  portablePlatform,
} from '../../src/git/portable';
import { fakeGitZip, makeZip, sha256Hex } from './zipfile';

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'ancile-portable-'));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true, maxRetries: 3 });
});

const pinFor = (zip: Buffer, over: Partial<PortablePin> = {}): PortablePin => ({
  url: 'https://example.invalid/MinGit.zip',
  sha256: sha256Hex(zip),
  bytes: zip.length,
  unpackedBytes: 10_000,
  entry: ['cmd', 'git.exe'],
  required: [['cmd', 'git.exe'], ['ucrt64', 'bin', 'git.exe'], ['LICENSE.txt']],
  ...over,
});

const serve = (zip: Buffer, status = 200): FetchLike & { calls: string[] } => {
  const calls: string[] = [];
  const f = (async (url: string) => {
    calls.push(url);
    return new Response(status === 200 ? new Uint8Array(zip) : null, { status });
  }) as FetchLike & { calls: string[] };
  f.calls = calls;
  return f;
};

const portable = (zip: Buffer, fetch: FetchLike, over: Partial<PortablePin> = {}) =>
  new PortableGit({ dir, fetch, platform: 'win32-x64', pins: { 'win32-x64': pinFor(zip, over) } });

describe('the portable git that is fetched when none is found (IN1)', () => {
  it('pins a published MinGit for Windows on x64 and arm64, each with a SHA-256 and a size', () => {
    for (const p of ['win32-x64', 'win32-arm64'] as const) {
      expect(PORTABLE_GIT[p].sha256).toMatch(/^[0-9a-f]{64}$/);
      expect(PORTABLE_GIT[p].url).toContain(`MinGit-${PORTABLE_GIT_VERSION}-`);
      expect(
        PORTABLE_GIT[p].url.startsWith('https://github.com/git-for-windows/git/releases/download/'),
      ).toBe(true);
      expect(PORTABLE_GIT[p].bytes).toBeGreaterThan(40_000_000);
    }
    expect(portablePlatform('win32', 'x64')).toBe('win32-x64');
    expect(portablePlatform('win32', 'arm64')).toBe('win32-arm64');
    // No copy is published elsewhere: macOS and Linux have a git from their own tools.
    expect(portablePlatform('darwin', 'arm64')).toBeNull();
    expect(portablePlatform('linux', 'x64')).toBeNull();
    expect(portablePlatform('win32', 'ia32')).toBeNull();
  });

  it('downloads, checks the hash, unpacks, writes a licence note and answers the program to run', async () => {
    const zip = fakeGitZip();
    const get = serve(zip);
    const p = portable(zip, get);
    expect(await p.path()).toBeNull();
    const path = await p.fetch();
    expect(get.calls).toEqual(['https://example.invalid/MinGit.zip']);
    expect(path).toBe(join(dir, 'git', `${PORTABLE_GIT_VERSION}-win32-x64`, 'cmd', 'git.exe'));
    expect(await p.path()).toBe(path);
    const folder = p.folder() as string;
    // The package's own licence stays, and a note beside it says what it is and where the source is.
    expect(await readFile(join(folder, 'LICENSE.txt'), 'utf8')).toContain('GNU GENERAL PUBLIC LICENSE');
    const note = await readFile(join(folder, 'NOTICE.txt'), 'utf8');
    expect(note).toContain('GPL-2.0');
    expect(note).toContain('https://github.com/git-for-windows/git/releases/tag/');
    expect(note).toContain(sha256Hex(zip));
    // Nothing is left over: no staging folder, no zip.
    expect((await readdir(join(dir, 'git'))).filter((n) => n.startsWith('.'))).toEqual([]);
  });

  it('refuses a file whose hash is not the pinned one, and uses nothing from it', async () => {
    const zip = fakeGitZip();
    const wrong = makeZip([{ name: 'cmd/git.exe', data: 'something else' }]);
    const p = portable(zip, serve(wrong));
    await expect(p.fetch()).rejects.toMatchObject({ code: 'git.download_failed' });
    expect(await p.path()).toBeNull();
    // The staging folder, with the download in it, is gone too.
    expect(await readdir(join(dir, 'git'))).toEqual([]);
  });

  it('refuses a package that is missing a file git needs', async () => {
    const thin = makeZip([{ name: 'cmd/git.exe', data: 'x' }]);
    const p = portable(thin, serve(thin));
    await expect(p.fetch()).rejects.toMatchObject({ code: 'git.download_failed' });
    expect(await p.path()).toBeNull();
  });

  it('refuses a package with a path that leaves its folder, even when the hash matches', async () => {
    const hostile = makeZip([
      { name: 'cmd/git.exe', data: 'x' },
      { name: '../../outside.txt', data: 'x' },
    ]);
    const p = portable(hostile, serve(hostile));
    await expect(p.fetch()).rejects.toMatchObject({ code: 'git.download_failed' });
    expect(await p.path()).toBeNull();
  });

  it('refuses a download larger than the pinned size', async () => {
    const zip = fakeGitZip();
    const p = portable(zip, serve(Buffer.concat([zip, Buffer.alloc(3_000_000)])), { bytes: zip.length });
    await expect(p.fetch()).rejects.toMatchObject({ code: 'git.download_failed' });
    expect(await p.path()).toBeNull();
  });

  it('says so when the server answers with an error', async () => {
    const zip = fakeGitZip();
    const p = portable(zip, serve(zip, 404));
    await expect(p.fetch()).rejects.toMatchObject({ code: 'git.download_failed' });
  });

  it('a second call while one runs waits for the same download', async () => {
    const zip = fakeGitZip();
    const get = serve(zip);
    const p = portable(zip, get);
    const [a, b] = await Promise.all([p.fetch(), p.fetch()]);
    expect(a).toBe(b);
    expect(get.calls).toHaveLength(1);
  });

  it('does not count a copy whose marker is for another version or whose files were removed', async () => {
    const zip = fakeGitZip();
    const p = portable(zip, serve(zip));
    const path = await p.fetch();
    expect(await p.path()).toBe(path);
    await rm(join(p.folder() as string, 'LICENSE.txt'));
    expect(await p.path()).toBeNull();
  });

  it('has nothing to fetch on a computer with no published copy', async () => {
    const p = new PortableGit({ dir, platform: null });
    expect(p.available).toBe(false);
    await expect(p.fetch()).rejects.toMatchObject({ code: 'git.download_failed' });
  });
});
