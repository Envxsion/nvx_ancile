/**
 * ------------------------------------------------------------------
 *  Title    |  Safe rename
 *  Ref      |  CD1a · item 3
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Rename a symbol everywhere a language server says it is
 *           |  used, as one patch to real files: the permission gate
 *           |  sees each file it will change, and a file that changed
 *           |  since the patch was worked out is refused, so nobody's
 *           |  newer work is overwritten.
 *  How      |  plan: ask the server for the edits; confine every file
 *           |  to the project folder; read each file and take its
 *           |  sha256; check each edit really covers the old name in
 *           |  that text; apply the edits in memory. apply: the same
 *           |  plan again; refuse if a preview was made and any file's
 *           |  hash is not the one it showed; ask the gate for each
 *           |  file as an `fs.write` on its real path; re-check every
 *           |  hash; then write through the confined write path. If a
 *           |  write fails part-way the files already written are put
 *           |  back.
 *  Note     |  Nothing is written until every check has passed. A
 *           |  text search is never used for a rename: with no ready
 *           |  server the call is refused (code.server_not_ready).
 * ------------------------------------------------------------------
 */

import { readFile } from 'node:fs/promises';
import type { AncileError, CodeRenamePlan } from '@nvx/contracts';
import { confinedWrite } from '../files/confine';
import type { ToolScope } from '../tools/registry';
import type { LspClient, TextEdit } from './client';
import { pathKey } from './client';
import { codeErrors } from './errors';
import {
  confine,
  loadTarget,
  type PlaceArgs,
  type Project,
  placeIn,
  relOf,
  sha256,
  type Target,
} from './target';

export interface RenameDeps {
  ask<T>(t: Target, run: (c: LspClient) => Promise<T>): Promise<{ value: T } | { down: string }>;
  /** May this file be written? (permissions/decide on `fs.write` and its real path.) Absent: the tool's own gate call is all. */
  gateWrite?(file: string, scope?: ToolScope): Promise<{ ok: true } | { ok: false; reason: string }>;
  /** Previews made, so an apply can tell a file changed since. Owned by the service. */
  previews?: Map<string, { at: number; shas: Map<string, string> }>;
  now?: () => number;
}

export interface Change {
  abs: string;
  rel: string;
  sha: string;
  before: string;
  after: string;
  edits: number;
}

const PREVIEW_TTL_MS = 10 * 60_000;
const NAME = /^[\p{L}_$][\p{L}\p{N}_$]*$/u;

const lineStarts = (text: string): number[] => {
  const s = [0];
  for (let i = 0; i < text.length; i++) if (text[i] === '\n') s.push(i + 1);
  return s;
};

/** Apply edits to a text. Every edit must cover exactly the old name, and none may overlap. */
export function applyEdits(text: string, edits: TextEdit[], oldName: string, rel: string): string {
  const starts = lineStarts(text);
  const offset = (p: { line: number; character: number }): number => {
    const base = starts[p.line];
    if (base === undefined) throw codeErrors.renameRefused(`The server named a place that is not in ${rel}.`);
    return base + p.character;
  };
  const spans = edits.map((e) => ({ s: offset(e.range.start), e: offset(e.range.end), t: e.newText }));
  for (const sp of spans) {
    if (sp.s > sp.e || sp.e > text.length || text.slice(sp.s, sp.e) !== oldName)
      throw codeErrors.renameRefused(
        `An edit the server proposed for ${rel} does not line up with the file, so the file may have changed.`,
      );
  }
  spans.sort((a, b) => a.s - b.s);
  for (let i = 1; i < spans.length; i++)
    if ((spans[i] as { s: number }).s < (spans[i - 1] as { e: number }).e)
      throw codeErrors.renameRefused(`Two edits for ${rel} overlap.`);
  let out = text;
  for (const sp of [...spans].reverse()) out = out.slice(0, sp.s) + sp.t + out.slice(sp.e);
  return out;
}

const keyOf = (
  project: Project,
  args: PlaceArgs & { path: string; new_name: string },
  scope?: ToolScope,
): string =>
  sha256(
    JSON.stringify([
      project.dir,
      scope?.notebookId ?? null,
      args.path,
      args.line,
      args.column ?? null,
      args.symbol ?? null,
      args.new_name,
    ]),
  );

/** Work out the rename; write it when `apply`. */
export async function planRename(
  deps: RenameDeps,
  project: Project,
  args: PlaceArgs & { path: string; new_name: string },
  scope: ToolScope | undefined,
  apply: boolean,
): Promise<CodeRenamePlan> {
  const to = String(args.new_name ?? '').trim();
  if (!to || to.length > 100 || !NAME.test(to))
    throw codeErrors.renameRefused(`"${to.slice(0, 40)}" is not a name this language can use.`);
  const t = await loadTarget(project, args.path);
  const { pos, word } = placeIn(t, args);
  if (!word) throw codeErrors.badPosition('There is no name at that place.');
  if (word === to) throw codeErrors.renameRefused(`It is already called ${word}.`);
  const r = await deps.ask(t, (c) => c.rename(t.file, t.text, pos, to, t.languageId));
  if ('down' in r) throw codeErrors.notReady(t.def.name, r.down);

  // Group the server's edits by file, whatever the spelling of the path.
  const groups = new Map<string, { file: string; edits: TextEdit[] }>();
  for (const [file, edits] of r.value) {
    const k = pathKey(file);
    const g = groups.get(k) ?? { file, edits: [] };
    g.edits.push(...edits);
    groups.set(k, g);
  }
  if (!groups.size) throw codeErrors.renameRefused('The server found nothing to rename there.');

  const changes: Change[] = [];
  for (const g of groups.values()) {
    const abs = await confine(project, g.file).catch(() => {
      throw codeErrors.renameRefused(
        `The server also wanted to change ${g.file}, which is outside the project folder.`,
      );
    });
    const buf = await readFile(abs);
    const sha = sha256(buf);
    const rel = relOf(project, abs);
    // The file the server was sent is the one on disk now, or the disk changed while it worked.
    if (pathKey(abs) === pathKey(t.file) && sha !== t.sha) throw codeErrors.fileChanged(rel);
    const before = buf.toString('utf8');
    changes.push({
      abs,
      rel,
      sha,
      before,
      after: applyEdits(before, g.edits, word, rel),
      edits: g.edits.length,
    });
  }

  return commitPatch(deps, project, changes, {
    key: keyOf(project, args, scope),
    apply,
    scope,
    what: 'rename',
    refused: codeErrors.renameRefused,
    plan: (applied) => ({
      from: word,
      to,
      files: changes.map((c) => ({ at: c.rel, edits: c.edits })),
      edits: changes.reduce((n, c) => n + c.edits, 0),
      sample: sample(changes, word, to),
      applied,
    }),
  });
}

export interface CommitOptions<T> {
  /** What a preview is remembered under, so the write can tell a file changed since. */
  key: string;
  /** False: remember what was seen and answer with the plan. True: check, ask the gate, and write. */
  apply: boolean;
  scope: ToolScope | undefined;
  /** "rename" or "rewrite", for the words of an error. */
  what: string;
  /** The error for a refusal (a protected file, a write that failed). */
  refused(why: string): AncileError;
  plan(applied: boolean): T;
}

/**
 * The part a rename and a structure rewrite share: a set of files with the text they will have, written as one
 * patch or not at all. A preview remembers each file's hash; the write refuses if any file's hash is not the one
 * shown; the gate is asked for each real file (a protected or denied one stops everything); every file is read
 * once more; then the writes go through the confined write path, and a failure puts back the files already done.
 */
export async function commitPatch<T>(
  deps: Pick<RenameDeps, 'gateWrite' | 'previews' | 'now'>,
  project: Project,
  changes: Change[],
  o: CommitOptions<T>,
): Promise<T> {
  const previews = deps.previews;
  if (!o.apply) {
    previews?.set(o.key, {
      at: (deps.now ?? Date.now)(),
      shas: new Map(changes.map((c) => [pathKey(c.abs), c.sha])),
    });
    return o.plan(false);
  }

  const prior = previews?.get(o.key);
  if (prior && (deps.now ?? Date.now)() - prior.at < PREVIEW_TTL_MS) {
    for (const c of changes) {
      const was = prior.shas.get(pathKey(c.abs));
      if (was === undefined || was !== c.sha) throw codeErrors.fileChanged(c.rel, o.what);
    }
    if (prior.shas.size !== changes.length) throw codeErrors.fileChanged(changes[0]?.rel ?? 'a file', o.what);
  }
  previews?.delete(o.key);

  // The gate sees each real file before any is written; a protected or denied one stops the whole patch.
  if (deps.gateWrite)
    for (const c of changes) {
      const g = await deps.gateWrite(c.abs, o.scope);
      if (!g.ok) throw o.refused(`${c.rel}: ${g.reason}`);
    }
  // One more look at every file, then the writes.
  for (const c of changes) {
    if (sha256(await readFile(c.abs)) !== c.sha) throw codeErrors.fileChanged(c.rel, o.what);
  }
  const written: Change[] = [];
  try {
    for (const c of changes) {
      await confinedWrite(c.abs, project.roots, c.after);
      written.push(c);
    }
  } catch (e) {
    for (const c of written.reverse())
      await confinedWrite(c.abs, project.roots, c.before).catch(() => undefined);
    throw o.refused(
      `${(e as Error).message || 'A file could not be written'}. The files already changed were put back.`,
    );
  }
  return o.plan(true);
}

/** A few of the changes as old and new lines, for the person who is asked to approve. */
function sample(changes: Change[], from: string, to: string): string {
  const out: string[] = [];
  for (const c of changes.slice(0, 4)) {
    const a = c.before.split(/\r?\n/);
    const b = c.after.split(/\r?\n/);
    let shown = 0;
    for (let i = 0; i < a.length && shown < 2; i++) {
      if (a[i] === b[i]) continue;
      out.push(
        `${c.rel}:${i + 1}\n- ${(a[i] ?? '').trim().slice(0, 120)}\n+ ${(b[i] ?? '').trim().slice(0, 120)}`,
      );
      shown++;
    }
  }
  const text = out.join('\n');
  return text.length > 2000 ? `${text.slice(0, 1999)}…` : text || `${from} -> ${to}`;
}
