import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { GitBinary, type GitNotice, withGitOnPath, withoutRefusedNames } from '../../src/git/binary';
import type { Located } from '../../src/git/locate';
import { type FetchLike, PortableGit, type PortablePin } from '../../src/git/portable';
import { fakeGitZip, rejection, sha256Hex } from './zipfile';

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'ancile-gitbin-'));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true, maxRetries: 3 });
});

const NONE: Located = { found: null, tried: [] };

const setup = (
  over: {
    zip?: Buffer;
    autoFetch?: boolean;
    runs?: boolean;
    status?: number;
    platform?: 'win32-x64' | null;
  } = {},
) => {
  const zip = over.zip ?? fakeGitZip();
  const pin: PortablePin = {
    url: 'https://example.invalid/MinGit.zip',
    sha256: sha256Hex(zip),
    bytes: zip.length,
    unpackedBytes: 10_000,
    entry: ['cmd', 'git.exe'],
    required: [['cmd', 'git.exe'], ['ucrt64', 'bin', 'git.exe'], ['LICENSE.txt']],
  };
  let downloads = 0;
  const fetch: FetchLike = async () => {
    downloads++;
    return new Response(over.status && over.status !== 200 ? null : new Uint8Array(zip), {
      status: over.status ?? 200,
    });
  };
  const platform = over.platform === undefined ? 'win32-x64' : over.platform;
  const portable = new PortableGit({ dir, fetch, platform, pins: { 'win32-x64': pin } });
  const told: GitNotice[] = [];
  let clock = 1_000_000;
  // The fetched copy "runs" only when the test says so; nothing else on this computer is looked at.
  const bin = new GitBinary({
    dir,
    portable,
    ...(over.autoFetch !== undefined && { autoFetch: over.autoFetch }),
    notify: (n) => told.push(n),
    now: () => clock,
    locate: async (d) => {
      const p = await d.fetched?.();
      return p ? { found: { path: p, version: '2.56.1', source: 'fetched' }, tried: [] } : NONE;
    },
    version: async () => (over.runs === false ? null : '2.56.1'),
  });
  return { bin, told, downloads: () => downloads, tick: (ms: number) => (clock += ms), portable };
};

describe('which git NVX Ancile runs (IN1)', () => {
  it('answers the path of a git that runs, and does not fetch anything', async () => {
    const found = {
      found: { path: process.execPath, version: '2.47.1', source: 'path' as const },
      tried: [],
    };
    const bin = new GitBinary({ dir, autoFetch: true, locate: async () => found });
    expect(await bin.program()).toBe(process.execPath);
    expect(bin.status()).toMatchObject({ state: 'ready', version: '2.47.1', source: 'path', error: null });
  });

  it('with none found it starts the fetch, answers git.fetching at once, and answers the path afterwards', async () => {
    const t = setup();
    await expect(t.bin.program()).rejects.toMatchObject({ code: 'git.fetching', retryable: true });
    expect(t.bin.status().state).toBe('fetching');
    // A second request while it downloads is told the same and does not start another.
    await expect(t.bin.program()).rejects.toMatchObject({ code: 'git.fetching' });
    const found = await t.bin.ensure();
    expect(found.source).toBe('fetched');
    expect(await t.bin.program()).toBe(found.path);
    expect(t.downloads()).toBe(1);
    expect(t.bin.status()).toMatchObject({ state: 'ready', source: 'fetched' });
    expect(t.bin.status().licence).toContain('GPL-2.0');
  });

  it('tells the person once: fetching, then ready', async () => {
    const t = setup();
    await t.bin.ensure();
    await t.bin.program();
    expect(t.told.map((n) => n.id)).toEqual(['ntf_git_fetching', 'ntf_git_ready']);
    expect(t.told[0]?.body).toMatch(/MB/);
    expect(t.told[1]?.level).toBe('success');
    // Asking again, even after more fetches, never tells again.
    t.bin.retryNow();
    await t.bin.program();
    expect(t.told).toHaveLength(2);
  });

  it('says so, once, when the download fails, and leaves the next try for five minutes later', async () => {
    const t = setup({ status: 503 });
    await expect(t.bin.ensure()).rejects.toMatchObject({ code: 'git.download_failed' });
    expect(t.told.map((n) => n.id)).toEqual(['ntf_git_fetching', 'ntf_git_failed']);
    expect(t.told[1]?.level).toBe('error');
    const downloads = t.downloads();
    // A write that needs git a minute later is not another 50 MB download.
    t.tick(60_000);
    await expect(t.bin.program()).rejects.toMatchObject({ code: 'git.download_failed' });
    expect(t.downloads()).toBe(downloads);
    expect(t.bin.status()).toMatchObject({ state: 'failed', error: { code: 'git.download_failed' } });
    // After five minutes it tries again, and "check again" does not wait.
    t.tick(5 * 60_000);
    await expect(t.bin.program()).rejects.toMatchObject({ code: 'git.fetching' });
    await expect(t.bin.ensure()).rejects.toMatchObject({ code: 'git.download_failed' });
    expect(t.downloads()).toBeGreaterThan(downloads);
  });

  it('says git.blocked when the downloaded copy will not run, and keeps the copy for when it is allowed', async () => {
    const t = setup({ runs: false });
    await expect(t.bin.ensure()).rejects.toMatchObject({ code: 'git.blocked' });
    expect(t.bin.status()).toMatchObject({ state: 'failed', error: { code: 'git.blocked' } });
    expect(await t.portable.path()).not.toBeNull();
  });

  it('fetches nothing when that is switched off, and says how to install git', async () => {
    const t = setup({ autoFetch: false });
    const err = await rejection(t.bin.program());
    expect(err).toMatchObject({ code: 'git.missing' });
    expect(err.title).toMatch(/Git is not installed/);
    expect(err.hint).toContain('ANCILE_GIT_FETCH');
    expect(err.hint).toContain('ANCILE_GIT');
    expect(t.downloads()).toBe(0);
    expect(t.told.map((n) => n.id)).toEqual(['ntf_git_missing']);
    expect(t.bin.status().state).toBe('missing');
  });

  it('on a system with no published copy it says how to install git there', async () => {
    const t = setup({ platform: null });
    await expect(t.bin.ensure()).rejects.toMatchObject({ code: 'git.missing' });
    expect(t.downloads()).toBe(0);
  });

  it('puts the git it runs first on PATH for a client that can only say "git"', () => {
    // simple-git refuses a binary path with a space ("Program Files") or a non-ASCII letter, so PATH carries it.
    const win = { Path: 'C:\\Windows;C:\\Other' };
    const out = withGitOnPath(win, 'C:\\Program Files\\Git\\cmd\\git.exe', 'win32');
    expect(out).toEqual({ Path: 'C:\\Program Files\\Git\\cmd;C:\\Windows;C:\\Other' });
    expect(win.Path).toBe('C:\\Windows;C:\\Other');
    // Already first (in any letter case, with a trailing slash): the same object back, nothing changed.
    const first = { PATH: 'c:\\program files\\git\\cmd\\;C:\\Windows' };
    expect(withGitOnPath(first, 'C:\\Program Files\\Git\\cmd\\git.exe', 'win32')).toBe(first);
    expect(withGitOnPath({ PATH: '/usr/bin' }, '/opt/git/bin/git', 'linux')).toEqual({
      PATH: '/opt/git/bin:/usr/bin',
    });
    // No PATH at all (a bare desktop environment): one is made.
    expect(withGitOnPath({}, '/opt/git/bin/git', 'linux')).toEqual({ PATH: '/opt/git/bin' });
  });

  it('leaves out of the environment what simple-git refuses to be given', () => {
    const env = withoutRefusedNames({
      PATH: '/bin',
      EDITOR: 'vim',
      GIT_EDITOR: 'vim',
      Pager: 'less',
      GIT_SSH_COMMAND: 'ssh -i x',
      GIT_CONFIG_COUNT: '1',
      GIT_CONFIG_KEY_0: 'core.editor',
      HOME: '/home/x',
      NOT_SET: undefined,
    });
    expect(env).toEqual({ PATH: '/bin', HOME: '/home/x' });
  });

  it('finds its way again when the git it found is taken away', async () => {
    let path = process.execPath;
    let calls = 0;
    const bin = new GitBinary({
      dir,
      autoFetch: false,
      locate: async () => {
        calls++;
        return { found: { path, version: '2.47.1', source: 'path' }, tried: [] };
      },
    });
    await bin.program();
    await bin.program();
    // The answer is remembered while its file is there: git is not looked for on every call.
    expect(calls).toBe(1);
    // "Check again" (the doctor) looks afresh, and takes up whatever it finds now.
    path = join(dir, 'moved', 'git');
    bin.retryNow();
    expect(await bin.program()).toBe(path);
    expect(calls).toBe(2);
  });
});
