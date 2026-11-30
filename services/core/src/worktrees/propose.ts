/**
 * ------------------------------------------------------------------
 *  Title    |  Run worktrees: a list proposed for the project
 *  Ref      |  RP2c item 6 · packages/contracts/src/worktrees.ts
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  A project with no `.ancile/worktree.json` still shows
 *           |  what two runs at once would collide on: the port in
 *           |  `.env.example`, a database name, a compose file's
 *           |  ports, a dev script that names a port. Read it, and
 *           |  propose the part of the list that gives each run its
 *           |  own: Use it, Edit, Not now.
 *  How      |  `proposeList` reads a few files as the project had
 *           |  them when the run started (from git, at the run's
 *           |  base commit, so nothing the run itself changed counts;
 *           |  the folder itself for a project without git) and
 *           |  takes from them only a port number or a short name,
 *           |  by strict patterns, for variable names a project may
 *           |  set (place.ts NOT_SETTABLE). Nothing else in a file
 *           |  can reach the proposal: no command, no path, no URL.
 *           |  A tainted run is never proposed anything. The file is
 *           |  written only by the person's own yes, and never over
 *           |  one that exists; "Not now" is remembered per project.
 *  Note     |  What a fixed host port in a compose file or a script
 *           |  means is said as a reason on the card, not turned into
 *           |  a rule: a lock every run held would make every run wait.
 * ------------------------------------------------------------------
 */

import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { WorktreeConfig } from '@nvx/contracts';
import * as gw from './gitwork';
import { fold } from './names';
import { NOT_SETTABLE } from './place';
import { worktreeErrors as E, type WorktreeRecord } from './types';

export interface Proposal {
  config: WorktreeConfig;
  /** The list as it would be written (only what it says). */
  text: string;
  /** What each part comes from, in words. */
  reasons: string[];
}

const FILES = [
  '.env.example',
  '.env.sample',
  'docker-compose.yml',
  'docker-compose.yaml',
  'compose.yml',
  'compose.yaml',
  'package.json',
];
const MAX_FILE = 64 * 1024;
const NAME = /^[A-Z][A-Z0-9_]{1,40}$/;
const PORT_VAR = /(^|_)PORT$/;
const DB_NAME_VAR = /^(DB_NAME|DATABASE_NAME|POSTGRES_DB|MYSQL_DATABASE|MONGO_DB|[A-Z0-9_]+_DB_NAME)$/;
const SAFE_WORD = /^[a-z][a-z0-9_]{0,24}$/;

/** A port a project may hand out from a range: 1024 and over, with room above it. */
const portOk = (n: number) => Number.isInteger(n) && n >= 1024 && n <= 65_000;

const settable = (name: string) => NAME.test(name) && !NOT_SETTABLE.test(name);

/**
 * Read the candidate files as the project had them: from the run's base commit, else from the folder. One `ls-tree`
 * says which of them the commit has, and only those are read, together: each git call costs a process start
 * (about 120 ms on Windows), and most projects have one or two of the seven.
 */
async function readProject(rec: WorktreeRecord): Promise<Map<string, string>> {
  const rels = [...new Set([rec.rel, ''])].flatMap((b) => FILES.map((f) => (b ? `${b}/${f}` : f)));
  const fromGit = rec.mode === 'worktree' && rec.repo_root && rec.base_sha;
  let present = rels;
  if (fromGit) {
    const listed = await gw.g(
      rec.repo_root as string,
      ['--literal-pathspecs', 'ls-tree', '-z', '--name-only', rec.base_sha as string, '--', ...rels],
      { timeoutMs: 10_000 },
    );
    if (listed.code !== 0) return new Map();
    const there = new Set(listed.stdout.split('\0').filter(Boolean));
    present = rels.filter((r) => there.has(r));
  }
  const texts = await Promise.all(
    present.map(async (rel) => {
      if (!fromGit) return readFile(join(rec.project_dir, ...rel.split('/')), 'utf8').catch(() => null);
      const r = await gw.g(rec.repo_root as string, ['show', `${rec.base_sha}:${rel}`], {
        timeoutMs: 10_000,
        maxBytes: MAX_FILE,
      });
      return r.code === 0 ? r.stdout : null;
    }),
  );
  // Kept in the order of FILES, so the reasons on the card read the same way every time.
  const out = new Map<string, string>();
  present.forEach((rel, i) => {
    const text = texts[i];
    if (text !== null && text !== undefined && text.length <= MAX_FILE) out.set(rel, text);
  });
  return out;
}

/** KEY=value lines of an env example, comments and blanks out. */
function envLines(text: string): [string, string][] {
  const out: [string, string][] = [];
  for (const line of text.split(/\r?\n/)) {
    const m = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/.exec(line);
    if (m && !line.trim().startsWith('#'))
      out.push([m[1] as string, (m[2] as string).replace(/^["']|["']$/g, '')]);
  }
  return out;
}

export async function proposeList(rec: WorktreeRecord): Promise<Proposal | null> {
  const files = await readProject(rec);
  if (!files.size) return null;
  const ports = new Map<string, { from: number; to: number }>();
  const names = new Map<string, string>();
  const reasons: string[] = [];
  /** A database named inside a connection string: used only when no variable of its own names one. */
  let urlDb: { db: string; key: string; file: string } | null = null;
  const addPort = (env: string, base: number, why: string) => {
    if (!settable(env) || ports.has(env) || !portOk(base)) return;
    ports.set(env, { from: base + 1, to: Math.min(base + 99, 65_535) });
    reasons.push(why);
  };

  for (const [file, text] of files) {
    const name = file.split('/').pop() as string;
    if (name === '.env.example' || name === '.env.sample') {
      for (const [k, v] of envLines(text)) {
        if (PORT_VAR.test(k) && /^\d{4,5}$/.test(v))
          addPort(k, Number(v), `${file} sets ${k} to ${v}, so each run gets its own port after it.`);
        else if (DB_NAME_VAR.test(k) && SAFE_WORD.test(v.toLowerCase()) && settable(k) && !names.has(k)) {
          names.set(k, `${v.toLowerCase()}_`);
          reasons.push(
            `${file} names a database ${v} in ${k}, so each run gets its own name that starts with ${v.toLowerCase()}_.`,
          );
        } else if (/^[A-Z0-9_]*DATABASE_URL$/.test(k)) {
          const db = /^[a-z][a-z0-9+.-]*:\/\/[^/]*\/([A-Za-z][A-Za-z0-9_]{0,24})(?:[?#].*)?$/.exec(v)?.[1];
          if (db) urlDb = { db: db.toLowerCase(), key: k, file };
        }
      }
    } else if (/^(docker-)?compose\.ya?ml$/.test(name)) {
      for (const m of text.matchAll(
        /^\s*-\s*["']?(\$\{([A-Z][A-Z0-9_]*)(?::?-(\d{4,5}))?\}|(\d{4,5})):(\d{1,5})["']?\s*$/gm,
      )) {
        if (m[2] && m[3])
          addPort(
            m[2],
            Number(m[3]),
            `${file} starts a service on \${${m[2]}:-${m[3]}}, so each run gets its own port after ${m[3]}.`,
          );
        else if (m[4])
          reasons.push(
            `${file} starts a service on port ${m[4]}, which only one run can have. Run the stack from one run, or write \${SERVICE_PORT:-${m[4]}} in the file to give each run its own.`,
          );
      }
    } else if (name === 'package.json') {
      let scripts: Record<string, unknown> = {};
      try {
        scripts = (JSON.parse(text) as { scripts?: Record<string, unknown> }).scripts ?? {};
      } catch {
        /* not valid JSON: nothing to read */
      }
      for (const key of ['dev', 'start', 'serve', 'preview']) {
        const s = typeof scripts[key] === 'string' ? (scripts[key] as string) : '';
        const m = /(?:--port[ =]|(?:^|\s)-p[ =]?)(\d{4,5})\b/.exec(s) ?? /\bPORT=(\d{4,5})\b/.exec(s);
        if (m) {
          if (/\bPORT=/.test(s))
            addPort(
              'PORT',
              Number(m[1]),
              `The ${key} script in ${file} uses port ${m[1]}, so each run gets its own port after it.`,
            );
          else if (!ports.has('PORT') && portOk(Number(m[1]))) {
            addPort(
              'PORT',
              Number(m[1]),
              `The ${key} script in ${file} names port ${m[1]} on its command line. Each run gets its own in PORT: change the script to use $PORT.`,
            );
          }
        }
      }
    }
  }
  if (urlDb && !names.size) {
    names.set('DATABASE_NAME', `${urlDb.db}_`);
    reasons.push(
      `${urlDb.file} has a ${urlDb.key} that names the database ${urlDb.db}. Each run gets its own name in DATABASE_NAME: use it in the address.`,
    );
  }
  if (!ports.size && !names.size) return null;
  const config = WorktreeConfig.parse({
    resources: {
      ports: [...ports].map(([env, r]) => ({ env, ...r })),
      names: [...names].map(([env, prefix]) => ({ env, prefix })),
    },
  });
  return { config, text: listText(config), reasons: [...new Set(reasons)].slice(0, 12) };
}

/** A list as the file would hold it: only what it says, two spaces in. */
export function listText(config: WorktreeConfig): string {
  const r = config.resources;
  const out: Record<string, unknown> = {};
  if (config.copy.length) out.copy = config.copy;
  if (config.link.length) out.link = config.link;
  if (config.setup) out.setup = config.setup;
  if (config.checks.length) out.checks = config.checks;
  const res: Record<string, unknown> = {};
  if (r.ports.length) res.ports = r.ports;
  if (r.names.length) res.names = r.names;
  if (r.folders.length) res.folders = r.folders;
  if (r.exclusive.length) res.exclusive = r.exclusive;
  if (Object.keys(res).length) out.resources = res;
  return `${JSON.stringify(out, null, 2)}\n`;
}

/* ---- "Not now", remembered per project ------------------------------------------------------------- */

const dismissedFile = (storeRoot: string) => join(storeRoot, 'proposals.json');

async function dismissed(storeRoot: string): Promise<string[]> {
  try {
    const j = JSON.parse(await readFile(dismissedFile(storeRoot), 'utf8')) as { dismissed?: unknown };
    return Array.isArray(j.dismissed) ? j.dismissed.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

export async function isDismissed(storeRoot: string, project: string): Promise<boolean> {
  return (await dismissed(storeRoot)).includes(fold(project));
}

export async function dismiss(storeRoot: string, project: string): Promise<void> {
  const list = await dismissed(storeRoot);
  if (!list.includes(fold(project))) list.push(fold(project));
  await mkdir(storeRoot, { recursive: true });
  await writeFile(dismissedFile(storeRoot), JSON.stringify({ dismissed: list.slice(-200) }));
}

/** Where the list lives: the repository's root (or the folder, without git). */
export const listFile = (rec: WorktreeRecord): string =>
  join(rec.repo_root ?? rec.project_dir, '.ancile', 'worktree.json');

/** Does the project already have a list? */
export async function hasList(rec: WorktreeRecord): Promise<boolean> {
  try {
    await readFile(listFile(rec));
    return true;
  } catch {
    return false;
  }
}

/** Write the list the person said yes to, never over one that is there. */
export async function writeList(rec: WorktreeRecord, config: unknown): Promise<string> {
  const parsed = WorktreeConfig.safeParse(config);
  if (!parsed.success)
    throw E.badList(parsed.error.issues[0]?.message ?? 'it does not match the list format');
  const file = listFile(rec);
  await mkdir(dirname(file), { recursive: true });
  try {
    await writeFile(file, listText(parsed.data), { flag: 'wx' });
  } catch {
    throw E.listExists();
  }
  return file;
}
