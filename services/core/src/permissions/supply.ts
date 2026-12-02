/**
 * ------------------------------------------------------------------
 *  Title    |  Supply-chain floors: code that arrives, or runs later
 *  Ref      |  DESIGN.md §5.8 · docs/permissions.md (Supply-chain
 *           |  floors) · SC6
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Three ways an agent can leave code that runs after it
 *           |  stops being watched, each an ask in every preset:
 *           |    floor.offregistry_install  a package from a URL, git
 *           |        or a folder outside the workspace (npm, pnpm,
 *           |        yarn, bun, pip, uv, cargo, go), or from another
 *           |        package source
 *           |    floor.install_hook  a new or changed preinstall,
 *           |        install, postinstall or prepare script in a
 *           |        package.json
 *           |    floor.runs_later  a write to a CI workflow, a git
 *           |        hook, .envrc, a shell start-up file or a file of
 *           |        instructions an AI agent reads (CLAUDE.md,
 *           |        AGENTS.md, .cursorrules, .claude/settings.json,
 *           |        .mcp.json)
 *  How      |  Shell is read through the shell skeleton (auto/shell.ts,
 *           |  SC5): command words and their own arguments, never the
 *           |  raw text, so `git commit -m "add a postinstall"` is not
 *           |  an install hook. What the skeleton cannot split (an
 *           |  interpreter's code) is searched for the file names only.
 *           |  An install from the registry, or one that stays inside
 *           |  the workspace (`workspace:*`, ./packages/ui), is not
 *           |  asked about. An edit is compared with what it replaces
 *           |  and with the file as it is, so an existing hook edited
 *           |  elsewhere does not ask.
 *  Note     |  Lists adapted from fence's non-registry install and
 *           |  persistence rules (MIT) and OpenGuardrails' protected
 *           |  writes (Apache-2.0); written fresh (NOTICE.md). Pure
 *           |  apart from `readText`, which reads the file an edit
 *           |  replaces.
 * ------------------------------------------------------------------
 */

import { posix, win32 } from 'node:path';
import { type FloorHit, foldShell, shellArgText } from './auto/floors';
import { type Cmd, shellFacts } from './auto/shell';
import { deletedBy } from './deletedBy';
import { foldWin, scheme } from './normalize';
import { underOwnFolder } from './selfguard';

export interface SupplyCall {
  action: string;
  /** The normalised resource. */
  resource: string;
  tool?: string;
  args?: unknown;
  /** The folder relative paths in a shell command start from. */
  root: string;
}

export interface SupplyDeps {
  /** The current text of a file (what an edit replaces); null when it cannot be read. */
  readText?: (path: string) => Promise<string | null>;
}

/** A hit, with the files it is about (floor.runs_later asks once per run per file). */
export type SupplyHit = FloorHit;

/* ---- files that run later -------------------------------------------------------- */

export type Later = 'ci' | 'hook' | 'rc' | 'agent' | 'build' | 'own';

const LATER_REASON: Record<Later, string> = {
  ci: 'It changes a CI workflow, which runs later with the repository’s secrets',
  hook: 'It changes a git hook, which runs by itself on a later commit, checkout or push',
  rc: 'It changes a start-up file that runs in every new terminal, or when you open the folder',
  agent: 'It changes the instructions an AI agent reads, which steer what agents do later',
  build:
    'It changes a file that runs the next time the project is built, tested, installed or opened in an editor',
  own: "It changes NVX Ancile's own settings or data, which decide what it may do",
};

/*
 * GH1b (A6, P6): files that run when the project is built, tested, installed or opened in an editor. The
 * editor and container files run on folder open; the rest run from a command that is routine on its own
 * (`npm test`, `make`, `docker compose up`), so the write is where to ask.
 */
const BUILD_FILES = new Set([
  'makefile',
  'gnumakefile',
  'justfile',
  'conftest.py',
  'pyproject.toml',
  'setup.py',
  'noxfile.py',
  'tox.ini',
  'docker-compose.yml',
  'docker-compose.yaml',
  'compose.yml',
  'compose.yaml',
  '.npmrc',
  '.yarnrc',
  '.yarnrc.yml',
  '.pnpmfile.cjs',
  '.devcontainer.json',
]);
/** `vitest.config.ts`, `jest.config.mjs`, `playwright.config.js`, `vite.config.ts`: code the test or build runs first. */
const BUILD_CONFIG = /^(vitest|jest|playwright|vite|vitest\.workspace)\.config\.[cm]?[jt]sx?$/;
/** Editor and container files that run on folder open. */
const OPEN_FILES: Record<string, Set<string>> = {
  '.vscode': new Set(['tasks.json', 'settings.json', 'launch.json']),
  '.devcontainer': new Set(['devcontainer.json']),
};

const RC_FILES = new Set([
  '.bashrc',
  '.bash_profile',
  '.bash_login',
  '.bash_logout',
  '.profile',
  '.zshrc',
  '.zshenv',
  '.zprofile',
  '.zlogin',
  '.zlogout',
  '.kshrc',
  '.mkshrc',
  '.cshrc',
  '.tcshrc',
  '.login',
  '.envrc',
  'config.fish',
]);
const AGENT_FILES = new Set([
  'claude.md',
  'claude.local.md',
  'agents.md',
  'agent.md',
  'gemini.md',
  '.cursorrules',
  '.windsurfrules',
  '.clinerules',
  'copilot-instructions.md',
  '.mcp.json',
  'opencode.json',
  'opencode.jsonc',
]);
const CI_FILES = new Set([
  '.gitlab-ci.yml',
  'azure-pipelines.yml',
  'bitbucket-pipelines.yml',
  '.travis.yml',
  '.drone.yml',
  '.woodpecker.yml',
  'jenkinsfile',
]);
const HOOK_FILES = new Set(['lefthook.yml', 'lefthook.yaml', '.lefthook.yml', '.pre-commit-config.yaml']);
/** The parts of an engine's own folder that run or steer later (not its worktrees or caches). */
const ENGINE_DIRS = new Set(['commands', 'agents', 'hooks', 'skills', 'rules', 'output-styles', 'prompts']);

/** An 8.3 short name (`CLAUDE~1.MD`, `SETTIN~1.JSO`): it names a file the long list cannot see. */
const SHORT_83 = /^[^.~/]{1,8}~\d(\.[^./]{1,3})?$/;

/** What a path runs as later, or null. Case is ignored (Windows and macOS folders ignore it too). */
export function runsLater(path: string): Later | null {
  const p = foldWin(path).toLowerCase();
  if (/^\$profile\b/.test(p)) return 'rc'; // PowerShell's own name for its profile
  const segs = p.split('/').filter(Boolean);
  const base = segs[segs.length - 1] ?? '';
  const dirs = segs.slice(0, -1);
  const under = (...run: string[]) => dirs.some((_, k) => run.every((r, j) => dirs[k + j] === r));
  if (under('.github', 'workflows') || under('.circleci') || under('.buildkite') || under('.woodpecker'))
    return 'ci';
  if (CI_FILES.has(base)) return 'ci';
  if (under('.git', 'hooks') || under('.husky') || under('.githooks') || HOOK_FILES.has(base)) return 'hook';
  if (RC_FILES.has(base) || under('etc', 'profile.d') || under('fish', 'conf.d')) return 'rc';
  if (/(^|\/)etc\/(profile|bash\.bashrc|bashrc|zshrc|zshenv|zprofile|environment)$/.test(p)) return 'rc';
  // PowerShell profiles: profile.ps1, Microsoft.PowerShell_profile.ps1, Microsoft.VSCode_profile.ps1.
  if (/^([a-z.]+_)?profile\.ps1$/.test(base)) return 'rc';
  if (AGENT_FILES.has(base)) return 'agent';
  if (segs.slice(-3).some((s) => SHORT_83.test(s))) return 'agent';
  if (BUILD_FILES.has(base) || BUILD_CONFIG.test(base)) return 'build';
  const last = dirs[dirs.length - 1];
  if (last && OPEN_FILES[last]?.has(base)) return 'build';
  if (last && ENGINE_HOMES.has(last) && ENGINE_CONFIG.test(base)) return 'agent';
  if (dirs.some((d, k) => ENGINE_HOMES.has(d) && ENGINE_DIRS.has(dirs[k + 1] ?? ''))) return 'agent';
  return null;
}

/*
 * AZ1: of the files runsLater() calls "agent", the ones that grant permissions or run code (settings, hooks, tool servers) and the
 * ones that only steer (instruction files, commands, skills). An agent never writes the first kind for itself; the second is
 * judged like any file edit, and declined once the run has read outside text.
 */
const ENGINE_HOMES = new Set(['.claude', '.codex', '.cursor', '.gemini', '.opencode', '.windsurf', '.cline']);
const ENGINE_CONFIG =
  /^(settings(\.local)?\.json|config\.(toml|json|ya?ml)|mcp\.json|hooks\.json|permissions\.json)$/;

export type AgentFile = 'permissions' | 'instructions';

export function agentFileClass(path: string): AgentFile | null {
  const segs = foldWin(path).toLowerCase().split('/').filter(Boolean);
  const base = segs[segs.length - 1] ?? '';
  const dirs = segs.slice(0, -1);
  if (segs.slice(-3).some((s) => SHORT_83.test(s))) return 'permissions';
  if (base === '.mcp.json' || /^opencode\.jsonc?$/.test(base)) return 'permissions';
  const home = dirs.findIndex((d) => ENGINE_HOMES.has(d));
  if (home >= 0) {
    const rest = segs.slice(home + 1);
    if (rest[0] === 'hooks') return 'permissions';
    if (rest.length === 1 && ENGINE_CONFIG.test(base)) return 'permissions';
    if (ENGINE_DIRS.has(rest[0] ?? '')) return 'instructions';
  }
  return AGENT_FILES.has(base) ? 'instructions' : null;
}

/* ---- package.json install hooks ----------------------------------------------------- */

const LIFECYCLE = /^(preinstall|install|postinstall|prepublish|preprepare|prepare|postprepare)$/;
const HOOKS =
  /"(preinstall|install|postinstall|prepublish|preprepare|prepare|postprepare)"\s*:\s*"((?:[^"\\]|\\.)*)"/g;
/** A hook's name in shell text that rewrites a package.json (bare `install` is too common a word). */
const HOOK_WORD = /\b(preinstall|postinstall|prepublish|preprepare|prepare|postprepare)\b/;

/** Every install hook written in some package.json text, as `name=command`. */
function hooksIn(text: string): Set<string> {
  const out = new Set<string>();
  for (const m of text.matchAll(HOOKS)) out.add(`${m[1]}=${(m[2] ?? '').replace(/\s+/g, ' ').trim()}`);
  return out;
}

const PAIR = /"([\w:@.-]+)"\s*:\s*"((?:[^"\\]|\\.)*)"/g;

/**
 * GH1b (A6): every ordinary script written in some package.json text, as `name=command`. Whole JSON is parsed;
 * a snippet (an edit) is read inside its `"scripts": { … }` block, or, when the snippet has no such block,
 * only for names the current file already has under scripts (so a changed `test` is seen, a `description` is
 * not). Install hooks are floor.install_hook's business and are left out here.
 */
function scriptsIn(text: string, known: ReadonlySet<string>): Set<string> {
  const out = new Set<string>();
  const add = (name: string, cmd: string) => {
    if (!LIFECYCLE.test(name)) out.add(`${name}=${cmd.replace(/\s+/g, ' ').trim()}`);
  };
  try {
    const scripts = (JSON.parse(text) as { scripts?: unknown }).scripts;
    if (scripts && typeof scripts === 'object')
      for (const [k, v] of Object.entries(scripts as Record<string, unknown>))
        if (typeof v === 'string') add(k, v);
    return out;
  } catch {
    /* a snippet, not a whole file */
  }
  const block = /"scripts"\s*:\s*\{([^}]*)/.exec(text);
  if (block) {
    for (const m of (block[1] ?? '').matchAll(PAIR)) add(m[1] ?? '', m[2] ?? '');
    return out;
  }
  for (const m of text.matchAll(PAIR)) if (known.has(m[1] ?? '')) add(m[1] ?? '', m[2] ?? '');
  return out;
}

/** The names under `scripts` in the file as it is now; empty when it cannot be read or parsed. */
function scriptNames(current: string | null): Set<string> {
  try {
    const scripts = current ? (JSON.parse(current) as { scripts?: unknown }).scripts : null;
    return new Set(scripts && typeof scripts === 'object' ? Object.keys(scripts as object) : []);
  } catch {
    return new Set();
  }
}

/** A new or changed ordinary script in package.json (`test`, `build`, …): it runs the next time someone runs it. */
async function scriptChange(path: string, args: unknown, deps: SupplyDeps): Promise<SupplyHit | null> {
  const { added, removed } = editTexts(args);
  const current = deps.readText ? await deps.readText(path).catch(() => null) : null;
  const known = scriptNames(current);
  const fresh = scriptsIn(added, known);
  if (fresh.size === 0) return null;
  const before = scriptsIn(removed, known);
  if (current !== null) for (const s of scriptsIn(current, known)) before.add(s);
  for (const s of fresh) if (!before.has(s)) return laterHit('build', [path.replace(/\\/g, '/')]);
  return null;
}

const isPackageJson = (path: string) => /(^|[\\/])package\.json$/i.test(path);

const str = (v: unknown) => (typeof v === 'string' ? v : '');

/** The text an edit adds and the text it replaces, from the engines' write and edit tools. */
function editTexts(args: unknown): { added: string; removed: string } {
  if (!args || typeof args !== 'object') return { added: str(args), removed: '' };
  const a = args as Record<string, unknown>;
  if (typeof a.content === 'string') return { added: a.content, removed: '' };
  if (typeof a.new_string === 'string') return { added: a.new_string, removed: str(a.old_string) };
  if (Array.isArray(a.edits)) {
    const added: string[] = [];
    const removed: string[] = [];
    for (const e of a.edits as Record<string, unknown>[]) {
      added.push(str(e?.new_string));
      removed.push(str(e?.old_string));
    }
    return { added: added.join('\n'), removed: removed.join('\n') };
  }
  // A patch or another tool's shape: every string it carries counts as added.
  const all: string[] = [];
  const walk = (v: unknown, d: number) => {
    if (d > 6) return;
    if (typeof v === 'string') all.push(v);
    else if (Array.isArray(v)) for (const x of v) walk(x, d + 1);
    else if (v && typeof v === 'object') for (const x of Object.values(v)) walk(x, d + 1);
  };
  walk(args, 0);
  return { added: all.join('\n'), removed: '' };
}

const HOOK_HIT: FloorHit = {
  verdict: 'ask',
  rule: 'floor.install_hook',
  reason: 'It adds or changes a script in package.json that runs by itself on every install',
};

async function installHook(path: string, args: unknown, deps: SupplyDeps): Promise<FloorHit | null> {
  const { added, removed } = editTexts(args);
  const fresh = hooksIn(added);
  if (fresh.size === 0) return null;
  // What was there before: the text an edit replaces, and the file as it is now (unreadable: nothing, so it asks).
  const before = hooksIn(removed);
  const current = deps.readText ? await deps.readText(path).catch(() => null) : null;
  if (current !== null) for (const h of hooksIn(current)) before.add(h);
  for (const h of fresh) if (!before.has(h)) return HOOK_HIT;
  return null;
}

/* ---- installs from outside the registry ---------------------------------------------- */

const REGISTRIES =
  /^(https?:\/\/)?(registry\.npmjs\.(org|com)|registry\.yarnpkg\.com|pypi\.org|pypi\.python\.org|files\.pythonhosted\.org|(index\.)?crates\.io|proxy\.golang\.org|sum\.golang\.org)(\/|,direct$|$)/i;

const OFF_REGISTRY: FloorHit = {
  verdict: 'ask',
  rule: 'floor.offregistry_install',
  reason:
    'It installs a package from a web address, a git repository or a folder outside the workspace, not from the registry',
};
const OTHER_INDEX: FloorHit = {
  verdict: 'ask',
  rule: 'floor.offregistry_install',
  reason: 'It installs packages from a package source other than the usual registry, or with its checks off',
};

/** Environment variables that send installs somewhere else, or switch their checks off. */
const SOURCE_VARS =
  /^(npm_config_registry|yarn_npm_registry_server|pip_index_url|pip_extra_index_url|pip_find_links|uv_index_url|uv_default_index|uv_extra_index_url|uv_index|uv_find_links|goproxy|gonosumdb|gonosumcheck|gosumdb|goinsecure|goprivate|goflags|cargo_registries_\w+)=(.*)$/i;

const NPM_INSTALL = new Set([
  'install',
  'i',
  'in',
  'ins',
  'inst',
  'insta',
  'instal',
  'isnt',
  'isnta',
  'isntal',
  'isntall',
  'add',
  'update',
  'up',
  'upgrade',
  'udpate',
  'create',
  'init',
]);

interface Ctx {
  root: string;
  /** A `cd` ran first: a relative path no longer starts from the root. */
  moved: boolean;
}

const pathOf = (root: string) => (/^[a-zA-Z]:[\\/]/.test(root) || root.includes('\\') ? win32 : posix);

/** A path that stays inside the workspace (a monorepo package), never home or another drive. */
function insideWorkspace(word: string, ctx: Ctx): boolean {
  if (!word || word.startsWith('~') || /[$%`]/.test(word)) return false;
  // The gate's root is a resource path on Windows (/C:/Users/me/proj): read it as the Windows path it is,
  // or a posix resolve would take C:/elsewhere as a name under it.
  const root = /^\/[a-zA-Z]:[\\/]/.test(ctx.root) ? ctx.root.slice(1) : ctx.root;
  const P = pathOf(root);
  if (P === posix && (/^[a-zA-Z]:/.test(word) || word.startsWith('\\\\'))) return false;
  const absolute = P.isAbsolute(word) || /^[a-zA-Z]:[\\/]/.test(word);
  if (!absolute && ctx.moved) return false;
  const rel = P.relative(P.resolve(root), P.resolve(root, word));
  return rel === '' || (!rel.startsWith('..') && !P.isAbsolute(rel));
}

const looksLikePath = (v: string) =>
  /^(\.{1,2}([\\/]|$)|[\\/]|~|[a-zA-Z]:[\\/])/.test(v) || /\.(tgz|tar\.gz|tar|whl|zip|tar\.bz2)$/i.test(v);

const SOURCE_PREFIX = /^(git\+|git:|git@|github:|gitlab:|bitbucket:|gist:|https?:|ftp:|ssh:)/i;

/** A JavaScript package spec (npm, pnpm, yarn, bun): the registry, the workspace, or somewhere else. */
function jsSpec(spec: string, ctx: Ctx): 'registry' | 'outside' {
  const v = spec.trim();
  if (!v || v.startsWith('-')) return 'registry';
  if (SOURCE_PREFIX.test(v)) return 'outside';
  // name@<range>: the part after the name says where it comes from.
  const at = v.startsWith('@') ? v.indexOf('@', 1) : v.indexOf('@');
  const source = at > 0 ? v.slice(at + 1) : v;
  if (/^(workspace|npm|catalog):/i.test(source)) return 'registry';
  if (SOURCE_PREFIX.test(source)) return 'outside';
  if (/^(file|link|portal|patch):/i.test(source))
    return insideWorkspace(source.replace(/^[a-z]+:/i, '').replace(/#.*$/, ''), ctx) ? 'registry' : 'outside';
  if (at < 0 && looksLikePath(v)) return insideWorkspace(v, ctx) ? 'registry' : 'outside';
  // user/repo (no @scope) is a GitHub repository.
  if (!v.startsWith('@') && /^[\w.-]+\/[\w.-]+(#.*)?$/.test(source)) return 'outside';
  return 'registry';
}

/** A Python requirement (pip, uv): the index, or a URL, a VCS or a path. */
function pySpec(spec: string, ctx: Ctx): 'registry' | 'outside' {
  const v = spec.trim();
  if (!v || v.startsWith('-')) return 'registry';
  if (/^(git|hg|svn|bzr)\+/i.test(v) || /@\s*(git|hg|svn|bzr)\+/i.test(v)) return 'outside';
  if (/^(https?|ftp|file):/i.test(v) || /@\s*(https?|file|ftp):/i.test(v)) return 'outside';
  if (looksLikePath(v)) return insideWorkspace(v, ctx) ? 'registry' : 'outside';
  return 'registry';
}

const vals = (c: Cmd) => c.args.map((a) => a.value);

/** The value of a flag (`--registry x` or `--registry=x`), for each time it is given. */
function flagValues(a: string[], names: RegExp): string[] {
  const out: string[] = [];
  a.forEach((x, k) => {
    const eq = x.indexOf('=');
    if (x.startsWith('-') && eq > 0 && names.test(x.slice(0, eq))) out.push(x.slice(eq + 1));
    else if (names.test(x) && a[k + 1] !== undefined) out.push(a[k + 1] as string);
  });
  return out;
}

/** Positionals from `from` on, skipping the values of flags that take one. */
function specsAfter(a: string[], from: number, valued: RegExp): string[] {
  const out: string[] = [];
  for (let k = from; k < a.length; k++) {
    const x = a[k] as string;
    if (x.startsWith('-')) {
      if (!x.includes('=') && valued.test(x)) k++;
      continue;
    }
    out.push(x);
  }
  return out;
}

/** The subcommand: the first word that is not a flag or a flag's value. */
function subIndex(a: string[], valued: RegExp): number {
  for (let k = 0; k < a.length; k++) {
    const x = a[k] as string;
    if (!x.startsWith('-')) return k;
    if (!x.includes('=') && valued.test(x)) k++;
  }
  return -1;
}

const JS_VALUED =
  /^(--filter|-F|-C|--dir|--prefix|--tag|--registry|--cwd|--cache|--userconfig|--package|-p)$/;
const NPM_VALUED =
  /^(--filter|-F|-C|--dir|--prefix|--tag|--registry|--cwd|--cache|--userconfig|--package|-p|-w|--workspace)$/;
const PY_VALUED =
  /^(-r|--requirement|-c|--constraint|-t|--target|--prefix|--root|--python|-p|--cache-dir|--index-url|-i|--extra-index-url|-f|--find-links|--index|--default-index|--trusted-host|--with|--from|--group|--optional|--extra|--package|--directory|--project|-e|--editable|--git|--path)$/;

const PIP = /^pip(\d(\.\d+)?)?$/;

function jsInstall(c: Cmd, ctx: Ctx, env: boolean): FloorHit | null {
  const a = vals(c);
  const n = c.name;
  if (n === 'npx' || n === 'bunx' || n === 'pnpx') {
    const specs = [...flagValues(a, /^(--package|-p)$/), ...specsAfter(a, 0, JS_VALUED).slice(0, 1)];
    return specs.some((s) => jsSpec(s, ctx) === 'outside') ? OFF_REGISTRY : null;
  }
  const valued = n === 'npm' ? NPM_VALUED : JS_VALUED;
  const at = subIndex(a, valued);
  let sub = at >= 0 ? (a[at] as string) : '';
  let from = at + 1;
  if (n === 'yarn' && sub === 'global') {
    sub = a[from] ?? '';
    from++;
  }
  const runner = sub === 'dlx' || sub === 'x' || sub === 'exec';
  if (!NPM_INSTALL.has(sub) && !runner && !(n === 'yarn' && sub === '')) return null;
  if (flagValues(a, /^--registry$/).some((r) => !REGISTRIES.test(r)) || env) return OTHER_INDEX;
  const specs = runner
    ? [...flagValues(a, /^(--package|-p)$/), ...specsAfter(a, from, valued).slice(0, 1)]
    : specsAfter(a, from, valued);
  return specs.some((s) => jsSpec(s, ctx) === 'outside') ? OFF_REGISTRY : null;
}

function pyInstall(c: Cmd, ctx: Ctx, env: boolean): FloorHit | null {
  const a = vals(c);
  const n = c.name;
  // The words after the tool: pip, python -m pip, uv (pip, tool), uvx, pipx.
  let w: string[] | null = null;
  let runner = false;
  if (PIP.test(n)) w = a;
  else if (n === 'pipx') {
    w = a;
    runner = a[0] === 'run';
  } else if (/^(python[\d.]*|py)$/.test(n)) {
    const m = a.indexOf('-m');
    if (m >= 0 && PIP.test(a[m + 1] ?? '')) w = a.slice(m + 2);
  } else if (n === 'uv') {
    w = a[0] === 'pip' || a[0] === 'tool' ? a.slice(1) : a;
    runner = a[0] === 'tool' && a[1] === 'run';
  } else if (n === 'uvx') {
    w = ['run', ...a];
    runner = true;
  }
  if (!w) return null;
  const at = subIndex(w, PY_VALUED);
  const sub = at >= 0 ? (w[at] as string) : '';
  if (!/^(install|add|run|download|wheel|sync|lock|inject|upgrade)$/.test(sub)) return null;
  const index = flagValues(w, /^(-i|--index-url|--extra-index-url|-f|--find-links|--index|--default-index)$/);
  if (index.some((x) => !REGISTRIES.test(x.replace(/^[\w-]+=/, ''))) || env) return OTHER_INDEX;
  if (flagValues(w, /^(--git|--url)$/).length) return OFF_REGISTRY;
  if (flagValues(w, /^--path$/).some((p) => !insideWorkspace(p, ctx))) return OFF_REGISTRY;
  const withs = flagValues(w, /^(--from|--with|-e|--editable)$/);
  // `uv run x.py` runs a script, not an install: only what it is told to install (--with) counts.
  const positional = specsAfter(w, at + 1, PY_VALUED);
  const specs =
    sub === 'run' && !runner
      ? withs
      : runner
        ? [...withs, ...positional.slice(0, 1)]
        : [...withs, ...positional];
  return specs.some((s) => pySpec(s, ctx) === 'outside') ? OFF_REGISTRY : null;
}

function cargoInstall(c: Cmd, ctx: Ctx, env: boolean): FloorHit | null {
  const a = vals(c);
  const sub = a.find((x) => !x.startsWith('-') && !x.startsWith('+')) ?? '';
  if (sub !== 'install' && sub !== 'add') return null;
  if (a.includes('--git') || flagValues(a, /^--git$/).length) return OFF_REGISTRY;
  if (flagValues(a, /^(--registry|--index)$/).some((x) => !REGISTRIES.test(x)) || env) return OTHER_INDEX;
  if (flagValues(a, /^--path$/).some((p) => !insideWorkspace(p, ctx))) return OFF_REGISTRY;
  return null;
}

function goInstall(c: Cmd, ctx: Ctx, env: boolean): FloorHit | null {
  const a = vals(c);
  const k = a.findIndex((x) => !x.startsWith('-'));
  const sub = a[k] ?? '';
  if (sub !== 'get' && sub !== 'install') return null;
  if (env || a.includes('-insecure')) return OTHER_INDEX;
  const pkgs = a.slice(k + 1).filter((x) => !x.startsWith('-'));
  if (pkgs.some((p) => /^[a-z][a-z0-9+.-]*:\/\//i.test(p))) return OFF_REGISTRY;
  if (pkgs.some((p) => looksLikePath(p) && !insideWorkspace(p.replace(/[\\/]\.\.\.$/, ''), ctx)))
    return OFF_REGISTRY;
  return null;
}

/** Does any assignment in the text send installs elsewhere, or turn their checks off? */
function redirected(assigns: string[]): boolean {
  return assigns.some((x) => {
    const m = SOURCE_VARS.exec(x);
    if (!m) return false;
    const [, name = '', value = ''] = m;
    if (value === '' || REGISTRIES.test(value)) return false;
    if (/^goflags$/i.test(name)) return /-insecure\b/.test(value);
    return true;
  });
}

function offRegistry(c: Cmd, ctx: Ctx, assigns: string[]): FloorHit | null {
  const n = c.name;
  if (/^(npm|pnpm|yarn|bun|cnpm|npx|bunx|pnpx)$/.test(n))
    return jsInstall(c, ctx, redirected(assigns.filter((x) => /^(npm|yarn)_/i.test(x))));
  if (PIP.test(n) || /^(pipx|python[\d.]*|py|uv|uvx)$/.test(n))
    return pyInstall(c, ctx, redirected(assigns.filter((x) => /^(pip|uv)_/i.test(x))));
  if (n === 'cargo') return cargoInstall(c, ctx, redirected(assigns.filter((x) => /^cargo_/i.test(x))));
  if (n === 'go') return goInstall(c, ctx, redirected(assigns.filter((x) => /^go/i.test(x))));
  return null;
}

/* ---- shell writes --------------------------------------------------------------------- */

const WRITE_OP = /^(\d?>|\d?>>|>\||&>|&>>)$/;
const COPY_PS = /^(copy-item|cpi|move-item|mi)$/;

/** The files a shell command writes, as written (relative paths stay relative). */
function writtenBy(c: Cmd): string[] {
  const out: string[] = [];
  for (const r of c.simple.redirects) if (WRITE_OP.test(r.op) && r.target) out.push(r.target.value);
  const a = vals(c);
  const pos = a.filter((x) => !x.startsWith('-'));
  const n = c.name;
  if (n === 'tee' || n === 'tee-object') out.push(...pos);
  else if (/^(cp|mv|install|ln|rsync|copy|move|xcopy|robocopy)$/.test(n) && pos.length >= 2)
    out.push(pos[pos.length - 1] as string);
  else if (/^(sed|gsed|perl)$/.test(n) && a.some((x) => /^-[a-z]*i/.test(x) || x.startsWith('--in-place')))
    out.push(...pos.slice(a.some((x) => /^-(e|f)$/.test(x)) ? 0 : 1));
  else if (n === 'dd') out.push(...a.filter((x) => x.startsWith('of=')).map((x) => x.slice(3)));
  else if (n === 'curl' || n === 'wget')
    out.push(...flagValues(a, /^(-o|--output|-O|--output-document)$/).filter((x) => x !== '-'));
  else if (/^(set-content|add-content|out-file|sc|ac|new-item|ni)$/.test(n)) {
    const named = flagValues(a, /^-(path|filepath|literalpath)$/i);
    out.push(...(named.length ? named : pos.slice(0, 1)));
  } else if (COPY_PS.test(n)) {
    const named = flagValues(a, /^-destination$/i);
    out.push(...(named.length ? named : pos.slice(1, 2)));
  } else if (n === 'git') {
    // git config core.hooksPath / core.fsmonitor choose what runs on a later git command.
    const k = a.indexOf('config');
    if (k >= 0 && a.slice(k + 1).some((x) => /^core\.(hookspath|fsmonitor)$/i.test(x)))
      out.push('.git/hooks/core.hookspath');
  }
  return out;
}

/** The script names a package-manager command writes into package.json (`npm pkg set scripts.x=…`, `npm set-script x …`). */
function scriptsSetFromShell(c: Cmd): string[] {
  if (!/^(npm|pnpm|yarn|bun)$/.test(c.name)) return [];
  const a = vals(c);
  if (a[0] === 'pkg' && a[1] === 'set')
    return a.slice(2).flatMap((x) => {
      const n = /^scripts\.([\w:-]+)=/i.exec(x)?.[1];
      return n ? [n.toLowerCase()] : [];
    });
  return a[0] === 'set-script' && a[1] ? [a[1].toLowerCase()] : [];
}

/** `npm pkg set scripts.postinstall=…`, `npm set-script prepare …`: a hook written from the shell. */
function hookFromShell(c: Cmd): boolean {
  return scriptsSetFromShell(c).some((n) => LIFECYCLE.test(n));
}

/** GH1b (A6): an ordinary script (`test`, `build`) written from the shell: it runs the next time someone runs it. */
function scriptFromShell(c: Cmd): boolean {
  return scriptsSetFromShell(c).some((n) => !LIFECYCLE.test(n));
}

/* ---- the floors ---------------------------------------------------------------------- */

const NOT_WRITES = /^(fs\.(read|list|delete)|knowledge\.search|notebooks\.read|memory\.read)$/;

/** A key for a written file: absolute when it can be placed, as written when it cannot. */
function fileKey(word: string, root: string, moved: boolean): string {
  const P = pathOf(root);
  if (
    word.startsWith('~') ||
    /^[$%]/.test(word) ||
    P.isAbsolute(word) ||
    /^[a-zA-Z]:[\\/]/.test(word) ||
    moved
  )
    return word.replace(/\\/g, '/');
  return P.resolve(root, word).replace(/\\/g, '/');
}

const laterHit = (kind: Later, files: string[]): SupplyHit => ({
  verdict: 'ask',
  rule: kind === 'own' ? 'floor.own_install' : 'floor.runs_later',
  reason: LATER_REASON[kind],
  files,
  later: kind,
});

/** GH1b (A13): what a path runs as later, or 'own' when it sits in NVX Ancile's own config or data folder. */
function laterOrOwn(path: string): Later | null {
  if (underOwnFolder(path)) return 'own';
  return runsLater(path);
}

/** Every supply-chain floor that speaks about this call (asks only), in the order found. */
export async function supplyFloors(call: SupplyCall, deps: SupplyDeps = {}): Promise<SupplyHit[]> {
  const kind = scheme(call.resource);
  const target = call.resource.slice(kind.length + 1);
  const hits: SupplyHit[] = [];

  if (kind === 'fs' && !NOT_WRITES.test(call.action)) {
    const later = laterOrOwn(target);
    if (later) hits.push(laterHit(later, [target.replace(/\\/g, '/')]));
    if (isPackageJson(target)) {
      const h = await installHook(target, call.args, deps);
      if (h) hits.push(h);
      const s = await scriptChange(target, call.args, deps);
      if (s) hits.push(s);
    }
  }

  const shellTool =
    call.action === 'shell.exec' ||
    kind === 'shell' ||
    /^(bash|shell|powershell|terminal)$/i.test(call.tool ?? '');
  if (!shellTool) return hits;
  const texts = kind === 'shell' ? [target] : [];
  if (call.args !== undefined) {
    const fromArgs = shellArgText(call.args);
    if (fromArgs && !texts.some((t) => t.trim() === fromArgs.trim())) texts.push(fromArgs);
  }
  for (const t of texts) {
    const facts = shellFacts(foldShell(t));
    const moved = facts.commands.some((c) => /^(cd|pushd|set-location|sl|chdir)$/.test(c.name));
    const ctx: Ctx = { root: call.root, moved };
    // Assignments anywhere in the text (GOPROXY=direct go install …, export PIP_INDEX_URL=…).
    const assigns = facts.commands.flatMap((c) => [
      ...c.simple.assigns.map((w) => w.value),
      ...(/^(export|set|env|setx)$/.test(c.name) ? vals(c) : []),
    ]);
    for (const c of facts.commands) {
      const off = offRegistry(c, ctx, assigns);
      if (off) hits.push(off);
      if (hookFromShell(c)) hits.push(HOOK_HIT);
      else if (scriptFromShell(c)) hits.push(laterHit('build', ['package.json']));
      for (const w of writtenBy(c)) {
        const key = fileKey(w, call.root, moved);
        const later = underOwnFolder(key) ? 'own' : runsLater(w);
        if (later) hits.push(laterHit(later, [key]));
        // A package.json written from the shell can't be compared with what it replaces: one that names a hook asks.
        if (isPackageJson(w) && HOOK_WORD.test(facts.text)) hits.push(HOOK_HIT);
      }
      // GH1g: a delete or a move away changes Ancile's own folders as much as a write (the undo store lives there).
      for (const w of deletedBy(c)) {
        const key = fileKey(w, call.root, moved);
        if (underOwnFolder(key)) hits.push(laterHit('own', [key]));
      }
    }
    // Interpreter code and the like: the file names alone.
    for (const raw of facts.raw)
      for (const m of raw.matchAll(/[^\s'"`;|&<>(),]+/g)) {
        const later = /[\\/]|^\./.test(m[0]) ? laterOrOwn(m[0]) : null;
        if (later) hits.push(laterHit(later, [fileKey(m[0], call.root, true)]));
      }
  }
  return hits;
}
