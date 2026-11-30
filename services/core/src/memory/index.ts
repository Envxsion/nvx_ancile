/**
 * ------------------------------------------------------------------
 *  Title    |  Memory index
 *  Ref      |  DESIGN.md §3.1 (memory_entries), §6.3, §6.5
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Every entry in every memory file, addressable by key and
 *           |  searchable by meaning, without re-reading files on each
 *           |  model call. The files stay the truth: the index is
 *           |  derived and can be rebuilt from them at any time.
 *  How      |  Held in memory per file, refreshed whenever Core writes a
 *           |  file and rebuilt at start. A sink mirrors it into
 *           |  core.memory_entries so other parts (explain, admin) can
 *           |  join on it. Similarity is word overlap (cosine over
 *           |  normalised word sets, with light stemming): no embedder
 *           |  is needed, and it is good enough for picking the closest
 *           |  few of a few hundred short sentences.
 *  Note     |  TODO(phase-5): embeddings through the gateway when an
 *           |  embedding model is configured (the column exists).
 * ------------------------------------------------------------------
 */

import type { Sql } from 'postgres';
import { type EntryMeta, entries as entriesOf, parseMemory } from './format';
import type { VectorStore } from './neighbours';
import { statusOf } from './states';

export interface IndexedEntry {
  path: string;
  key: string;
  text: string;
  section: string | null;
  superseded: boolean;
  confidence: number | null;
  src: string | null;
  at: string | null;
  supersededBy: string | null;
  /** M6: a person's own words (`by:you`). Capture only ever proposes changes to these. */
  byYou: boolean;
  /** M6: when a person last edited the wording (full ISO time), for "edited since this answer". */
  editedAt: string | null;
  /** M6: which of the entries sharing this key it is, in file order (0 unless two lines share one). */
  occurrence: number;
  commit: string;
  /** M10: the entry's whole trailer, so its state, label, links and dates can be read as of any day (states.ts statusOf). */
  meta?: EntryMeta;
}

export interface IndexedFile {
  path: string;
  title: string;
  commit: string;
  entries: IndexedEntry[];
}

export interface MemoryIndexSink {
  replace(file: IndexedFile): Promise<void>;
  remove(path: string): Promise<void>;
}

/** Files that explain a folder rather than hold memory. */
export const isGuideFile = (path: string) => /(^|\/)(README|_template)\.md$/i.test(path);

const STOP = new Set(
  'a an the and or but of to in on at for with by from as is are was were be been it its this that these those i you he she we they me my your our their not no do does did so than then there here when what which who how all any can will would should could just also into over about'.split(
    ' ',
  ),
);

function stem(word: string): string {
  let w = word;
  if (w.length > 3 && w.endsWith('s') && !w.endsWith('ss')) w = w.slice(0, -1);
  if (w.length > 5 && w.endsWith('ing')) return w.slice(0, -3);
  if (w.length > 4 && w.endsWith('ed')) return w.slice(0, -2);
  if (w.length > 4 && w.endsWith('e')) return w.slice(0, -1);
  return w;
}

export function words(text: string): Set<string> {
  return new Set(
    text
      .toLowerCase()
      .replace(/<!--[\s\S]*?-->/g, ' ')
      .replace(/[^\p{L}\p{N}\s]+/gu, ' ')
      .split(/\s+/)
      .filter((w) => w.length > 1 && !STOP.has(w))
      .map(stem),
  );
}

/** Cosine similarity of two word sets, in [0, 1]. */
export function similarity(a: string | Set<string>, b: string | Set<string>): number {
  const A = typeof a === 'string' ? words(a) : a;
  const B = typeof b === 'string' ? words(b) : b;
  if (!A.size || !B.size) return 0;
  let both = 0;
  for (const w of A) if (B.has(w)) both++;
  return both / Math.sqrt(A.size * B.size);
}

export function indexFile(path: string, content: string, commit: string): IndexedFile {
  const doc = parseMemory(content);
  const h1 = doc.blocks.find((b) => b.kind === 'raw' && b.heading?.level === 1);
  // A template's heading is a placeholder ({{notebook_title}}): name it for what it is.
  const template = /(^|\/)_template\.md$/.test(path) ? 'Template for new notebooks' : '';
  const title =
    template ||
    (h1?.kind === 'raw' && h1.heading?.title) ||
    (typeof doc.frontMatter.title === 'string' ? doc.frontMatter.title : '') ||
    path.replace(/\.md$/, '');
  const seen = new Map<string, number>();
  return {
    path,
    title,
    commit,
    entries: isGuideFile(path)
      ? []
      : entriesOf(doc, { includeSuperseded: true }).map((e) => {
          const occurrence = seen.get(e.key) ?? 0;
          seen.set(e.key, occurrence + 1);
          return {
            path,
            key: e.key,
            text: e.text,
            section: e.section,
            superseded: e.superseded,
            confidence: typeof e.meta.conf === 'number' ? e.meta.conf : null,
            src: typeof e.meta.src === 'string' ? e.meta.src : null,
            at: typeof e.meta.at === 'string' ? e.meta.at : null,
            supersededBy: typeof e.meta.superseded_by === 'string' ? e.meta.superseded_by : null,
            byYou: e.meta.by === 'you',
            editedAt: typeof e.meta.ed === 'string' ? e.meta.ed : null,
            occurrence,
            commit,
            meta: e.meta,
          };
        }),
  };
}

export interface IndexSource {
  list(): Promise<{ path: string; version: string }[]>;
  read(path: string): Promise<{ content: string; version: string }>;
}

export class MemoryIndex {
  private files = new Map<string, IndexedFile>();
  private turns: Promise<unknown> = Promise.resolve();

  constructor(
    private readonly source: IndexSource,
    private readonly sink?: MemoryIndexSink,
  ) {}

  /**
   * One re-read at a time, in the order they were asked for. Writers refresh after their commit,
   * and two of them overlap: if the earlier one's read finished last it would put older text back
   * over newer, and the index would stay behind the files until the next write to that file.
   */
  private inTurn<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.turns.then(fn, fn);
    this.turns = run.catch(() => undefined);
    return run;
  }

  rebuild(): Promise<void> {
    return this.inTurn(() => this.rebuildNow());
  }

  private async rebuildNow(): Promise<void> {
    const listed = await this.source.list();
    const next = new Map<string, IndexedFile>();
    for (const f of listed) {
      const { content } = await this.source.read(f.path);
      next.set(f.path, indexFile(f.path, content, f.version));
    }
    for (const gone of this.files.keys()) if (!next.has(gone)) await this.sink?.remove(gone);
    this.files = next;
    for (const f of next.values()) await this.sink?.replace(f);
  }

  /** Re-read one file after Core wrote it. */
  refresh(path: string): Promise<IndexedFile | undefined> {
    return this.inTurn(() => this.refreshNow(path));
  }

  private async refreshNow(path: string): Promise<IndexedFile | undefined> {
    const read = await this.source.read(path).catch(() => null);
    if (!read) {
      this.files.delete(path);
      await this.sink?.remove(path);
      return undefined;
    }
    const f = indexFile(path, read.content, read.version);
    this.files.set(path, f);
    await this.sink?.replace(f);
    return f;
  }

  file(path: string): IndexedFile | undefined {
    return this.files.get(path);
  }

  paths(): string[] {
    return [...this.files.keys()].sort();
  }

  /** Live (not superseded) entries, optionally under a path prefix. */
  live(prefix?: string): IndexedEntry[] {
    const out: IndexedEntry[] = [];
    for (const f of this.files.values())
      if (!prefix || f.path.startsWith(prefix)) out.push(...f.entries.filter((e) => !e.superseded));
    return out;
  }

  find(path: string, key: string): IndexedEntry | undefined {
    return this.files.get(path)?.entries.find((e) => e.key === key);
  }

  /**
   * The one entry in any file that carries this key, for following an entry that was moved.
   * Undefined when none does, or when two files do (a derived `h:` key is not unique across
   * files): a guess between them would show the wrong words.
   */
  findByKey(key: string): IndexedEntry | undefined {
    let hit: IndexedEntry | undefined;
    for (const f of this.files.values())
      for (const e of f.entries) {
        if (e.key !== key) continue;
        if (hit) return undefined;
        hit = e;
      }
    return hit;
  }

  /** Closest live entries to `query`, best first. */
  search(
    query: string,
    opts: { prefix?: string; path?: string; limit?: number; min?: number } = {},
  ): (IndexedEntry & { score: number })[] {
    const q = words(query);
    const pool = opts.path
      ? (this.files.get(opts.path)?.entries.filter((e) => !e.superseded) ?? [])
      : this.live(opts.prefix);
    return pool
      .map((e) => ({ ...e, score: similarity(q, e.text) }))
      .filter((e) => e.score > (opts.min ?? 0))
      .sort((a, b) => b.score - a.score)
      .slice(0, opts.limit ?? 10);
  }
}

/** Mirrors the index into core.memory_entries. */
export class PgMemoryIndexSink implements MemoryIndexSink {
  constructor(private readonly sql: Sql) {}

  async replace(file: IndexedFile): Promise<void> {
    await this.sql.begin(async (tx) => {
      // M7: an entry whose words did not change keeps its vector (and the model that made it).
      const old = await tx<{ text: string; vec: string | null; emb: string | null }[]>`
        select text, embedding::text as vec, meta->>'emb' as emb from core.memory_entries
        where path = ${file.path} and embedding is not null`;
      const kept = new Map(old.map((r) => [r.text, r]));
      await tx`delete from core.memory_entries where path = ${file.path}`;
      const notebook = null;
      for (const e of file.entries) {
        const had = kept.get(e.text);
        const meta = {
          section: e.section,
          conf: e.confidence,
          src: e.src,
          state: statusOf({ meta: e.meta, superseded: e.superseded }).state,
          ...(had?.emb && { emb: had.emb }),
        };
        await tx`
          insert into core.memory_entries
            (id, path, scope, notebook_id, entry_key, text, meta, embedding, commit_sha, valid_from, superseded_by)
          values (${`${file.path}#${e.key}`}, ${file.path}, ${scopeFor(file.path)}, ${notebook}, ${e.key}, ${e.text},
                  ${tx.json(meta)}, ${had?.vec ?? null}::vector, ${file.commit},
                  ${e.at && /^\d{4}-\d{2}-\d{2}/.test(e.at) ? e.at : null}, ${e.supersededBy})
          on conflict (path, entry_key) do nothing`;
      }
    });
  }

  async remove(path: string): Promise<void> {
    await this.sql`delete from core.memory_entries where path = ${path}`;
  }

  /** M7: vectors kept in core.memory_entries.embedding, read back only for the model that made them. */
  vectorStore(): VectorStore {
    return {
      load: async (texts, model) => {
        const rows = await this.sql<{ text: string; vec: string }[]>`
          select distinct on (text) text, embedding::text as vec from core.memory_entries
          where text = any(${texts}) and embedding is not null and meta->>'emb' = ${model}`;
        return new Map(rows.map((r) => [r.text, JSON.parse(r.vec) as number[]]));
      },
      save: async (model, items) => {
        for (const it of items)
          await this.sql`
            update core.memory_entries
            set embedding = ${JSON.stringify(it.vec)}::vector, meta = meta || ${this.sql.json({ emb: model })}
            where text = ${it.text}`;
      },
    };
  }

  /**
   * Entries by id (`path#key`), for a context pack. An id whose file the entry has left (it was
   * moved) is followed by its key when exactly one live entry carries it; the answer keeps the id
   * that was asked for. One that is gone, or ambiguous, is left out.
   */
  async byIds(ids: string[]): Promise<{ id: string; path: string; text: string }[]> {
    if (!ids.length) return [];
    const rows = [
      ...(await this.sql<{ id: string; path: string; text: string }[]>`
        select id, path, text from core.memory_entries where id = any(${ids})`),
    ];
    const found = new Set(rows.map((r) => r.id));
    const lost = ids.filter((i) => !found.has(i) && i.includes('#'));
    if (!lost.length) return rows;
    const keyOf = (id: string) => id.slice(id.indexOf('#') + 1);
    const live = await this.sql<{ path: string; entry_key: string; text: string }[]>`
      select path, entry_key, text from core.memory_entries
      where entry_key = any(${[...new Set(lost.map(keyOf))]}) and superseded_by is null`;
    for (const id of lost) {
      const hits = live.filter((r) => r.entry_key === keyOf(id));
      const only = hits.length === 1 ? hits[0] : undefined;
      if (only) rows.push({ id, path: only.path, text: only.text });
    }
    return rows;
  }
}

function scopeFor(path: string): string {
  if (path === 'AGENTS.md') return 'global';
  if (path === 'USER.md') return 'user';
  if (path.startsWith('PROJECTS/')) return 'notebook';
  if (path.startsWith('FAILURES/') || path.startsWith('STANDARDS/')) return 'retrieved';
  if (path.startsWith('MODELS/')) return 'model';
  if (path.startsWith('THREADS/')) return 'thread';
  if (path.startsWith('TASKS/')) return 'task';
  return 'other';
}
