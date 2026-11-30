/**
 * ------------------------------------------------------------------
 *  Title    |  Which versions of a source an answer quoted
 *  Ref      |  SR2 · docs/notebooks.md (Sources: versions) · docs/storage.md
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  A citation keeps pointing at the version it quoted. That
 *           |  version's text must outlive every clean-up: nothing may
 *           |  remove an earlier version while an answer cites it. This
 *           |  says which versions those are, and which answers cite
 *           |  them (Pro lists the answers a replaced source has made
 *           |  out of date).
 *  How      |  A citation_ref part carries `version` on answers written
 *           |  from SR2 on. Older ones carry it only inside their chunk
 *           |  id, `{source_id}:{version}:{ordinal}` (Knowledge builds
 *           |  it that way; source ids are `src_<hex>`, no colons), so
 *           |  the version is read from there. A summary citation
 *           |  (`ins_<source>_summary`) has none: it quotes whatever the
 *           |  summary was, and is checked by its hash alone.
 *  Note     |  citationsOf scans core.messages.parts, trashed threads
 *           |  and deleted messages included (Undo and Restore bring
 *           |  them back). It is for maintenance and for the Pro list,
 *           |  never a hot path. If it proves slow on a large history,
 *           |  index it then (a side table), not before.
 * ------------------------------------------------------------------
 */

import type { VersionsProtect } from '@nvx/contracts';
import type { Sql } from 'postgres';

/** The version inside a chunk id (`src_ab12:3:17` is 3); null for any other kind of id. */
export function versionOfChunkId(chunkId: string): number | null {
  const m = /^(src_[0-9a-f]+|[A-Za-z0-9_-]+):(\d+):\d+$/.exec(chunkId);
  const v = m ? Number(m[2]) : NaN;
  return Number.isInteger(v) && v > 0 ? v : null;
}

/** The version a citation quoted: its own field, else the one in its chunk id, else unknown. */
export function citedVersion(ref: { version?: number | null | undefined; chunk_id: string }): number | null {
  return ref.version != null && ref.version > 0 ? ref.version : versionOfChunkId(ref.chunk_id);
}

export interface CitedPassage {
  message_id: string;
  thread_id: string;
  source_id: string;
  /** Null for a summary citation, which has no version. */
  version: number | null;
  chunk_id: string;
  text_sha256: string | null;
  at: string;
}

interface Row {
  message_id: string;
  thread_id: string;
  source_id: string;
  chunk_id: string;
  version: string | null;
  text_sha256: string | null;
  at: Date | string;
}

/** Every citation in answers, of these sources (an empty list asks for none). */
export async function citationsOf(sql: Sql, sourceIds: readonly string[]): Promise<CitedPassage[]> {
  const ids = [...new Set(sourceIds)];
  if (!ids.length) return [];
  const rows = await sql<Row[]>`
    select m.id as message_id, m.thread_id, p->>'source_id' as source_id, p->>'chunk_id' as chunk_id,
           p->>'version' as version, p->>'text_sha256' as text_sha256, m.created_at as at
    from core.messages m
    cross join lateral jsonb_array_elements(m.parts) p
    where jsonb_typeof(m.parts) = 'array'
      and p->>'type' = 'citation_ref'
      and p->>'source_id' = any(${ids})`;
  return rows.map((r) => ({
    message_id: r.message_id,
    thread_id: r.thread_id,
    source_id: r.source_id,
    chunk_id: r.chunk_id,
    version: citedVersion({ version: r.version ? Number(r.version) : null, chunk_id: r.chunk_id }),
    text_sha256: r.text_sha256,
    at: new Date(r.at).toISOString(),
  }));
}

/** The versions that must not be removed, per source: every one an answer cites. */
export function protectOf(cited: readonly CitedPassage[]): VersionsProtect[] {
  const by = new Map<string, Set<number>>();
  for (const c of cited) {
    if (c.version === null) continue;
    const s = by.get(c.source_id) ?? new Set<number>();
    by.set(c.source_id, s);
    s.add(c.version);
  }
  return [...by].map(([source_id, versions]) => ({
    source_id,
    versions: [...versions].sort((a, b) => a - b),
  }));
}

/**
 * What to hand Knowledge's purge as `protect`. With no source ids, every source: a purge across all of
 * them (the byte budget) must know every cited version, not only some.
 */
export async function protectedVersions(sql: Sql, sourceIds?: readonly string[]): Promise<VersionsProtect[]> {
  if (sourceIds) return protectOf(await citationsOf(sql, sourceIds));
  const rows = await sql<{ source_id: string }[]>`
    select distinct p->>'source_id' as source_id
    from core.messages m
    cross join lateral jsonb_array_elements(m.parts) p
    where jsonb_typeof(m.parts) = 'array' and p->>'type' = 'citation_ref'`;
  return protectOf(
    await citationsOf(
      sql,
      rows.map((r) => r.source_id),
    ),
  );
}

/**
 * The answers that cited a source (Pro: "earlier answers that cited passages which have since
 * changed"). `before`: only citations of a version older than this one.
 */
export async function citingAnswers(
  sql: Sql,
  sourceId: string,
  opts: { before?: number } = {},
): Promise<CitedPassage[]> {
  const all = await citationsOf(sql, [sourceId]);
  const before = opts.before;
  return before === undefined ? all : all.filter((c) => c.version !== null && c.version < before);
}
