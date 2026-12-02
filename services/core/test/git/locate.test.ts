import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { atLeastMin, knownGitPlaces, locateGit, parseGitVersion } from '../../src/git/locate';

const win = process.platform === 'win32';
const exe = win ? 'git.exe' : 'git';
const sep = win ? ';' : ':';
const at = (...p: string[]) => join(...p);

/** A fake disk and a fake `git --version`. */
const world = (versions: Record<string, string | null>) => {
  const asked: string[] = [];
  return {
    asked,
    isFile: (p: string) => p in versions,
    version: async (p: string) => {
      asked.push(p);
      return versions[p] ?? null;
    },
  };
};

describe('finding the git this computer already has (IN1)', () => {
  it('reads the number out of what git says, and holds it to the oldest it works with', () => {
    expect(parseGitVersion('git version 2.47.1.windows.1\n')).toBe('2.47.1');
    expect(parseGitVersion('git version 2.39.5 (Apple Git-154)')).toBe('2.39.5');
    expect(parseGitVersion('not git')).toBeNull();
    expect(atLeastMin('2.30.0')).toBe(true);
    expect(atLeastMin('2.29.9')).toBe(false);
    expect(atLeastMin('3.0')).toBe(true);
    expect(atLeastMin('1.9.5')).toBe(false);
  });

  it('uses the git on PATH first', async () => {
    const onPath = at('tools', 'bin', exe);
    const w = world({ [onPath]: '2.47.1', [at('elsewhere', exe)]: '2.40.0' });
    const r = await locateGit({
      ...w,
      env: { PATH: ['tools/bin', 'elsewhere'].map((d) => at(d)).join(sep) },
      known: [at('elsewhere', exe)],
    });
    expect(r.found).toEqual({ path: onPath, version: '2.47.1', source: 'path' });
  });

  it('finds git where installers put it when PATH has none (a desktop app does not inherit the shell PATH)', async () => {
    const place = at('apps', 'Git', 'cmd', exe);
    const w = world({ [place]: '2.46.0' });
    const r = await locateGit({ ...w, env: { PATH: '' }, known: [place] });
    expect(r.found).toEqual({ path: place, version: '2.46.0', source: 'known' });
  });

  it('prefers the program ANCILE_GIT names, and falls back when it does not run', async () => {
    const mine = at('mine', exe);
    const onPath = at('bin', exe);
    const good = world({ [mine]: '2.50.0', [onPath]: '2.47.1' });
    const r1 = await locateGit({ ...good, configured: mine, env: { PATH: at('bin') }, known: [] });
    expect(r1.found?.source).toBe('configured');
    const broken = world({ [mine]: null, [onPath]: '2.47.1' });
    const r2 = await locateGit({ ...broken, configured: mine, env: { PATH: at('bin') }, known: [] });
    expect(r2.found?.path).toBe(onPath);
    expect(r2.tried).toEqual([{ path: mine, source: 'configured', why: 'it did not run' }]);
    const missing = world({ [onPath]: '2.47.1' });
    const r3 = await locateGit({ ...missing, configured: mine, env: { PATH: at('bin') }, known: [] });
    expect(r3.tried[0]).toMatchObject({ source: 'configured', why: 'there is no file there' });
  });

  it('passes over a git that is too old, and says why', async () => {
    const old = at('old', exe);
    const w = world({ [old]: '2.17.1' });
    const r = await locateGit({ ...w, env: { PATH: at('old') }, known: [] });
    expect(r.found).toBeNull();
    expect(r.tried).toEqual([
      { path: old, source: 'path', why: expect.stringContaining('2.30 or newer is needed') },
    ]);
  });

  it('looks at a fetched copy last, and not at all when a real git is there', async () => {
    const real = at('bin', exe);
    const fetched = at('data', 'tools', 'git', 'cmd', exe);
    const w = world({ [real]: '2.47.1', [fetched]: '2.56.1' });
    const asks: string[] = [];
    const r = await locateGit({
      ...w,
      env: { PATH: at('bin') },
      known: [],
      fetched: async () => {
        asks.push('fetched');
        return fetched;
      },
    });
    expect(r.found?.source).toBe('path');
    expect(asks).toEqual([]);
    const none = await locateGit({
      ...world({ [fetched]: '2.56.1' }),
      env: { PATH: '' },
      known: [],
      fetched: async () => fetched,
    });
    expect(none.found).toEqual({ path: fetched, version: '2.56.1', source: 'fetched' });
  });

  it('never asks the same file twice', async () => {
    const p = at('bin', exe);
    const w = world({ [p]: null });
    await locateGit({ ...w, env: { PATH: [at('bin'), at('bin')].join(sep) }, known: [p] });
    expect(w.asked).toEqual([p]);
  });

  it('leaves the macOS developer-tools stub alone when the tools it belongs to are missing', async () => {
    const w = world({ '/usr/bin/git': '2.39.5' });
    const r = await locateGit({ ...w, platform: 'darwin', env: { PATH: '' }, known: ['/usr/bin/git'] });
    expect(r.found).toBeNull();
    expect(w.asked).toEqual([]);
    expect(r.tried[0]?.why).toContain('developer tools');
    const withTools = world({
      '/usr/bin/git': '2.39.5',
      '/Library/Developer/CommandLineTools/usr/bin/git': '2.39.5',
    });
    const ok = await locateGit({
      ...withTools,
      platform: 'darwin',
      env: { PATH: '' },
      known: ['/usr/bin/git'],
    });
    expect(ok.found?.path).toBe('/usr/bin/git');
  });

  it('lists the places Git for Windows, Scoop and Chocolatey use, from the environment', () => {
    const places = knownGitPlaces('win32', {
      ProgramFiles: 'C:\\Program Files',
      LOCALAPPDATA: 'C:\\Users\\x\\AppData\\Local',
      USERPROFILE: 'C:\\Users\\x',
    });
    expect(places).toEqual(
      expect.arrayContaining([
        expect.stringMatching(/Program Files.Git.cmd.git\.exe$/),
        expect.stringMatching(/Programs.Git.cmd.git\.exe$/),
        expect.stringMatching(/scoop.shims.git\.exe$/),
        expect.stringMatching(/chocolatey.bin.git\.exe$/),
      ]),
    );
    expect(knownGitPlaces('linux', {})).toContain('/usr/bin/git');
    expect(knownGitPlaces('darwin', {})).toEqual(expect.arrayContaining(['/opt/homebrew/bin/git']));
  });
});
