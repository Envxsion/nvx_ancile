/**
 * ------------------------------------------------------------------
 *  Title    |  Running ast-grep, and reading what it prints
 *  Ref      |  CD1b · items 2, 3
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Ask the ast-grep command line one question (find this
 *           |  pattern, or find it and say what it would become) and
 *           |  turn its JSON into plain matches: the file, the matched
 *           |  code and where it is (bytes and lines), what each
 *           |  `$NAME` stood for, and the replacement when asked.
 *  How      |  `run --pattern=... [--rewrite=...] --lang=... --json=
 *           |  stream <paths>`. The pattern, the replacement and the
 *           |  language are each ONE argument glued to its option with
 *           |  `=`, so none of them can be read as an option of its
 *           |  own; the language is one of a closed list; a rewrite is
 *           |  never run with --update-all or interactively (we write
 *           |  the files ourselves, through the gate). It is run from
 *           |  a folder of ours with nothing in it, never from the
 *           |  project: ast-grep reads an `sgconfig.yml` it finds
 *           |  there, and that file can name a library to load. The
 *           |  child gets the cleaned environment, is tracked for the
 *           |  length of the call, is stopped at the time limit or
 *           |  once enough matches have come, and its output is read
 *           |  as it arrives (one JSON object a line; a single array
 *           |  is accepted too), so a pattern that matches everything
 *           |  does not fill memory.
 *  Note     |  A `.cmd` or `.bat` launcher (an npm install of ast-grep
 *           |  on Windows) goes through the command shell, which
 *           |  reads characters in a pattern that we cannot quote
 *           |  safely. The catalogue does not offer such a launcher
 *           |  as "Found on this computer" (`exeOnly`), so this is a
 *           |  second guard: a call with those characters is refused
 *           |  with a typed error. Nothing here reads or writes a
 *           |  project file.
 * ------------------------------------------------------------------
 */

import { spawn } from 'node:child_process';
import { mkdir, realpath } from 'node:fs/promises';
import { CODE_STRUCTURE_LANGUAGES } from '@nvx/contracts';
import { DeadlineExceededError, guarded } from '@nvx/resilience';
import type { OwnedProcesses } from '../guard/strays';
import { childEnv } from '../permissions/childEnv';
import type { Launch } from './client';
import { codeErrors } from './errors';

export const MAX_PATTERN_CHARS = 2000;
export const MAX_REPLACEMENT_CHARS = 4000;
/** Most bytes of output read as one array (a style that is not a line a match). Past it the answer is too big. */
const MAX_ARRAY_BYTES = 16 * 1024 * 1024;

/** Names an agent may use, to the name ast-grep knows. */
const ALIASES: Record<string, (typeof CODE_STRUCTURE_LANGUAGES)[number]> = {
  typescript: 'ts',
  javascript: 'js',
  python: 'py',
  rust: 'rs',
  golang: 'go',
  'c++': 'cpp',
  cs: 'csharp',
  'c#': 'csharp',
  rb: 'ruby',
  sh: 'bash',
  shell: 'bash',
  kt: 'kotlin',
};

/** ast-grep's name for a language an agent named, or null when it is not one we ask for. */
export function languageOf(raw: unknown): (typeof CODE_STRUCTURE_LANGUAGES)[number] | null {
  const k = String(raw ?? '')
    .trim()
    .toLowerCase();
  if ((CODE_STRUCTURE_LANGUAGES as readonly string[]).includes(k))
    return k as (typeof CODE_STRUCTURE_LANGUAGES)[number];
  return ALIASES[k] ?? null;
}

/** What one match is, as ast-grep reports it. Offsets are bytes of the file; lines are 0-based. */
export interface RawMatch {
  file: string;
  text: string;
  byteStart: number;
  byteEnd: number;
  line0: number;
  endLine0: number;
  /** The code the match would become (only when a rewrite was asked for). */
  replacement?: string;
  captures: { name: string; text: string; multi: boolean }[];
}

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : null);

/** One JSON object from ast-grep to a match, or null when it is not shaped like one. */
export function toMatch(o: unknown): RawMatch | null {
  const m = o as Record<string, unknown> | null;
  if (!m || typeof m !== 'object' || typeof m.file !== 'string' || typeof m.text !== 'string') return null;
  const range = m.range as Record<string, unknown> | undefined;
  const bytes = range?.byteOffset as Record<string, unknown> | undefined;
  const start = range?.start as Record<string, unknown> | undefined;
  const end = range?.end as Record<string, unknown> | undefined;
  const byteStart = num(bytes?.start);
  const byteEnd = num(bytes?.end);
  const line0 = num(start?.line);
  const endLine0 = num(end?.line);
  if (byteStart === null || byteEnd === null || line0 === null || endLine0 === null || byteEnd < byteStart)
    return null;
  const captures: RawMatch['captures'] = [];
  const meta = m.metaVariables as Record<string, unknown> | undefined;
  const single = (meta?.single ?? {}) as Record<string, { text?: unknown }>;
  for (const [name, v] of Object.entries(single))
    if (typeof v?.text === 'string') captures.push({ name, text: v.text, multi: false });
  const multi = (meta?.multi ?? {}) as Record<string, { text?: unknown }[]>;
  for (const [name, list] of Object.entries(multi)) {
    if (!Array.isArray(list)) continue;
    const texts = list.map((n) => (typeof n?.text === 'string' ? n.text : '')).filter(Boolean);
    // The separators come as nodes of their own (",") : join the pieces the way they were written.
    captures.push({ name, text: texts.join(' ').replace(/\s+,/g, ',').replace(/\s+/g, ' '), multi: true });
  }
  return {
    file: m.file,
    text: m.text,
    byteStart,
    byteEnd,
    line0,
    endLine0,
    ...(typeof m.replacement === 'string' && { replacement: m.replacement }),
    captures,
  };
}

export interface RunOptions {
  pattern: string;
  rewrite?: string | undefined;
  language: string;
  /** Absolute paths: files or folders. */
  paths: string[];
  /** A folder of ours with nothing in it. */
  workDir: string;
  /** Most matches read; the rest are not, and `cut` says so. */
  maxMatches: number;
  timeoutMs: number;
  signal?: AbortSignal;
  owned: Pick<OwnedProcesses, 'track' | 'endOwner'>;
  ownerKey: string;
}

/** Arguments for a launcher that needs the command shell: quoted, or null when one cannot be quoted safely. */
export function shellArgs(args: string[]): string[] | null {
  const out: string[] = [];
  for (const a of args) {
    if (/["&|<>^%!\r\n\0]/.test(a)) return null;
    out.push(/[\s()]/.test(a) ? `"${a}"` : a);
  }
  return out;
}

const isShim = (command: string): boolean => process.platform === 'win32' && /\.(cmd|bat)$/i.test(command);

function killTree(child: ReturnType<typeof spawn>): void {
  const pid = child.pid;
  try {
    if (process.platform === 'win32' && pid)
      spawn('taskkill', ['/pid', String(pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true }).on(
        'error',
        () => undefined,
      );
    else child.kill('SIGKILL');
  } catch {
    // Already gone.
  }
  try {
    child.kill();
  } catch {
    // Already gone.
  }
}

/** Run ast-grep once and read its matches. */
export async function runAstGrep(
  launch: Launch,
  o: RunOptions,
): Promise<{ matches: RawMatch[]; cut: boolean }> {
  const args = [
    ...launch.args,
    'run',
    `--pattern=${o.pattern}`,
    ...(o.rewrite === undefined ? [] : [`--rewrite=${o.rewrite}`]),
    `--lang=${o.language}`,
    '--json=stream',
    ...o.paths,
  ];
  const shim = isShim(launch.command);
  const finalArgs = shim ? shellArgs(args) : args;
  if (!finalArgs)
    throw codeErrors.structureFailed(
      'The ast-grep on this computer is a command script, and this call has characters (in the pattern, the replacement or a folder name) that a command script cannot take safely.',
      'Write the pattern without quotes, ampersands, percent signs or carets, or use the ast-grep that NVX Ancile fetches, which is a program and not a script.',
    );
  await mkdir(o.workDir, { recursive: true });
  const cwd = await realpath(o.workDir);
  const command = shim && /\s/.test(launch.command) ? `"${launch.command}"` : launch.command;

  try {
    return await guarded(
      {
        key: 'code-intel-astgrep',
        timeoutMs: o.timeoutMs,
        retry: { maxAttempts: 1 },
        ...(o.signal && { signal: o.signal }),
      },
      (signal) =>
        new Promise<{ matches: RawMatch[]; cut: boolean }>((resolve, reject) => {
          const child = spawn(command, finalArgs, {
            cwd,
            env: childEnv(process.env, { extra: launch.env ?? {} }),
            stdio: ['ignore', 'pipe', 'pipe'],
            windowsHide: true,
            shell: shim,
          });
          o.owned.track(child, { name: 'ast-grep', owner: o.ownerKey, ownerLabel: 'Code structure search' });
          const matches: RawMatch[] = [];
          let cut = false;
          let settled = false;
          let buf = '';
          let array = false;
          let arrayBytes = 0;
          let stderr = '';
          const done = (fn: () => void) => {
            if (settled) return;
            settled = true;
            signal.removeEventListener('abort', onAbort);
            fn();
          };
          const onAbort = () => {
            killTree(child);
            done(() => reject(signal.reason ?? new Error('aborted')));
          };
          signal.addEventListener('abort', onAbort, { once: true });

          const take = (obj: unknown): boolean => {
            const m = toMatch(obj);
            if (!m) return false;
            if (matches.length >= o.maxMatches) {
              cut = true;
              killTree(child);
              return true;
            }
            matches.push(m);
            return true;
          };
          const bad = () =>
            done(() => {
              killTree(child);
              reject(codeErrors.structureFailed("What it printed was not ast-grep's JSON output."));
            });
          const lines = (final: boolean) => {
            let nl = buf.indexOf('\n');
            while (nl >= 0 && !cut) {
              const line = buf.slice(0, nl).trim();
              buf = buf.slice(nl + 1);
              if (line) {
                let obj: unknown;
                try {
                  obj = JSON.parse(line);
                } catch {
                  return bad();
                }
                if (!take(obj)) return bad();
              }
              nl = buf.indexOf('\n');
            }
            if (final && !cut && buf.trim()) {
              let obj: unknown;
              try {
                obj = JSON.parse(buf.trim());
              } catch {
                return bad();
              }
              buf = '';
              if (!take(obj)) bad();
            }
          };

          child.stdout?.setEncoding('utf8');
          child.stdout?.on('data', (chunk: string) => {
            if (settled) return;
            if (!array && matches.length === 0 && buf === '' && chunk.trimStart().startsWith('['))
              array = true;
            buf += chunk;
            if (array) {
              arrayBytes += chunk.length;
              if (arrayBytes > MAX_ARRAY_BYTES) {
                killTree(child);
                done(() =>
                  reject(
                    codeErrors.structureFailed('ast-grep printed more than NVX Ancile will read at once.'),
                  ),
                );
              }
              return;
            }
            lines(false);
          });
          child.stderr?.setEncoding('utf8');
          child.stderr?.on('data', (c: string) => {
            if (stderr.length < 2000) stderr += c;
          });
          child.on('error', (e) =>
            done(() => reject(codeErrors.structureFailed(`ast-grep could not be started: ${e.message}`))),
          );
          child.on('close', (code) => {
            if (settled) return;
            if (array) {
              try {
                const all = JSON.parse(buf) as unknown;
                if (!Array.isArray(all)) return bad();
                for (const x of all) if (!take(x)) return bad();
              } catch {
                return bad();
              }
              return done(() => resolve({ matches, cut }));
            }
            lines(true);
            if (settled) return;
            if (!cut && code !== 0 && code !== null)
              return done(() =>
                reject(
                  codeErrors.structureFailed(stderr.trim().split('\n').slice(-3).join(' ') || `exit ${code}`),
                ),
              );
            done(() => resolve({ matches, cut }));
          });
        }),
    );
  } catch (e) {
    if (e instanceof DeadlineExceededError) throw codeErrors.structureTimedOut(o.timeoutMs);
    throw e;
  } finally {
    o.owned.endOwner(o.ownerKey);
  }
}
