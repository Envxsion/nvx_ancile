/**
 * ------------------------------------------------------------------
 *  Title    |  Finding the git this computer already has
 *  Ref      |  IN1 (memory needs git) · git/binary.ts
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Use the person's own git when there is one, wherever it
 *           |  is. A desktop app does not inherit the shell's PATH
 *           |  (macOS gives it a short one; Windows gives it the PATH
 *           |  from when the person logged in, so a git installed since
 *           |  is not on it), so "git" on PATH is the first place to
 *           |  look and not the only one.
 *  How      |  In order: the program named by ANCILE_GIT, each folder
 *           |  on PATH, the places git installers use (Git for Windows,
 *           |  Scoop, Chocolatey, Homebrew, the Xcode tools, /usr/bin).
 *           |  A candidate counts only when `git --version` runs and is
 *           |  new enough (2.30). What was tried and why it was passed
 *           |  over comes back with the answer, for the doctor.
 *  Note     |  On macOS /usr/bin/git is a stub that opens an install
 *           |  dialog when the developer tools are missing, so it is
 *           |  not run unless those tools are there.
 * ------------------------------------------------------------------
 */

import { execFile } from 'node:child_process';
import { statSync } from 'node:fs';
import { join } from 'node:path';

export type GitSource = 'configured' | 'path' | 'known' | 'fetched';

export interface GitFound {
  path: string;
  /** "2.47.1" (the number only). */
  version: string;
  source: GitSource;
}

export interface Tried {
  path: string;
  source: GitSource;
  why: string;
}

export interface Located {
  found: GitFound | null;
  tried: Tried[];
}

/** The oldest git memory is known to work with (merge-file -L, log --format=%cI, safe plumbing). */
export const MIN_GIT: readonly [number, number] = [2, 30];

/** "git version 2.47.1.windows.1" gives "2.47.1"; anything else gives null. */
export function parseGitVersion(stdout: string): string | null {
  const m = /git version (\d+)\.(\d+)(?:\.(\d+))?/.exec(stdout);
  return m ? `${m[1]}.${m[2]}${m[3] ? `.${m[3]}` : ''}` : null;
}

export function atLeastMin(version: string): boolean {
  const [maj = 0, min = 0] = version.split('.').map((n) => Number.parseInt(n, 10));
  return maj > MIN_GIT[0] || (maj === MIN_GIT[0] && min >= MIN_GIT[1]);
}

const envOf = (env: NodeJS.ProcessEnv, name: string): string | undefined => {
  if (env[name] !== undefined) return env[name];
  const hit = Object.keys(env).find((k) => k.toLowerCase() === name.toLowerCase());
  return hit ? env[hit] : undefined;
};

/** The places git installers use, for this system. */
export function knownGitPlaces(platform: NodeJS.Platform, env: NodeJS.ProcessEnv): string[] {
  if (platform === 'win32') {
    const pf = [envOf(env, 'ProgramFiles'), envOf(env, 'ProgramW6432'), 'C:\\Program Files'];
    const out: string[] = [];
    for (const base of [...pf, envOf(env, 'ProgramFiles(x86)')]) {
      if (!base) continue;
      out.push(join(base, 'Git', 'cmd', 'git.exe'), join(base, 'Git', 'bin', 'git.exe'));
    }
    const local = envOf(env, 'LOCALAPPDATA');
    if (local) out.push(join(local, 'Programs', 'Git', 'cmd', 'git.exe'));
    const home = envOf(env, 'USERPROFILE');
    if (home) {
      out.push(
        join(home, 'scoop', 'shims', 'git.exe'),
        join(home, 'scoop', 'apps', 'git', 'current', 'cmd', 'git.exe'),
      );
    }
    out.push(join(envOf(env, 'ChocolateyInstall') ?? 'C:\\ProgramData\\chocolatey', 'bin', 'git.exe'));
    return [...new Set(out)];
  }
  const out = ['/usr/local/bin/git', '/opt/homebrew/bin/git'];
  if (platform === 'darwin') {
    out.push(
      '/Library/Developer/CommandLineTools/usr/bin/git',
      '/Applications/Xcode.app/Contents/Developer/usr/bin/git',
    );
  }
  out.push('/usr/bin/git', '/bin/git');
  return out;
}

const isFile = (p: string): boolean => {
  try {
    return statSync(p).isFile();
  } catch {
    return false;
  }
};

/** Run `git --version`; the number, or null when it does not run. */
export function runVersion(path: string, timeoutMs = 10_000): Promise<string | null> {
  return new Promise((resolve) => {
    try {
      execFile(path, ['--version'], { timeout: timeoutMs, windowsHide: true }, (err, stdout) =>
        resolve(err ? null : parseGitVersion(String(stdout))),
      );
    } catch {
      resolve(null);
    }
  });
}

export interface LocateDeps {
  /** ANCILE_GIT. */
  configured?: string | undefined;
  env?: NodeJS.ProcessEnv;
  platform?: NodeJS.Platform;
  /** Is this path a file? (a test gives a fake disk). */
  isFile?: (path: string) => boolean;
  /** Run `<path> --version`. */
  version?: (path: string) => Promise<string | null>;
  /** The places to look after PATH; the system's own when absent. */
  known?: string[];
  /** A copy NVX Ancile fetched, looked at last. */
  fetched?: () => Promise<string | null>;
}

export async function locateGit(deps: LocateDeps = {}): Promise<Located> {
  const env = deps.env ?? process.env;
  const platform = deps.platform ?? process.platform;
  const exists = deps.isFile ?? isFile;
  const version = deps.version ?? runVersion;
  const tried: Tried[] = [];
  const seen = new Set<string>();

  const attempt = async (path: string, source: GitSource): Promise<GitFound | null> => {
    const key = platform === 'win32' ? path.toLowerCase() : path;
    if (seen.has(key)) return null;
    seen.add(key);
    if (!exists(path)) {
      if (source === 'configured') tried.push({ path, source, why: 'there is no file there' });
      return null;
    }
    // The macOS stub opens an install dialog when the developer tools are missing: leave it alone then.
    if (
      platform === 'darwin' &&
      path === '/usr/bin/git' &&
      !exists('/Library/Developer/CommandLineTools/usr/bin/git') &&
      !exists('/Applications/Xcode.app/Contents/Developer/usr/bin/git')
    ) {
      tried.push({ path, source, why: 'the developer tools it belongs to are not installed' });
      return null;
    }
    const v = await version(path);
    if (!v) {
      tried.push({ path, source, why: 'it did not run' });
      return null;
    }
    if (!atLeastMin(v)) {
      tried.push({ path, source, why: `it is version ${v}, and ${MIN_GIT.join('.')} or newer is needed` });
      return null;
    }
    return { path, version: v, source };
  };

  if (deps.configured?.trim()) {
    const hit = await attempt(deps.configured.trim(), 'configured');
    if (hit) return { found: hit, tried };
  }
  const name = platform === 'win32' ? 'git.exe' : 'git';
  const dirs = (envOf(env, 'PATH') ?? '').split(platform === 'win32' ? ';' : ':').filter(Boolean);
  for (const dir of dirs) {
    const hit = await attempt(join(dir.replace(/^"|"$/g, ''), name), 'path');
    if (hit) return { found: hit, tried };
  }
  for (const place of deps.known ?? knownGitPlaces(platform, env)) {
    const hit = await attempt(place, 'known');
    if (hit) return { found: hit, tried };
  }
  const fetched = deps.fetched ? await deps.fetched() : null;
  if (fetched) {
    const hit = await attempt(fetched, 'fetched');
    if (hit) return { found: hit, tried };
  }
  return { found: null, tried };
}
