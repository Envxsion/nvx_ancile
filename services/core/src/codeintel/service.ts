/**
 * ------------------------------------------------------------------
 *  Title    |  Code intelligence for every agent
 *  Ref      |  CD1a · items 1, 3, 5
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Answer "where is this defined", "who uses it", "what
 *           |  is in this file", "what is its type" and "what is
 *           |  wrong in it" as a briefing, so an agent reads one
 *           |  function instead of a whole file. The tools
 *           |  (tools.ts) and Ancile's MCP server call this and
 *           |  nothing else.
 *  How      |  Each call confines the path to the notebook's project
 *           |  folder (target.ts), asks the manager for the server of
 *           |  that language and root, and turns the reply into
 *           |  briefing items (briefing.ts). A server that is off,
 *           |  starting, crashed, too slow or that dies mid-call is
 *           |  not an error: the answer comes from a text search
 *           |  (textsearch.ts) and its `note` says so. Results that
 *           |  lie outside the project folder are counted, never
 *           |  read. A rename is in rename.ts.
 *  Note     |  Read only. The files on disk are what is read: the
 *           |  server is sent the text it was read from, so what it
 *           |  answers is about the file as the agent would see it.
 * ------------------------------------------------------------------
 */

import {
  CODE_BRIEFING_ITEMS,
  CODE_CONTEXT_LINES,
  CODE_OPEN_LINES,
  type CodeBriefing,
  type CodeBriefingItem,
  type CodeDiagnostic,
  type CodeDiagnostics,
  type CodeOpened,
  type CodeServerId,
} from '@nvx/contracts';
import { canonicalProject } from '../files/canonical';
import type { ToolScope } from '../tools/registry';
import { endLine, finish, handleOf, numbered, parseHandle, SYMBOL_KINDS, signatureOf } from './briefing';
import { SERVERS, type ServerDef } from './catalogue';
import { fromUri, type LspClient, type LspDiagnostic, type Position } from './client';
import { codeErrors } from './errors';
import type { Acquired, LspManager } from './manager';
import { planRename, type RenameDeps } from './rename';
import {
  confine,
  insideProject,
  loadTarget,
  MAX_FILE_BYTES,
  type PlaceArgs,
  type Project,
  placeIn,
  readInside,
  relOf,
  type Target,
} from './target';
import { DEFAULT_BUDGET, declarationsIn, findDeclarations, findWord, type SearchBudget } from './textsearch';

export interface CodeIntelDeps extends Pick<RenameDeps, 'gateWrite'> {
  manager: Pick<LspManager, 'acquire'>;
  /** The notebook's project folder for a call: from the scope, or looked up by notebook. Null: none. */
  project(scope: ToolScope | undefined): Promise<Project | null>;
  enabled(id: CodeServerId): boolean;
  budget?: SearchBudget;
}

/** What went wrong with the server for one call, in a note an agent can act on. */
type Down = { down: string };

const isDown = (r: unknown): r is Down => typeof r === 'object' && r !== null && 'down' in r;

interface Place {
  file: string;
  line0: number;
  end0?: number | undefined;
  name?: string | undefined;
  kind?: string | undefined;
  sig?: string | undefined;
}

const extsOf = (def: ServerDef): ReadonlySet<string> => new Set(Object.keys(def.extensions));

export const POSITION_ARGS = ['line', 'column', 'symbol'] as const;

export class CodeIntel {
  private readonly previews: NonNullable<RenameDeps['previews']> = new Map();

  constructor(private readonly deps: CodeIntelDeps) {}

  private budget(): SearchBudget {
    return this.deps.budget ?? DEFAULT_BUDGET;
  }

  /**
   * The notebook's project folder, with its folder and roots in their real spelling: a server and the disk report
   * real paths (a Windows short name, a link or macOS's /var all come back as what they point at), and a result is
   * "inside the project" only when it is compared with the same spelling.
   */
  async projectOf(scope: ToolScope | undefined): Promise<Project> {
    const p = await this.deps.project(scope);
    if (!p) throw codeErrors.noProject();
    return canonicalProject(p);
  }

  /**
   * Run something against the server for a target. `down` says why there was no answer from the server: not ready,
   * or it failed in a way a text search can stand in for. Any other failure is the caller's.
   */
  private async ask<T>(t: Target, run: (c: LspClient) => Promise<T>): Promise<{ value: T } | Down> {
    const got: Acquired = await this.deps.manager.acquire(t.def.id, t.root);
    if (got.state !== 'ready') return { down: got.note };
    try {
      return { value: await run(got.client) };
    } catch (e) {
      const code = (e as { code?: string }).code;
      if (code === 'code.timed_out' || code === 'code.server_crashed' || code === 'code.server_error')
        return { down: `${(e as Error).message}.` };
      throw e;
    }
  }

  private fallbackNote(down: string): string {
    return `${down} This answer comes from a text search of the project, so it finds where the name is written, not what it means.`;
  }

  /* ---- reading the places a server named ----------------------------------------------------------- */

  private async itemsFrom(
    project: Project,
    places: Place[],
    opts: { context: number; kind: string },
  ): Promise<{ items: CodeBriefingItem[]; outside: number }> {
    const cache = new Map<string, string[] | null>();
    const items: CodeBriefingItem[] = [];
    let outside = 0;
    for (const p of places) {
      if (!insideProject(project, p.file)) {
        outside++;
        continue;
      }
      let lines = cache.get(p.file);
      if (lines === undefined) {
        const got = await readInside(project, p.file);
        lines = got ? got.text.split(/\r?\n/) : null;
        cache.set(p.file, lines);
      }
      if (!lines) {
        outside++;
        continue;
      }
      const line1 = p.line0 + 1;
      const rel = relOf(project, p.file);
      const text = lines[p.line0] ?? '';
      items.push({
        symbol: p.name ?? text.trim().split(/\W+/).find(Boolean) ?? '?',
        kind: p.kind ?? opts.kind,
        signature: p.sig ?? signatureOf(text),
        at: `${rel}:${line1}`,
        context: numbered(lines, line1 - opts.context, line1 + opts.context),
        handle: handleOf(
          rel,
          line1,
          p.end0 !== undefined && p.end0 >= p.line0
            ? endLine(lines, line1, p.end0 + 1)
            : Math.min(lines.length, line1 + CODE_CONTEXT_LINES * 4),
        ),
      });
    }
    return { items, outside };
  }

  private outsideNote(base: string | null, outside: number): string | null {
    if (!outside) return base;
    const extra = `${outside} result${outside === 1 ? ' is' : 's are'} outside the project folder and not shown.`;
    return base ? `${base} ${extra}` : extra;
  }

  /* ---- definition ---------------------------------------------------------------------------------- */

  async definition(
    args: PlaceArgs & { path: string; limit?: number },
    scope?: ToolScope,
  ): Promise<CodeBriefing> {
    const project = await this.projectOf(scope);
    const t = await loadTarget(project, args.path);
    const { pos, word } = placeIn(t, args);
    const r = await this.ask(t, (c) => c.definition(t.file, t.text, pos, t.languageId));
    if (isDown(r)) return this.declarationsByText(project, t, word, r.down, args.limit);
    const places = r.value.flatMap((l) => {
      const file = fromUri(l.uri);
      return file ? [{ file, line0: l.range.start.line }] : [];
    });
    const { items, outside } = await this.itemsFrom(project, places, {
      context: CODE_CONTEXT_LINES,
      kind: 'definition',
    });
    // The symbol's whole body is what a handle opens: ask the server where it ends (one more call, best effort).
    await this.widenHandles(project, t, items);
    return finish(items, {
      source: 'language_server',
      server: t.def.id,
      note: this.outsideNote(
        items.length || outside ? null : `The ${t.def.name} language server found no definition there.`,
        outside,
      ),
      limit: args.limit,
    });
  }

  private async declarationsByText(
    project: Project,
    t: Target,
    word: string | null,
    down: string,
    limit?: number,
  ): Promise<CodeBriefing> {
    if (!word)
      return finish([], { source: 'text_search', server: t.def.id, note: this.fallbackNote(down), limit });
    const found = await findDeclarations(project.roots, word, extsOf(t.def), this.budget());
    const { items } = await this.itemsFrom(
      project,
      found.hits.map((h) => ({
        file: h.file,
        line0: h.line - 1,
        end0: h.endLine - 1,
        name: h.name,
        kind: h.kind,
      })),
      { context: CODE_CONTEXT_LINES, kind: 'declaration' },
    );
    return finish(items, {
      source: 'text_search',
      server: t.def.id,
      note: this.fallbackNote(down),
      limit,
      cut: found.truncated,
    });
  }

  /** Replace each definition's handle with one that spans the symbol, using the file's outline. */
  private async widenHandles(project: Project, t: Target, items: CodeBriefingItem[]): Promise<void> {
    const byFile = new Map<string, CodeBriefingItem[]>();
    for (const i of items) {
      const rel = i.at.slice(0, i.at.lastIndexOf(':'));
      byFile.set(rel, [...(byFile.get(rel) ?? []), i]);
    }
    for (const [rel, list] of byFile) {
      const path = await confine(project, rel).catch(() => null);
      const got = path ? await readInside(project, path) : null;
      if (!path || !got) continue;
      const out = await this.ask(t, (c) => c.documentSymbols(path, got.text, t.languageId)).catch(() => ({
        down: '',
      }));
      if (isDown(out)) continue;
      for (const i of list) {
        const line0 = Number(i.at.slice(i.at.lastIndexOf(':') + 1)) - 1;
        const flat = flatten(out.value);
        const hit = flat
          .filter((s) => s.range.start.line <= line0 && s.range.end.line >= line0)
          .sort((a, b) => a.range.end.line - a.range.start.line - (b.range.end.line - b.range.start.line))[0];
        if (hit) {
          i.handle = handleOf(
            rel,
            hit.range.start.line + 1,
            endLine(got.text.split(/\r?\n/), hit.range.start.line + 1, hit.range.end.line + 1),
          );
          i.kind = SYMBOL_KINDS[hit.kind] ?? i.kind;
          i.symbol = hit.name;
        }
      }
    }
  }

  /* ---- references ---------------------------------------------------------------------------------- */

  async references(
    args: PlaceArgs & { path: string; limit?: number },
    scope?: ToolScope,
  ): Promise<CodeBriefing> {
    const project = await this.projectOf(scope);
    const t = await loadTarget(project, args.path);
    const { pos, word } = placeIn(t, args);
    const r = await this.ask(t, (c) => c.references(t.file, t.text, pos, t.languageId));
    if (isDown(r)) {
      if (!word)
        return finish([], {
          source: 'text_search',
          server: t.def.id,
          note: this.fallbackNote(r.down),
          limit: args.limit,
        });
      const found = await findWord(project.roots, word, extsOf(t.def), this.budget());
      const { items } = await this.itemsFrom(
        project,
        found.hits.map((h) => ({ file: h.file, line0: h.line - 1, name: word })),
        { context: 1, kind: 'match' },
      );
      return finish(items, {
        source: 'text_search',
        server: t.def.id,
        note: this.fallbackNote(r.down),
        limit: args.limit,
        cut: found.truncated,
      });
    }
    const places = r.value.flatMap((l) => {
      const file = fromUri(l.uri);
      return file ? [{ file, line0: l.range.start.line, name: word ?? undefined }] : [];
    });
    const { items, outside } = await this.itemsFrom(project, places, { context: 1, kind: 'reference' });
    return finish(items, {
      source: 'language_server',
      server: t.def.id,
      note: this.outsideNote(items.length || outside ? null : 'No other place uses it.', outside),
      limit: args.limit,
    });
  }

  /* ---- symbols ------------------------------------------------------------------------------------- */

  /** A file's outline (with `path`), or the symbols named like `query` across the project (without it). */
  async symbols(
    args: { path?: string; query?: string; limit?: number },
    scope?: ToolScope,
  ): Promise<CodeBriefing> {
    const project = await this.projectOf(scope);
    const limit = args.limit ?? 30;
    if (args.path) return this.outline(project, args.path, limit);
    const query = (args.query ?? '').trim();
    if (!query) throw codeErrors.badPosition('Give a path for a file outline, or a query for a search.');
    return this.workspaceSymbols(project, query, limit);
  }

  private async outline(project: Project, path: string, limit: number): Promise<CodeBriefing> {
    const t = await loadTarget(project, path);
    const r = await this.ask(t, (c) => c.documentSymbols(t.file, t.text, t.languageId));
    if (isDown(r)) {
      const decl = declarationsIn(t.text, t.file);
      const items = decl.map((d) => ({
        symbol: d.name,
        kind: d.kind,
        signature: signatureOf(d.text),
        at: `${t.rel}:${d.line}`,
        context: '',
        handle: handleOf(t.rel, d.line, endLine(t.lines, d.line, d.endLine)),
      }));
      return finish(items, {
        source: 'text_search',
        server: t.def.id,
        note: this.fallbackNote(r.down),
        limit,
        ceiling: 60,
      });
    }
    const items = flatten(r.value).map((s) => ({
      symbol: s.name,
      kind: SYMBOL_KINDS[s.kind] ?? 'symbol',
      signature: signatureOf(t.lines[s.selectionRange.start.line]),
      at: `${t.rel}:${s.selectionRange.start.line + 1}`,
      context: '',
      handle: handleOf(
        t.rel,
        s.range.start.line + 1,
        endLine(t.lines, s.range.start.line + 1, s.range.end.line + 1),
      ),
    }));
    return finish(items, { source: 'language_server', server: t.def.id, note: null, limit, ceiling: 60 });
  }

  private async workspaceSymbols(project: Project, query: string, limit: number): Promise<CodeBriefing> {
    // Servers that are on and whose project markers sit at the project folder's own root.
    const roots = project.roots.length ? project.roots : [project.dir];
    const wanted = SERVERS.filter((d) => this.deps.enabled(d.id));
    const items: CodeBriefingItem[] = [];
    let served: ServerDef | null = null;
    let down: string | null = null;
    for (const def of wanted) {
      const got = await this.deps.manager.acquire(def.id, roots[0] as string);
      if (got.state !== 'ready') {
        down = got.note;
        continue;
      }
      try {
        const found = await got.client.workspaceSymbols(query);
        const places = found.flatMap((s) => {
          const file = fromUri(s.location.uri);
          return file
            ? [
                {
                  file,
                  line0: s.location.range.start.line,
                  end0: s.location.range.end.line,
                  name: s.name,
                  kind: SYMBOL_KINDS[s.kind] ?? 'symbol',
                },
              ]
            : [];
        });
        items.push(...(await this.itemsFrom(project, places, { context: 0, kind: 'symbol' })).items);
        served = def;
      } catch {
        down = `The ${def.name} language server did not answer.`;
      }
    }
    if (served && items.length)
      return finish(items, { source: 'language_server', server: served.id, note: null, limit });
    // Nothing from a server: look for the name where declarations are written, in every language.
    const needle = query.toLowerCase();
    const exts = new Set(SERVERS.flatMap((d) => Object.keys(d.extensions)));
    const found = await findDeclarations(project.roots, query, exts, this.budget(), (n) =>
      n.toLowerCase().includes(needle),
    );
    const out = await this.itemsFrom(
      project,
      found.hits.map((h) => ({
        file: h.file,
        line0: h.line - 1,
        end0: h.endLine - 1,
        name: h.name,
        kind: h.kind,
      })),
      { context: 0, kind: 'declaration' },
    );
    return finish(out.items, {
      source: 'text_search',
      server: served?.id ?? null,
      note: this.fallbackNote(down ?? 'No language server is turned on.'),
      limit,
      cut: found.truncated,
    });
  }

  /* ---- hover --------------------------------------------------------------------------------------- */

  async hover(args: PlaceArgs & { path: string }, scope?: ToolScope): Promise<CodeBriefing> {
    const project = await this.projectOf(scope);
    const t = await loadTarget(project, args.path);
    const { pos, word } = placeIn(t, args);
    const r = await this.ask(t, (c) => c.hover(t.file, t.text, pos, t.languageId));
    if (isDown(r)) {
      // No server: the declaration line is the nearest thing to a type.
      const b = await this.declarationsByText(project, t, word, r.down, 1);
      return b;
    }
    const text = (r.value ?? '').trim();
    const line1 = pos.line + 1;
    if (!text)
      return finish([], {
        source: 'language_server',
        server: t.def.id,
        note: `The ${t.def.name} language server has nothing to say about that.`,
      });
    const code = /```[\w-]*\n([\s\S]*?)```/.exec(text)?.[1]?.trim().split('\n')[0] ?? null;
    return finish(
      [
        {
          symbol: word ?? '?',
          kind: 'hover',
          signature: signatureOf(code ?? text.split('\n')[0]),
          at: `${t.rel}:${line1}`,
          context: text.length > 1200 ? `${text.slice(0, 1199)}…` : text,
          handle: handleOf(t.rel, line1, line1 + CODE_CONTEXT_LINES * 4),
        },
      ],
      { source: 'language_server', server: t.def.id, note: null, limit: 1 },
    );
  }

  /* ---- diagnostics --------------------------------------------------------------------------------- */

  async diagnostics(args: { path: string; limit?: number }, scope?: ToolScope): Promise<CodeDiagnostics> {
    const project = await this.projectOf(scope);
    const t = await loadTarget(project, args.path);
    return this.diagnosticsOf(t, args.limit ?? 20);
  }

  /** The errors and warnings of a loaded file. Without a ready server, nothing can be listed and the note says so. */
  async diagnosticsOf(t: Target, limit: number): Promise<CodeDiagnostics> {
    const r = await this.ask(t, (c) => c.diagnostics(t.file, t.text, t.languageId));
    if (isDown(r))
      return {
        source: 'text_search',
        server: t.def.id,
        note: `${r.down} Errors cannot be listed without it.`,
        fresh: false,
        errors: 0,
        warnings: 0,
        items: [],
        more: 0,
      };
    const sev = (d: LspDiagnostic): CodeDiagnostic['severity'] =>
      d.severity === 2 ? 'warning' : d.severity === 3 ? 'info' : d.severity === 4 ? 'hint' : 'error';
    const all = r.value.items
      .map(
        (d): CodeDiagnostic => ({
          at: `${t.rel}:${d.range.start.line + 1}:${d.range.start.character + 1}`,
          severity: sev(d),
          message: d.message.length > 400 ? `${d.message.slice(0, 399)}…` : d.message,
          code: d.code === undefined ? null : String(d.code).slice(0, 60),
          line: signatureOf(t.lines[d.range.start.line]),
        }),
      )
      .sort((a, b) => rank(a.severity) - rank(b.severity));
    const cap = Math.max(1, Math.min(limit, 50));
    return {
      source: 'language_server',
      server: t.def.id,
      note: r.value.fresh
        ? null
        : `The ${t.def.name} language server had not reported on this file yet, so this list may be out of date.`,
      fresh: r.value.fresh,
      errors: all.filter((d) => d.severity === 'error').length,
      warnings: all.filter((d) => d.severity === 'warning').length,
      items: all.slice(0, cap),
      more: Math.max(0, all.length - cap),
    };
  }

  /* ---- open more ----------------------------------------------------------------------------------- */

  /** The lines a handle names (at most CODE_OPEN_LINES of them). */
  async open(args: { handle: string }, scope?: ToolScope): Promise<CodeOpened> {
    const project = await this.projectOf(scope);
    const h = parseHandle(args.handle);
    if (!h) throw codeErrors.badHandle();
    const real = await confine(project, h.rel);
    const got = await readInside(project, real);
    if (!got) throw codeErrors.tooLarge(h.rel);
    const lines = got.text.split(/\r?\n/);
    const from = Math.min(h.from, Math.max(1, lines.length));
    const to = Math.min(h.to, lines.length, from + CODE_OPEN_LINES - 1);
    return {
      at: `${relOf(project, real)}:${from}`,
      from,
      to,
      total_lines: lines.length,
      text: numbered(lines, from, to),
      truncated: to < Math.min(h.to, lines.length),
    };
  }

  /* ---- rename -------------------------------------------------------------------------------------- */

  private renameDeps(): RenameDeps {
    return {
      ask: (t, run) => this.ask(t, run),
      previews: this.previews,
      ...(this.deps.gateWrite && { gateWrite: this.deps.gateWrite }),
    };
  }

  /** What a rename would change, written nowhere (the approval shows this). */
  previewRename(args: PlaceArgs & { path: string; new_name: string }, scope?: ToolScope) {
    return this.projectOf(scope).then((p) => planRename(this.renameDeps(), p, args, scope, false));
  }

  /** Rename a symbol everywhere the server says it is used, as one patch checked against the files' hashes. */
  renameSymbol(args: PlaceArgs & { path: string; new_name: string }, scope?: ToolScope) {
    return this.projectOf(scope).then((p) => planRename(this.renameDeps(), p, args, scope, true));
  }

  /** The briefing size an answer tends to have: used by tests and the tool text. */
  static readonly DEFAULT_ITEMS = CODE_BRIEFING_ITEMS;
  static readonly MAX_FILE_BYTES = MAX_FILE_BYTES;
}

const rank = (s: CodeDiagnostic['severity']): number => ({ error: 0, warning: 1, info: 2, hint: 3 })[s];

interface Flat {
  name: string;
  kind: number;
  range: { start: Position; end: Position };
  selectionRange: { start: Position; end: Position };
}

/** An outline with its children in order, parents first. */
function flatten(list: import('./client').DocumentSymbol[]): Flat[] {
  const out: Flat[] = [];
  const walk = (s: import('./client').DocumentSymbol) => {
    out.push({ name: s.name, kind: s.kind, range: s.range, selectionRange: s.selectionRange });
    for (const c of s.children ?? []) walk(c);
  };
  for (const s of list) walk(s);
  return out;
}
