/**
 * ------------------------------------------------------------------
 *  Title    |  Shell commands that only read
 *  Ref      |  SC5 · docs/permissions.md (Presets) · docs/auto-mode.md · GH1a
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  A positive allow-list. `git status`, `rg -n TODO src` and
 *           |  `ls -la src` read and nothing else, so in Balanced,
 *           |  Hands-off and Auto they run without asking. Careful still
 *           |  asks (its policy makes every shell command critical).
 *  How      |  readOnlyShell() first checks that a reader exists for the
 *           |  grammar the runner will use (grammar.ts: POSIX in full,
 *           |  cmd only through its strict reader, PowerShell never),
 *           |  then reads the command with the shell skeleton and says
 *           |  yes only when every command in it is on the list, with
 *           |  none of its unsafe arguments (rg --pre, sort -o, git
 *           |  --output, --no-index, find -exec, tail -f, …), no redirect
 *           |  that writes, no substitution, variable, assignment or
 *           |  group, and everything it will open inside the workspace,
 *           |  outside the protected files and allowed by the scope:
 *           |  every file a glob matches, the real path behind a link or
 *           |  an 8.3 short name, each part of a comma list, a flag's
 *           |  attached or `-name:value` path, a `rev:path` word, and
 *           |  for a recursive reader (grep -r, rg, git grep, findstr /s)
 *           |  no protected file anywhere under its target. Launchers
 *           |  (env, xargs, sudo, sh -c, npx, node -e, python -c) are
 *           |  never on the list. Anything it is unsure of falls through
 *           |  to the path that asks.
 *  Note     |  It never overrules a floor: the gate asks it only about a
 *           |  call decide() would ask about (GATED), after every floor
 *           |  and the scope have had their say. Idea from OpenGuardrails'
 *           |  read-only gate (Apache-2.0); written fresh, no code copied
 *           |  (NOTICE.md).
 * ------------------------------------------------------------------
 */

import { type Dirent, globSync, readdirSync, realpathSync, statSync } from 'node:fs';
import path from 'node:path';
import type { EffectiveScope, ScopeValues } from '@nvx/contracts';
import { checkToolCall } from '../../scopes/resolve';
import { gitLimitedOk } from '../reachShell';
import { PROTECTED } from './floors';
import { CMD_SWITCH, CMD_SWITCHED, cmdStrict, type ShellGrammar } from './grammar';
import { parseShell, type SimpleCommand } from './shell';

export interface ReadOnlyContext {
  /** The workspace root: the shell starts here, and every path must stay inside it. */
  root: string;
  /** The effective scope: every path must be one it lets the call read. */
  scope?: EffectiveScope | ScopeValues | null;
  /**
   * QF15e: a project folder that reaches only some of its parts: every path must also be inside one of these
   * real folders (the shell starts in `root`, the project folder, but may only read what the notebook may reach).
   */
  roots?: readonly string[];
  /** QF15g: the folder reaches only some of its parts, so a version-control command must not print the rest. */
  limited?: boolean;
  /** RP2b: folders linked to the notebook (real paths), reachable beside `root`. */
  linked?: readonly string[];
  /** GH1a: the grammar the runner will use. Absent: POSIX (the gate always says; tests may not). */
  shell?: ShellGrammar;
}

type Args = string[];

/** A short-option cluster that holds `letter` (-fn holds f). */
const cluster = (a: Args, letter: string) => a.some((x) => /^-[^-]/.test(x) && x.slice(1).includes(letter));
const has = (a: Args, re: RegExp) => a.some((x) => re.test(x));

interface Spec {
  /** Arguments that make it write, run something or never end. */
  unsafe?: (a: Args) => boolean;
  /** At most this many positionals (`uniq in out` writes out). */
  maxPositionals?: number;
  /** It reads the text of every file below the folders it is given (or the folder it is in). */
  tree?: (a: Args) => boolean;
}

const PLAIN: Spec = {};
const GET_CONTENT: Spec = { unsafe: (a) => has(a, /^-(wait|tail)$/i) };
const GREP: Spec = {
  tree: (a) => cluster(a, 'r') || cluster(a, 'R') || has(a, /^--(recursive|dereference-recursive)$/),
};

/** Commands that only read, and what turns each into something else. */
const LIST: Record<string, Spec> = {
  ls: PLAIN,
  dir: PLAIN,
  pwd: PLAIN,
  cat: PLAIN,
  tac: PLAIN,
  nl: PLAIN,
  head: PLAIN,
  wc: PLAIN,
  stat: PLAIN,
  file: { unsafe: (a) => has(a, /^(-C|--compile)$/) },
  basename: PLAIN,
  dirname: PLAIN,
  realpath: PLAIN,
  readlink: PLAIN,
  echo: PLAIN,
  true: PLAIN,
  which: PLAIN,
  type: PLAIN,
  cut: PLAIN,
  tr: PLAIN,
  md5sum: PLAIN,
  sha1sum: PLAIN,
  sha256sum: PLAIN,
  cmp: PLAIN,
  comm: PLAIN,
  diff: PLAIN,
  du: PLAIN,
  df: PLAIN,
  tree: { unsafe: (a) => cluster(a, 'o') },
  uname: PLAIN,
  whoami: PLAIN,
  id: PLAIN,
  nproc: PLAIN,
  grep: GREP,
  egrep: GREP,
  fgrep: GREP,
  findstr: { tree: (a) => has(a, /^\/s$/i) },
  tail: { unsafe: (a) => has(a, /^--(follow|retry)/) || cluster(a, 'f') || cluster(a, 'F') },
  sort: {
    unsafe: (a) =>
      has(a, /^--(output|compress-program|temporary-directory|random-source)/) ||
      cluster(a, 'o') ||
      cluster(a, 'T'),
  },
  uniq: { maxPositionals: 1 },
  date: { unsafe: (a) => has(a, /^(-s|--set)/) || a.some((x) => !x.startsWith('-') && !x.startsWith('+')) },
  printf: { unsafe: (a) => has(a, /^-v/) },
  rg: {
    unsafe: (a) => has(a, /^--(pre|pre-glob|hostname-bin|search-zip)\b/) || cluster(a, 'z'),
    tree: () => true,
  },
  ag: { tree: () => true },
  find: { unsafe: (a) => has(a, /^-(exec|execdir|ok|okdir|delete|fprint|fprint0|fprintf|fls)$/) },
  fd: { unsafe: (a) => has(a, /^--(exec|exec-batch)\b/) || cluster(a, 'x') || cluster(a, 'X') },
  // jq can print the environment, where keys live.
  jq: { unsafe: (a) => a.some((x) => /\benv\b|\$env\b|\$__prog|input_filename|\$__loc__/i.test(x)) },
  // PowerShell
  'get-childitem': PLAIN,
  gci: PLAIN,
  'get-content': GET_CONTENT,
  gc: GET_CONTENT,
  'get-location': PLAIN,
  'select-string': PLAIN,
  sls: PLAIN,
  'test-path': PLAIN,
  'get-item': PLAIN,
  'measure-object': PLAIN,
  measure: PLAIN,
  'resolve-path': PLAIN,
  'select-object': PLAIN,
  'sort-object': PLAIN,
  'format-table': PLAIN,
  'format-list': PLAIN,
};

/** git subcommands that only read. */
const GIT_READS = new Set([
  'status',
  'log',
  'diff',
  'show',
  'rev-parse',
  'blame',
  'ls-files',
  'ls-tree',
  'grep',
  'describe',
  'shortlog',
  'rev-list',
  'merge-base',
  'show-ref',
  'for-each-ref',
  'count-objects',
  'name-rev',
  'diff-tree',
  'diff-files',
  'diff-index',
  'cat-file',
  'branch',
  'tag',
  'remote',
  'stash',
  'reflog',
  'worktree',
]);
/** Anywhere in a git command: they write a file, run a program, open a pager on other files, or read outside the repository. */
const GIT_UNSAFE =
  /^(--output|--ext-diff|--textconv|--filters|--exec|--upload-pack|--receive-pack|--open-files-in-pager|--no-index|-O)/;
const BRANCH_FLAGS =
  /^(-a|--all|-r|--remotes|-v|-vv|--verbose|-l|--list|--show-current|--no-color|--color.*|--contains.*|--no-contains.*|--merged.*|--no-merged.*|--sort=.*|--format=.*|--points-at.*|--column.*|--no-column)$/;

/** A `rev:path` word: a file in the repository, not on disk. A drive path (C:\x) is a path. */
const isRevPath = (x: string) => /^[^:/\\]+:/.test(x) && !/^[a-zA-Z]:[\\/]/.test(x);

/** What a git call reads, or null when it is not read-only. `cwd` is set by -C. */
function gitReads(
  a: Args,
): { paths: string[]; revPaths: string[]; dir: string | null; tree: boolean } | null {
  let k = 0;
  let dir: string | null = null;
  while (k < a.length && (a[k] as string).startsWith('-')) {
    const v = a[k] as string;
    if (v === '-C') {
      dir = a[k + 1] ?? null;
      if (dir === null) return null;
      k += 2;
    } else if (/^(--no-pager|-P|--no-optional-locks|--literal-pathspecs)$/.test(v)) k++;
    else return null;
  }
  const sub = a[k];
  const rest = a.slice(k + 1);
  if (!sub || !GIT_READS.has(sub) || has(rest, GIT_UNSAFE)) return null;
  const pos = rest.filter((x) => !x.startsWith('-'));
  if (
    sub === 'branch' &&
    (!rest.every((x) => BRANCH_FLAGS.test(x) || !x.startsWith('-')) ||
      (pos.length && !has(rest, /^(-l|--list)$/)))
  )
    return null;
  if (
    sub === 'tag' &&
    (has(rest, /^(-d|-a|-s|-f|-m|-F|-u|--delete|--annotate|--sign|--force|--message|--file)/) ||
      (pos.length && !has(rest, /^(-l|--list)$/)))
  )
    return null;
  if (sub === 'remote' && !(rest.every((x) => /^(-v|--verbose)$/.test(x)) || rest[0] === 'get-url'))
    return null;
  if (sub === 'stash' && !/^(list|show)$/.test(rest[0] ?? '')) return null;
  if (sub === 'reflog' && rest.length && !(rest[0] === 'show' || (rest[0] as string).startsWith('-')))
    return null;
  if (sub === 'worktree' && rest[0] !== 'list') return null;
  return {
    paths: pos.filter((x) => !isRevPath(x)),
    revPaths: pos.filter(isRevPath).map((x) => x.slice(x.indexOf(':') + 1)),
    dir,
    tree: sub === 'grep',
  };
}

/** Commands that read no file when given no path, so a limited-reach folder need not mind them. */
const NO_PATH_NEEDED = new Set([
  'pwd',
  'echo',
  'true',
  'date',
  'whoami',
  'uname',
  'id',
  'nproc',
  'printf',
  'basename',
  'dirname',
  'which',
  'type',
  'get-location',
]);

/** Writes that are not writes: duplicating a stream, or throwing it away. */
const HARMLESS_OUT = /^(\/dev\/null|nul|\$null)$/i;
const GLOB = /[*?[]/;
/** A glob that matches more than this is not checked: the path that asks takes it. */
const MAX_GLOB = 5_000;
/** A recursive reader's folder with more entries than this is not checked either. */
const MAX_WALK = 50_000;
/** Folders a walk does not enter (a package tree is far too large to read for every call). TODO(phase-5): walk it in the background. */
const UNWALKED = new Set(['node_modules']);
/** Flags after which the first positional is not the pattern (the pattern was given here). */
const PATTERN_FLAG = /^(-e|-f|--regexp|--file|--regexp=.*|--file=.*)$|^-[a-zA-Z]*[ef][a-zA-Z]*$/;

const tryReal = (p: string): string | null => {
  try {
    return realpathSync.native(p);
  } catch {
    return null;
  }
};

/** It only reads: the rule that says so (`readonly.git`), or null to fall through to the path that asks. */
export function readOnlyShell(command: string, ctx: ReadOnlyContext): { rule: string } | null {
  // GH1a: a reader must exist for the grammar the runner will use, or the normal decision applies.
  if (ctx.shell === 'pwsh') return null;
  if (ctx.shell === 'cmd' && !cmdStrict(command)) return null;
  // Printable ASCII only: no look-alikes, no invisible or direction characters to hide behind.
  if (/[^\x20-\x7e\t\n\r]/.test(command)) return null;
  const p = parseShell(command);
  if (p.broken || p.grouped || p.subs.length || !p.commands.length) return null;
  // No expansion, substitution or history trick anywhere outside quotes.
  if (/[$`!]|%[A-Za-z_]\w*%/.test(p.skeleton)) return null;

  // The gate passes its root as a resource path (/C:/Users/me/proj, claudecode/permission-map.ts gateRoot).
  // Read that as the Windows path it is: as a posix root, C:/anywhere would resolve under it as a name.
  const slashDrive = /^\/[a-zA-Z]:[\\/]/.test(ctx.root);
  const rootIn = slashDrive ? ctx.root.slice(1) : ctx.root;
  const win = /^[a-zA-Z]:[\\/]/.test(rootIn) || rootIn.includes('\\');
  const P = win ? path.win32 : path.posix;
  const root = P.resolve(rootIn);
  // The workspace may itself sit behind a link: a real path is inside it when it is inside its real folder.
  const realRoot = tryReal(root) ?? root;
  const under = (abs: string, top: string) => {
    const rel = P.relative(top, abs);
    return rel === '' || (rel !== '..' && !rel.startsWith(`..${P.sep}`) && !P.isAbsolute(rel));
  };
  // RP2b: folders linked to the notebook are reachable beside the project folder (their paths come from the gate).
  const linkedAt = (ctx.linked ?? []).map((r) => P.resolve(/^\/[a-zA-Z]:[\\/]/.test(r) ? r.slice(1) : r));
  const inside = (abs: string) =>
    under(abs, root) ||
    under(abs, realRoot) ||
    linkedAt.some((l) => under(abs, l) || under(abs, tryReal(l) ?? l));
  const allowed = (ctx.roots ?? []).map((r) => P.resolve(/^\/[a-zA-Z]:[\\/]/.test(r) ? r.slice(1) : r));
  const allowedReal = allowed.map((a) => tryReal(a) ?? a);
  const inAllowed = (abs: string) =>
    allowed.length === 0 || allowed.some((a) => under(abs, a)) || allowedReal.some((a) => under(abs, a));
  // The folder the shell starts in is not itself an allowed part: a command with no path reads all of it.
  const restricted = allowed.length > 0 && !inAllowed(root);
  const fwdOf = (abs: string) => (slashDrive ? '/' : '') + abs.replace(/\\/g, '/');
  /** Inside the workspace and the allowed parts, not protected, and allowed by the scope. */
  const ok = (abs: string, word?: string): boolean => {
    if (!inside(abs) || !inAllowed(abs)) return false;
    const fwd = fwdOf(abs);
    if (PROTECTED.test(` ${fwd}`) || (word !== undefined && PROTECTED.test(` ${word}`))) return false;
    return !ctx.scope || checkToolCall(ctx.scope, { action: 'fs.read', resource: `fs:${fwd}` }).ok;
  };
  /** The real paths `abs` opens: every file a glob matches, else the file behind a link or short name. Null: cannot tell. */
  const opens = (abs: string): string[] | null => {
    if (!GLOB.test(abs)) {
      const r = tryReal(abs);
      return r === null ? [] : [r];
    }
    const segs = abs.split(/[\\/]/);
    const at = segs.findIndex((s) => GLOB.test(s));
    let base = segs.slice(0, at).join('/');
    if (base === '' || base.endsWith(':')) base += '/';
    let hits: string[];
    try {
      hits = globSync(segs.slice(at).join('/'), { cwd: base });
    } catch {
      return null;
    }
    if (hits.length > MAX_GLOB) return null;
    return hits.map((h) => {
      const full = P.resolve(base, h);
      return tryReal(full) ?? full;
    });
  };
  /** A protected file somewhere under `dir` (or too many entries to tell): a recursive reader may not read it. */
  const holdsProtected = (dir: string): boolean => {
    let st: ReturnType<typeof statSync> | null = null;
    try {
      st = statSync(dir);
    } catch {
      return false;
    }
    if (!st.isDirectory()) return PROTECTED.test(` ${fwdOf(dir)}`);
    const seen = new Set<string>();
    const stack = [dir];
    let n = 0;
    while (stack.length) {
      const d = stack.pop() as string;
      if (seen.has(d.toLowerCase())) continue;
      seen.add(d.toLowerCase());
      let entries: Dirent[];
      try {
        entries = readdirSync(d, { withFileTypes: true });
      } catch {
        return true;
      }
      for (const e of entries) {
        if (++n > MAX_WALK) return true;
        const full = P.join(d, e.name);
        if (PROTECTED.test(` ${fwdOf(full)}`) || (e.isDirectory() && e.name === '.git')) return true;
        if (UNWALKED.has(e.name)) continue;
        if (e.isDirectory()) stack.push(full);
        else if (e.isSymbolicLink()) {
          const r = tryReal(full);
          if (r === null) continue;
          if (!inside(r)) return true;
          try {
            if (statSync(r).isDirectory()) stack.push(r);
          } catch {
            return true;
          }
        }
      }
    }
    return false;
  };
  let cwds = [root];
  const readable = (word: string, from: string[] = cwds): boolean => {
    if (!word || word.startsWith('~') || /^[a-z][a-z0-9+.-]+:/i.test(word)) return false;
    // A drive or UNC path under a posix root is never a name inside it.
    if (!win && (/^[a-zA-Z]:/.test(word) || word.startsWith('\\\\'))) return false;
    // A comma list (PowerShell, and cmd's own commands) names every part.
    if (
      word.includes(',') &&
      !word
        .split(',')
        .filter(Boolean)
        .every((x) => readable(x, from))
    )
      return false;
    return from.every((cwd) => {
      const abs = P.resolve(cwd, word);
      if (!ok(abs, word)) return false;
      return opens(abs)?.every((r) => ok(r)) ?? false;
    });
  };
  /** A flag's value that looks like a path (--file=../x, -path:C:\x, -fC:\x) is checked like one. */
  const flagPath = (x: string) => {
    if (!x.startsWith('-')) return true;
    let v: string;
    const named = /^--?[a-zA-Z][\w-]*[=:](.*)$/.exec(x);
    if (/^-[a-zA-Z][a-zA-Z]:[\\/]/.test(x)) v = x.slice(2);
    else if (named) v = named[1] as string;
    else if (!x.startsWith('--') && /^-[a-zA-Z]\S/.test(x)) v = x.slice(2);
    else return true;
    if (!v) return true;
    return (
      !(/[/\\]/.test(v) || v.startsWith('.') || v.startsWith('~') || /^[a-zA-Z]:/.test(v)) || readable(v)
    );
  };
  /** A recursive reader's targets (folders, or what a glob matches) hold no protected file. */
  const treeOk = (targets: string[], from: string[]): boolean => {
    for (const t of targets.length ? targets : ['.'])
      for (const cwd of from) {
        const abs = P.resolve(cwd, t);
        const places = opens(abs);
        if (places === null) return false;
        for (const place of places.length ? places : [abs]) if (holdsProtected(place)) return false;
      }
    return true;
  };

  const names: string[] = [];
  for (const sc of p.commands as SimpleCommand[]) {
    if (sc.assigns.length || sc.heredocs.length || sc.herestrings.length) return null;
    // "$HOME/x" is a path nobody can check before it runs.
    if (sc.words.some((w) => w.dynamic) || sc.redirects.some((r) => r.target?.dynamic)) return null;
    const words = sc.words.map((w) => w.value);
    const first = sc.words[0];
    // A bare name, as typed: not a path to some other program, not quoted, not a variable.
    if (!first || first.quoted || first.dynamic || !/^[a-z][a-z0-9_-]*$/i.test(first.value)) return null;
    const name = first.value.toLowerCase();
    let args = words.slice(1);
    for (const r of sc.redirects) {
      const t = r.target?.value ?? '';
      if (r.op === '<' && readable(t)) continue;
      if ((r.op === '>&' || r.op === '<&') && /^(\d+|-)$/.test(t)) continue;
      if (/^(>|>>|&>|&>>)$/.test(r.op) && HARMLESS_OUT.test(t)) continue;
      return null;
    }
    if (name === 'cd') {
      if (args.length !== 1 || !readable(args[0] as string)) return null;
      cwds = [...new Set([...cwds, ...cwds.map((c) => P.resolve(c, args[0] as string))])];
      names.push('cd');
      continue;
    }
    if (name === 'git') {
      const g = gitReads(args);
      if (!g) return null;
      let from = cwds;
      if (g.dir !== null) {
        if (!readable(g.dir)) return null;
        from = cwds.map((c) => P.resolve(c, g.dir as string));
      }
      if (!g.paths.every((x) => readable(x, from)) || !args.every(flagPath)) return null;
      // A rev:path word names a file in the repository: not a protected one, not outside it.
      for (const rp of g.revPaths) {
        if (rp === '') continue;
        if (/^([a-zA-Z]:)?[\\/]/.test(rp) || rp.split(/[\\/]/).includes('..')) return null;
        if (PROTECTED.test(` ${rp}`) || PROTECTED.test(` /${rp}`) || !readable(rp, from)) return null;
      }
      // QF15g: in a limited folder a version-control command passes only when its output cannot hold an excluded file.
      if (
        (ctx.limited ?? restricted) &&
        !gitLimitedOk(args, g.paths.filter((x) => /[/]|^\./.test(x) || args.includes('--')).length)
      )
        return null;
      // A limited-reach folder: a command that names no path reads the whole folder, which is not all allowed.
      if (restricted && g.paths.length === 0 && g.dir === null) return null;
      // git grep reads every tracked file under its pathspecs (or the whole repository): its first word is the pattern.
      if (g.tree && !treeOk(has(args, PATTERN_FLAG) ? g.paths : g.paths.slice(1), from)) return null;
      names.push('git');
      continue;
    }
    const spec = LIST[name];
    if (!spec) return null;
    // Under the cmd grammar, cmd's own commands take /x switches: `dir /s /b src`, `findstr /n TODO x`.
    const switches =
      ctx.shell === 'cmd' && CMD_SWITCHED.has(name) ? args.filter((x) => CMD_SWITCH.test(x)) : [];
    if (switches.length) args = args.filter((x) => !CMD_SWITCH.test(x));
    if (spec.unsafe?.(args)) return null;
    const pos = args.filter((x) => !x.startsWith('-') || x === '-');
    if (spec.maxPositionals !== undefined && pos.length > spec.maxPositionals) return null;
    if (!pos.filter((x) => x !== '-').every((x) => readable(x)) || !args.every(flagPath)) return null;
    if (restricted && pos.length === 0 && !NO_PATH_NEEDED.has(name)) return null;
    if (spec.tree?.([...args, ...switches])) {
      const files = pos.filter((x) => x !== '-');
      const targets = has(args, PATTERN_FLAG) ? files : files.slice(1);
      if (!treeOk(targets, cwds)) return null;
    }
    names.push(name);
  }
  return { rule: `readonly.${[...new Set(names)].slice(0, 3).join('+')}` };
}
