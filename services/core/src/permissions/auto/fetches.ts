/**
 * ------------------------------------------------------------------
 *  Title    |  Shell commands that bring other people's files in
 *  Ref      |  DESIGN.md §5.11, §5.15 · FB-review-16nov T9, P5, D4 ·
 *           |  GH1g item 1 (B12)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  A clone, a pull, a package install and a download put
 *           |  text on this computer that the person did not write: a
 *           |  README, a script, a package's own files. They count as
 *           |  outside text the same way a page read does, and the
 *           |  files they create are named so that reading one later
 *           |  counts too (outsideFiles.ts).
 *  How      |  fetchesOf() reads the command with the shell reader
 *           |  (shell.ts), finds every command that fetches, and says
 *           |  what kind it is, which folders and files it creates and
 *           |  where they sit. A path is resolved against the folder the
 *           |  shell starts in. A pull or a fetch names no file (git
 *           |  does not say which it changed), so it taints the run and
 *           |  its thread only.
 *  Note     |  Never an allow: a command found here is only ever read
 *           |  as an input. A command it cannot read (a dynamic word,
 *           |  text piped into a shell) is left to the floors.
 *           |  TODO(phase-5): archives unpacked after a download, and
 *           |  the files a pull changed (ask git for the list).
 * ------------------------------------------------------------------
 */

import { posix } from 'node:path';
import { type Cmd, shellFacts } from './shell';

export type FetchKind = 'clone' | 'pull' | 'install' | 'download';

export interface FetchWrite {
  /** A posix path ("/C:/work/vendor/lib"). */
  path: string;
  /** A folder: everything under it came from outside. */
  tree: boolean;
}

export interface Fetch {
  kind: FetchKind;
  /** What the person sees: "git clone", "npm install", "curl -o". */
  origin: string;
  writes: FetchWrite[];
}

const val = (w: { value: string }) => w.value;

/** A word as an absolute posix path against `base`, or null when it cannot be known ($HOME, ~). */
export function resolveWord(base: string, word: string): string | null {
  if (!word || /^[~$%]/.test(word) || /[*?[\]]/.test(word)) return null;
  const v = word.replace(/\\/g, '/');
  if (/^[a-zA-Z]:\//.test(v)) return posix.normalize(`/${v}`);
  if (v.startsWith('/')) return posix.normalize(v);
  return posix.normalize(`${base.replace(/\/+$/, '')}/${v}`);
}

const lastSegment = (url: string) => {
  const clean = url.split(/[?#]/)[0] ?? url;
  const seg =
    clean
      .replace(/[\\/]+$/, '')
      .split(/[\\/:]/)
      .pop() ?? '';
  return seg;
};

/** git's global options that take a value as the next word. */
const GIT_VALUE_OPTS = new Set(['-c', '-C', '--git-dir', '--work-tree', '--namespace', '--exec-path']);
/** `git clone` options that take a value as the next word. */
const CLONE_VALUE_OPTS = new Set([
  '-b',
  '--branch',
  '-o',
  '--origin',
  '--depth',
  '-c',
  '--config',
  '--reference',
  '--reference-if-able',
  '--separate-git-dir',
  '-j',
  '--jobs',
  '--template',
  '-u',
  '--upload-pack',
  '--filter',
  '--shallow-since',
  '--shallow-exclude',
  '--server-option',
  '--bundle-uri',
  '--ref-format',
]);

function gitFetch(c: Cmd, base: string): Fetch | null {
  let dir = base;
  let i = 0;
  const a = c.args.map(val);
  for (; i < a.length; i++) {
    const w = a[i] as string;
    if (w === '-C') {
      const next = resolveWord(dir, a[i + 1] ?? '');
      if (next) dir = next;
      i++;
    } else if (GIT_VALUE_OPTS.has(w)) i++;
    else if (!w.startsWith('-')) break;
  }
  const sub = a[i];
  const rest = a.slice(i + 1);
  if (sub === 'clone') return { kind: 'clone', origin: 'git clone', writes: cloneWrites(rest, dir) };
  if (sub === 'pull' || sub === 'fetch') return { kind: 'pull', origin: `git ${sub}`, writes: [] };
  if (sub === 'remote' && rest[0] === 'update')
    return { kind: 'pull', origin: 'git remote update', writes: [] };
  if (sub === 'submodule' && /^(update|add|init|sync)$/.test(rest[0] ?? ''))
    return { kind: 'pull', origin: `git submodule ${rest[0]}`, writes: [] };
  if (sub === 'lfs' && /^(pull|fetch)$/.test(rest[0] ?? ''))
    return { kind: 'pull', origin: `git lfs ${rest[0]}`, writes: [] };
  return null;
}

/** The folder `git clone <repo> [<dir>]` (or `gh repo clone`) creates. */
function cloneWrites(rest: string[], base: string): FetchWrite[] {
  const pos: string[] = [];
  for (let i = 0; i < rest.length; i++) {
    const w = rest[i] as string;
    if (w === '--') continue;
    if (CLONE_VALUE_OPTS.has(w)) i++;
    else if (!w.startsWith('-')) pos.push(w);
  }
  const repo = pos[0];
  if (!repo) return [];
  const name = pos[1] ?? lastSegment(repo).replace(/\.git$/i, '');
  const path = name ? resolveWord(base, name) : null;
  return path ? [{ path, tree: true }] : [];
}

const NODE = new Set(['npm', 'pnpm', 'yarn', 'bun']);
const INSTALL_SUBS: Record<string, RegExp> = {
  npm: /^(install|i|in|ins|add|ci|install-test|it|update|up|upgrade|create)$/,
  pnpm: /^(install|i|add|update|up|upgrade|dlx|create|fetch)$/,
  yarn: /^(install|add|up|upgrade|dlx|create)$/,
  bun: /^(install|i|add|update|x|create)$/,
  pip: /^(install|download)$/,
  pip3: /^(install|download)$/,
  uv: /^(add|sync|pip|tool)$/,
  poetry: /^(install|add|update)$/,
  pipenv: /^(install|update|sync)$/,
  pipx: /^(install|run|inject|upgrade)$/,
  conda: /^(install|create|update)$/,
  mamba: /^(install|create|update)$/,
  cargo: /^(install|add|fetch|update|vendor)$/,
  go: /^(get|install)$/,
  composer: /^(install|require|update|create-project)$/,
  gem: /^(install|update|fetch)$/,
  bundle: /^(install|update|add)$/,
  dotnet: /^(restore|add|tool)$/,
  nuget: /^(install|restore)$/,
  brew: /^(install|upgrade|update|reinstall)$/,
  apt: /^(install|upgrade|update|reinstall)$/,
  'apt-get': /^(install|upgrade|update|reinstall)$/,
  dnf: /^(install|upgrade|update|reinstall)$/,
  yum: /^(install|upgrade|update|reinstall)$/,
  choco: /^(install|upgrade)$/,
  winget: /^(install|upgrade)$/,
  scoop: /^(install|update)$/,
  docker: /^(pull)$/,
};
/** `uv pip …` and `uv tool …` fetch only with these. */
const SECOND = /^(install|sync|upgrade|run)$/;

function installFetch(c: Cmd, base: string): Fetch | null {
  const name = c.names.find((n) => n in INSTALL_SUBS);
  if (!name) return null;
  const a = c.args.map(val);
  const words = a.filter((w) => !w.startsWith('-'));
  const sub = words[0];
  const re = INSTALL_SUBS[name] as RegExp;
  if (name === 'uv' && (sub === 'pip' || sub === 'tool') && !SECOND.test(words[1] ?? '')) return null;
  // `yarn` alone installs.
  const bareYarn = name === 'yarn' && sub === undefined;
  if (!bareYarn && !(sub && re.test(sub))) return null;
  const global = a.some((w) => /^(-g|--global|--system|--user|--tool)$/.test(w));
  const origin = `${name}${sub ? ` ${sub}` : ' install'}`;
  const writes: FetchWrite[] = [];
  if (!global && NODE.has(name)) {
    const p = resolveWord(base, 'node_modules');
    if (p) writes.push({ path: p, tree: true });
  }
  if (!global && (name === 'uv' || name === 'poetry' || name === 'pipenv')) {
    const p = resolveWord(base, '.venv');
    if (p) writes.push({ path: p, tree: true });
  }
  if (!global && (name === 'composer' || name === 'bundle')) {
    const p = resolveWord(base, 'vendor');
    if (p) writes.push({ path: p, tree: true });
  }
  return { kind: 'install', origin, writes };
}

/** `python -m pip install x` is an install. */
function pythonPip(c: Cmd, base: string): Fetch | null {
  if (!c.names.some((n) => /^(python[\d.]*|py)$/.test(n))) return null;
  const a = c.args.map(val);
  const m = a.indexOf('-m');
  if (m < 0 || a[m + 1] !== 'pip') return null;
  const sub = a.slice(m + 2).find((w) => !w.startsWith('-'));
  if (!sub || !/^(install|download)$/.test(sub)) return null;
  const t = a.findIndex((w) => w === '-t' || w === '--target');
  const target = t >= 0 ? resolveWord(base, a[t + 1] ?? '') : null;
  return { kind: 'install', origin: `pip ${sub}`, writes: target ? [{ path: target, tree: true }] : [] };
}

const URLISH = /^[a-z][a-z0-9+.-]*:\/\//i;

function downloadFetch(c: Cmd, base: string): Fetch | null {
  const a = c.args.map(val);
  const file = (w: string | undefined): FetchWrite[] => {
    const p = w ? resolveWord(base, w) : null;
    return p ? [{ path: p, tree: false }] : [];
  };
  const urls = a.filter((w) => URLISH.test(w));
  const byUrl = (dir = base): FetchWrite[] => {
    const u = urls.at(-1);
    const n = u ? lastSegment(u) : '';
    const p = resolveWord(dir, n || 'index.html');
    return p ? [{ path: p, tree: false }] : [];
  };
  const names = c.names;
  if (names.includes('curl')) {
    const writes: FetchWrite[] = [];
    let remoteName = false;
    for (let i = 0; i < a.length; i++) {
      const w = a[i] as string;
      if (w === '--output' || w === '-o') writes.push(...file(a[++i]));
      else if (w.startsWith('--output=')) writes.push(...file(w.slice(9)));
      else if (w === '--remote-name' || w === '-O' || w === '--remote-name-all') remoteName = true;
      else if (/^-[A-Za-z]{2,}$/.test(w)) {
        if (w.includes('O')) remoteName = true;
        if (w.endsWith('o')) writes.push(...file(a[++i]));
      }
    }
    if (remoteName) writes.push(...byUrl());
    return writes.length ? { kind: 'download', origin: 'curl -o', writes } : null;
  }
  if (names.includes('wget')) {
    let out: string | undefined;
    let dir: string | undefined;
    for (let i = 0; i < a.length; i++) {
      const w = a[i] as string;
      if (w === '-O' || w === '--output-document') out = a[++i];
      else if (w.startsWith('--output-document=')) out = w.slice(18);
      else if (w === '-P' || w === '--directory-prefix') dir = a[++i];
    }
    const into = dir ? (resolveWord(base, dir) ?? base) : base;
    return {
      kind: 'download',
      origin: 'wget',
      writes: out ? file(out) : byUrl(into),
    };
  }
  if (names.some((n) => /^(iwr|invoke-webrequest|irm|invoke-restmethod|start-bitstransfer)$/.test(n))) {
    const i = a.findIndex((w) => /^-(outfile|destination)$/i.test(w));
    return i >= 0 ? { kind: 'download', origin: 'Invoke-WebRequest -OutFile', writes: file(a[i + 1]) } : null;
  }
  if (names.includes('certutil') && a.some((w) => /^-urlcache$/i.test(w))) {
    const last = a.at(-1);
    return {
      kind: 'download',
      origin: 'certutil -urlcache',
      writes: last && !URLISH.test(last) && !last.startsWith('-') ? file(last) : byUrl(),
    };
  }
  return null;
}

function ghClone(c: Cmd, base: string): Fetch | null {
  if (!c.names.includes('gh')) return null;
  const a = c.args.map(val);
  const i = a.indexOf('clone');
  if (i < 1 || !/^(repo|gist)$/.test(a[0] ?? '')) return null;
  return { kind: 'clone', origin: `gh ${a[0]} clone`, writes: cloneWrites(a.slice(i + 1), base) };
}

/** Every fetching command in `text`, in order. */
export function fetchesOf(text: string, base = '/'): Fetch[] {
  const out: Fetch[] = [];
  let facts: ReturnType<typeof shellFacts>;
  try {
    facts = shellFacts(text.normalize('NFKC'));
  } catch {
    return out;
  }
  for (const c of facts.commands) {
    const f =
      (c.names.includes('git') ? gitFetch(c, base) : null) ??
      ghClone(c, base) ??
      pythonPip(c, base) ??
      installFetch(c, base) ??
      downloadFetch(c, base);
    if (f) out.push(f);
  }
  return out;
}

/** Does `text` hold a command that brings outside files in? (No paths needed.) */
export const fetchesAny = (text: string): boolean => fetchesOf(text).length > 0;
