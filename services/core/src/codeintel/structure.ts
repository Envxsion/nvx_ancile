/**
 * ------------------------------------------------------------------
 *  Title    |  Search and rewrite by code structure
 *  Ref      |  CD1b · items 2, 3 ·
 *           |  codeintel/astgrep.ts (the program) · rename.ts (the patch)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Find every place a piece of code looks like a pattern
 *           |  (`console.log($A)`), as a briefing an agent reads
 *           |  instead of whole files; and, as a patch the person
 *           |  approves, change every such place into something else.
 *  How      |  search: confine the path (or the project's allowed
 *           |  roots), ask ast-grep, drop anything it reports outside
 *           |  the project folder, read the few lines around each
 *           |  match from the real file, sort by file and line, and
 *           |  cap the answer (briefing.ts `finish`). rewrite: see the
 *           |  rewrite part below.
 *  Note     |  Read only. Without ast-grep turned on the call is a
 *           |  typed error, never a guess from a text search: a
 *           |  pattern is not a word.
 * ------------------------------------------------------------------
 */

import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import {
  CODE_CONTEXT_LINES,
  CODE_REWRITE_MAX_EDITS,
  CODE_REWRITE_MAX_FILES,
  CODE_REWRITE_SHOWN_PER_FILE,
  CODE_STRUCTURE_MAX_MATCHES,
  type CodeBriefing,
  type CodeBriefingItem,
  type CodeRewriteChange,
  type CodeRewritePlan,
} from '@nvx/contracts';
import { canonicalProject } from '../files/canonical';
import { type OwnedProcesses, ownedProcesses } from '../guard/strays';
import type { ToolScope } from '../tools/registry';
import { languageOf, MAX_PATTERN_CHARS, MAX_REPLACEMENT_CHARS, type RawMatch, runAstGrep } from './astgrep';
import { finish, handleOf, numbered, signatureOf } from './briefing';
import { type Launch, pathKey } from './client';
import { codeErrors } from './errors';
import { type Change, commitPatch, type RenameDeps } from './rename';
import { confine, insideProject, MAX_FILE_BYTES, type Project, readInside, relOf, sha256 } from './target';

export interface StructureDeps extends Pick<RenameDeps, 'gateWrite'> {
  /** How to run ast-grep, or null when it is off or its program has gone. */
  program(): Promise<Launch | null>;
  /** The notebook's project folder for a call: from the scope, or looked up by notebook. Null: none. */
  project(scope: ToolScope | undefined): Promise<Project | null>;
  /** A folder of ours with nothing in it, where ast-grep is run (never the project). */
  workDir: string;
  owned?: Pick<OwnedProcesses, 'track' | 'endOwner'>;
  timeoutMs?: number;
  /** Most matches a search reads (default CODE_STRUCTURE_MAX_MATCHES). */
  maxMatches?: number;
  /** A rewrite over more places or files than these is refused, not done in part. */
  maxEdits?: number;
  maxFiles?: number;
  now?: () => number;
}

export interface Question {
  pattern: string;
  language: string;
  path?: string | undefined;
}

const clip = (s: string, n: number): string => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const firstLine = (s: string): string => s.split(/\r?\n/).find((l) => l.trim()) ?? '';

/** The pattern, checked: not empty, not too long, no NUL. */
export function checkPattern(raw: unknown, what = 'pattern', max = MAX_PATTERN_CHARS): string {
  const p = typeof raw === 'string' ? raw : '';
  if (!p.trim()) throw codeErrors.badPattern(`The ${what} is empty.`);
  if (p.length > max) throw codeErrors.badPattern(`The ${what} is longer than ${max} characters.`);
  if (p.includes('\0')) throw codeErrors.badPattern(`The ${what} has a character that cannot be used.`);
  return p;
}

export class StructureCode {
  private seq = 0;

  constructor(protected readonly deps: StructureDeps) {}

  protected owned(): Pick<OwnedProcesses, 'track' | 'endOwner'> {
    return this.deps.owned ?? ownedProcesses;
  }

  /** What every call starts with: the question checked, the project, the program and the paths to look in. */
  protected async prepare(q: Question, scope: ToolScope | undefined) {
    const pattern = checkPattern(q.pattern);
    const language = languageOf(q.language);
    if (!language) throw codeErrors.badLanguage(String(q.language ?? ''));
    const given = await this.deps.project(scope);
    if (!given) throw codeErrors.noProject();
    // The program reports real paths, so the folder it is told to look in and the roots a match is checked against
    // are the real spelling too (a Windows short name or a link would otherwise put every match "outside").
    const project = await canonicalProject(given);
    const paths = q.path
      ? [await confine(project, q.path)]
      : project.roots.length
        ? project.roots
        : [project.dir];
    const launch = await this.deps.program();
    if (!launch) throw codeErrors.structureOff();
    return { pattern, language, project, paths, launch };
  }

  protected run(
    launch: Launch,
    o: { pattern: string; rewrite?: string; language: string; paths: string[]; maxMatches?: number },
    signal?: AbortSignal,
  ) {
    return runAstGrep(launch, {
      pattern: o.pattern,
      rewrite: o.rewrite,
      language: o.language,
      paths: o.paths,
      workDir: this.deps.workDir,
      maxMatches: o.maxMatches ?? this.deps.maxMatches ?? CODE_STRUCTURE_MAX_MATCHES,
      timeoutMs: this.deps.timeoutMs ?? 20_000,
      ...(signal && { signal }),
      owned: this.owned(),
      ownerKey: `astgrep:${process.pid}:${++this.seq}`,
    });
  }

  /** The place a reported file is, as a real path. */
  protected fileOf(m: RawMatch): string {
    return resolve(this.deps.workDir, m.file);
  }

  /* ---- search ---------------------------------------------------------------------------------------- */

  async search(
    args: Question & { limit?: number | undefined },
    scope?: ToolScope,
    signal?: AbortSignal,
  ): Promise<CodeBriefing> {
    const { pattern, language, project, paths, launch } = await this.prepare(args, scope);
    const found = await this.run(launch, { pattern, language, paths }, signal);
    const max = this.deps.maxMatches ?? CODE_STRUCTURE_MAX_MATCHES;

    const cache = new Map<string, string[] | null>();
    const items: (CodeBriefingItem & { sortLine: number })[] = [];
    let outside = 0;
    for (const m of found.matches) {
      const file = this.fileOf(m);
      if (!insideProject(project, file)) {
        outside++;
        continue;
      }
      let lines = cache.get(file);
      if (lines === undefined) {
        const got = await readInside(project, file);
        lines = got ? got.text.split(/\r?\n/) : null;
        cache.set(file, lines);
      }
      if (!lines) {
        outside++;
        continue;
      }
      const line1 = m.line0 + 1;
      const end1 = Math.max(line1, m.endLine0 + 1);
      const rel = relOf(project, file);
      items.push({
        symbol: clip(firstLine(m.text).trim(), 200),
        kind: 'match',
        signature: signatureOf(lines[m.line0]),
        at: `${rel}:${line1}`,
        context: clip(
          numbered(lines, line1 - CODE_CONTEXT_LINES, Math.min(end1, line1 + 9) + CODE_CONTEXT_LINES),
          1200,
        ),
        handle: handleOf(rel, line1, end1),
        node: clip(m.text, 800),
        captures: m.captures
          .slice(0, 12)
          .map((c) => ({ name: clip(c.name, 60), text: clip(c.text, 240), multi: c.multi })),
        sortLine: line1,
      });
    }
    // ast-grep reads files on several threads and lists them as they finish: the briefing is always in order.
    const fileAt = (at: string): string => at.slice(0, at.lastIndexOf(':'));
    items.sort((a, b) => {
      const fa = fileAt(a.at);
      const fb = fileAt(b.at);
      return fa < fb ? -1 : fa > fb ? 1 : a.sortLine - b.sortLine;
    });
    const plain: CodeBriefingItem[] = items.map(({ sortLine: _s, ...i }) => i);

    const notes: string[] = [];
    if (!plain.length && !outside)
      notes.push(
        `ast-grep found no match for that pattern in ${language} files. A pattern is code that parses on its own: $NAME stands for one piece of code and $$$NAME for several.`,
      );
    if (outside)
      notes.push(
        `${outside} result${outside === 1 ? ' is' : 's are'} outside the project folder and not shown.`,
      );
    if (found.cut)
      notes.push(
        `The search stopped after ${max} matches. Narrow it with a path or a more specific pattern.`,
      );
    return finish(plain, {
      source: 'ast_grep',
      server: 'ast-grep',
      note: notes.length ? notes.join(' ') : null,
      limit: args.limit,
      cut: found.cut,
    });
  }

  /* ---- rewrite --------------------------------------------------------------------------------------- */

  private readonly previews: NonNullable<RenameDeps['previews']> = new Map();

  /** What a rewrite would change, written nowhere (the approval shows this). */
  previewRewrite(args: RewriteQuestion, scope?: ToolScope, signal?: AbortSignal): Promise<CodeRewritePlan> {
    return this.planRewrite(args, scope, false, signal);
  }

  /** Change every place the pattern matches, as one patch checked against each file's hash. */
  rewrite(args: RewriteQuestion, scope?: ToolScope, signal?: AbortSignal): Promise<CodeRewritePlan> {
    return this.planRewrite(args, scope, true, signal);
  }

  private async planRewrite(
    args: RewriteQuestion,
    scope: ToolScope | undefined,
    apply: boolean,
    signal?: AbortSignal,
  ): Promise<CodeRewritePlan> {
    const replacement = checkPattern(args.replacement, 'replacement', MAX_REPLACEMENT_CHARS);
    const { pattern, language, project, paths, launch } = await this.prepare(args, scope);
    const maxEdits = this.deps.maxEdits ?? CODE_REWRITE_MAX_EDITS;
    const maxFiles = this.deps.maxFiles ?? CODE_REWRITE_MAX_FILES;
    const refuse = codeErrors.rewriteRefused;

    // One more than the most: seeing it means the rewrite is too big, and it is refused whole.
    const found = await this.run(
      launch,
      { pattern, rewrite: replacement, language, paths, maxMatches: maxEdits + 1 },
      signal,
    );
    if (found.cut || found.matches.length > maxEdits)
      throw refuse(`This rewrite would change more than ${maxEdits} places. Narrow the pattern or the path.`);
    if (!found.matches.length)
      throw refuse(
        'There is nothing to change: no code matches that pattern (or it has already been rewritten).',
      );

    // Group by real file. A file outside the project folder, anywhere in the answer, stops everything.
    const groups = new Map<string, { abs: string; matches: RawMatch[] }>();
    for (const m of found.matches) {
      if (m.replacement === undefined) throw refuse('ast-grep did not say what the code becomes.');
      const abs = await confine(project, this.fileOf(m)).catch(() => {
        throw refuse(`ast-grep also found code in ${m.file}, which is outside the project folder.`);
      });
      const g = groups.get(pathKey(abs)) ?? { abs, matches: [] };
      g.matches.push(m);
      groups.set(pathKey(abs), g);
    }
    if (groups.size > maxFiles)
      throw refuse(`This rewrite would change more than ${maxFiles} files. Narrow the pattern or the path.`);

    const changes: Change[] = [];
    const shown = new Map<string, CodeRewriteChange[]>();
    for (const g of [...groups.values()].sort((a, b) => (a.abs < b.abs ? -1 : 1))) {
      const rel = relOf(project, g.abs);
      const buf = await readFile(g.abs);
      if (buf.length > MAX_FILE_BYTES) throw codeErrors.tooLarge(rel);
      const before = buf.toString('utf8');
      // The text is changed as bytes; a file that is not UTF-8 would not come back the same, so it is not touched.
      if (!Buffer.from(before, 'utf8').equals(buf))
        throw refuse(`${rel} is not UTF-8 text, so it is not rewritten.`);
      const edits = g.matches.map((m) => ({
        start: m.byteStart,
        end: m.byteEnd,
        text: m.text,
        replacement: m.replacement as string,
      }));
      const after = applyByteEdits(buf, edits, rel).toString('utf8');
      changes.push({ abs: g.abs, rel, sha: sha256(buf), before, after, edits: g.matches.length });
      shown.set(
        rel,
        g.matches
          .slice()
          .sort((a, b) => a.byteStart - b.byteStart)
          .slice(0, CODE_REWRITE_SHOWN_PER_FILE)
          .map((m) => changeOf(buf, m)),
      );
    }

    const plan = (applied: boolean): CodeRewritePlan => ({
      pattern: clip(pattern, 2000),
      replacement: clip(replacement, 4000),
      language,
      files: changes.map((c) => ({ at: c.rel, edits: c.edits, changes: shown.get(c.rel) ?? [] })),
      edits: changes.reduce((n, c) => n + c.edits, 0),
      sample: sampleOf(changes, shown),
      applied,
    });
    return commitPatch(
      {
        previews: this.previews,
        ...(this.deps.now && { now: this.deps.now }),
        ...(this.deps.gateWrite && { gateWrite: this.deps.gateWrite }),
      },
      project,
      changes,
      {
        key: sha256(
          JSON.stringify([
            project.dir,
            scope?.notebookId ?? null,
            pattern,
            replacement,
            language,
            args.path ?? null,
          ]),
        ),
        apply,
        scope,
        what: 'rewrite',
        refused: refuse,
        plan,
      },
    );
  }
}

export interface RewriteQuestion extends Question {
  replacement: string;
}

export interface ByteEdit {
  start: number;
  end: number;
  /** What ast-grep says is there (checked against the file before anything is changed). */
  text: string;
  replacement: string;
}

/**
 * Apply edits to a file's bytes. Every edit must cover exactly the text ast-grep said it did, and none may overlap:
 * otherwise the file is not the one ast-grep read, or the answer is not one to trust, and nothing is changed.
 */
export function applyByteEdits(buf: Buffer, edits: ByteEdit[], rel: string): Buffer {
  const sorted = [...edits].sort((a, b) => a.start - b.start);
  for (const e of sorted)
    if (e.start > e.end || e.end > buf.length || buf.subarray(e.start, e.end).toString('utf8') !== e.text)
      throw codeErrors.rewriteRefused(
        `An edit ast-grep proposed for ${rel} does not line up with the file, so the file may have changed.`,
      );
  for (let i = 1; i < sorted.length; i++)
    if ((sorted[i] as ByteEdit).start < (sorted[i - 1] as ByteEdit).end)
      throw codeErrors.rewriteRefused(`Two edits for ${rel} overlap.`);
  const parts: Buffer[] = [];
  let at = 0;
  for (const e of sorted) {
    parts.push(buf.subarray(at, e.start), Buffer.from(e.replacement, 'utf8'));
    at = e.end;
  }
  parts.push(buf.subarray(at));
  return Buffer.concat(parts);
}

/** One change as the person sees it: the line it is on, before and after (the first line of each). */
function changeOf(buf: Buffer, m: RawMatch): CodeRewriteChange {
  let lineStart = buf.lastIndexOf(0x0a, m.byteStart - 1) + 1;
  if (m.byteStart === 0) lineStart = 0;
  let lineEnd = buf.indexOf(0x0a, m.byteEnd);
  if (lineEnd < 0) lineEnd = buf.length;
  const head = buf.subarray(lineStart, m.byteStart).toString('utf8');
  const tail = buf.subarray(m.byteEnd, lineEnd).toString('utf8');
  const line = (s: string) => clip(firstLine(s.replace(/\r$/, '')).trim(), 200);
  return {
    line: m.line0 + 1,
    before: line(`${head}${m.text}${tail}`),
    after: line(`${head}${m.replacement ?? ''}${tail}`),
  };
}

/** The preview as one block of text: each file, and a couple of its changes as `-old` and `+new` lines. */
function sampleOf(changes: Change[], shown: Map<string, CodeRewriteChange[]>): string {
  const out: string[] = [];
  for (const c of changes.slice(0, 6)) {
    out.push(`${c.rel} (${c.edits} change${c.edits === 1 ? '' : 's'})`);
    for (const ch of (shown.get(c.rel) ?? []).slice(0, 2))
      out.push(`  line ${ch.line}\n  - ${ch.before}\n  + ${ch.after}`);
  }
  if (changes.length > 6)
    out.push(`and ${changes.length - 6} more file${changes.length - 6 === 1 ? '' : 's'}`);
  const text = out.join('\n');
  return text.length > 2400 ? `${text.slice(0, 2399)}…` : text;
}
