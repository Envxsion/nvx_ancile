/**
 * ------------------------------------------------------------------
 *  Title    |  Sample-data seeder: taking the sample data out
 *  Ref      |  LF1 · moved out of seed.ts unchanged
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Remove exactly what an earlier seeding made: its
 *           |  threads, sources, notes, grants, notifications,
 *           |  decisions and memory lines, and nothing the person
 *           |  added.
 *  How      |  Reads the manifest and the SEED ids, deletes inside one
 *           |  transaction where it can, and takes the seeded lines out
 *           |  of memory files through the memory routes.
 *  Note     |  A notebook with the person’s own threads or notes in it
 *           |  is kept.
 * ------------------------------------------------------------------
 */

import { api, log, MANIFEST_KEY, sql } from './seed-env';
import type { Manifest } from './seed-world';

export async function reset(): Promise<void> {
  const rows = await sql<{ value: Manifest }[]>`select value from core.settings where key = ${MANIFEST_KEY}`;
  const manifest = rows[0]?.value;
  const threadIds = [
    ...new Set([
      ...(manifest?.threads ?? []),
      ...(await sql<{ id: string }[]>`select id from core.threads where id like 'thr\\_SEED%'`).map(
        (r) => r.id,
      ),
    ]),
  ];
  if (!manifest && threadIds.length === 0) {
    const nb = await sql`select 1 from core.notebooks where id like 'nbk\\_SEED%' limit 1`;
    if (nb.length === 0) return;
  }
  console.log('Removing the sample data');

  if (threadIds.length) {
    const runIds = (
      await sql<{ id: string }[]>`select id from core.runs where thread_id = any(${threadIds})`
    ).map((r) => r.id);
    const msgIds = (
      await sql<{ id: string }[]>`select id from core.messages where thread_id = any(${threadIds})`
    ).map((r) => r.id);
    const fcRuns = (
      await sql<
        { run_id: string | null }[]
      >`select run_id from core.factchecks where message_id = any(${msgIds})`
    )
      .map((r) => r.run_id)
      .filter((x): x is string => !!x);
    const allRuns = [...runIds, ...fcRuns];
    await sql.begin(async (tx) => {
      await tx`delete from core.claims where factcheck_id in (select id from core.factchecks where message_id = any(${msgIds}))`;
      await tx`delete from core.factchecks where message_id = any(${msgIds})`;
      await tx`delete from core.summaries where thread_id = any(${threadIds})`;
      await tx`delete from core.branches where thread_id = any(${threadIds})`;
      await tx`delete from core.drafts where thread_id = any(${threadIds})`;
      await tx`delete from core.approvals where run_id = any(${allRuns})`;
      await tx`delete from core.run_events where run_id = any(${allRuns})`;
      await tx`delete from core.run_steps where run_id = any(${allRuns})`;
      // A sample thread that has been used gains rows elsewhere (its prompt epochs, engine
      // sessions, fact-check extractions, and tables added later). Every row that points at one
      // of these threads, messages or runs without cascading goes too, read from the database's
      // own foreign keys so a new table cannot break the reset again.
      const ids: Record<string, string[]> = {
        'core.threads': threadIds,
        'core.messages': msgIds,
        'core.runs': allRuns,
      };
      const blockers = await tx<{ schema: string; tbl: string; col: string; target: string }[]>`
        select n.nspname as schema, r.relname as tbl, a.attname as col, fn.nspname || '.' || f.relname as target
        from pg_constraint c
        join pg_class r on r.oid = c.conrelid
        join pg_namespace n on n.oid = r.relnamespace
        join pg_class f on f.oid = c.confrelid
        join pg_namespace fn on fn.oid = f.relnamespace
        join pg_attribute a on a.attrelid = c.conrelid and a.attnum = c.conkey[1]
        where c.contype = 'f' and array_length(c.conkey, 1) = 1 and c.confdeltype in ('a', 'r')
          and c.confrelid in ('core.threads'::regclass, 'core.messages'::regclass, 'core.runs'::regclass)
          and c.conrelid not in ('core.threads'::regclass, 'core.messages'::regclass, 'core.runs'::regclass)`;
      for (const b of blockers) {
        const list = ids[b.target] ?? [];
        if (list.length)
          await tx`delete from ${tx(`${b.schema}.${b.tbl}`)} where ${tx(b.col)} = any(${list})`;
      }
      await tx`update core.threads set root_message_id = null, active_head_id = null where id = any(${threadIds})`;
      await tx`delete from core.messages where thread_id = any(${threadIds})`;
      await tx`delete from core.runs where id = any(${allRuns})`;
      await tx`delete from core.threads where id = any(${threadIds})`;
    });
    log(`${threadIds.length} threads`);
  }

  for (const id of manifest?.sources ?? []) await api('DELETE', `/sources/${id}`).catch(() => undefined);
  if (manifest?.sources.length) log(`${manifest.sources.length} sources`);

  await sql`delete from core.notes where id like 'not\\_SEED%'`;
  // A notebook goes only if nothing of yours was added to it.
  const kept = await sql<{ id: string; title: string }[]>`
    select n.id, n.title from core.notebooks n
    where n.id like 'nbk\\_SEED%'
      and (exists (select 1 from core.threads t where t.notebook_id = n.id)
        or exists (select 1 from core.notes x where x.notebook_id = n.id))`;
  await sql`
    delete from core.notebooks n where n.id like 'nbk\\_SEED%'
      and not exists (select 1 from core.threads t where t.notebook_id = n.id)
      and not exists (select 1 from core.notes x where x.notebook_id = n.id)`;
  for (const k of kept) log(`kept the notebook "${k.title}": it has your own threads or notes in it`);

  await sql`delete from core.grants where id like 'gnt\\_SEED%'`;
  await sql`delete from core.notifications where id like 'ntf\\_SEED%'`;
  await sql`delete from core.memory_proposals where id like 'mpr\\_SEED%'`;
  // The decision log is append-only for the application; the sample rows are
  // the one exception, removed with the trigger paused inside one transaction.
  await sql
    .begin(async (tx) => {
      await tx`alter table core.decisions disable trigger decisions_append_only`;
      await tx`delete from core.decisions where id like 'dec\\_SEED%'`;
      await tx`alter table core.decisions enable trigger decisions_append_only`;
    })
    .catch((err) => log(`left the sample decisions in the log (${(err as Error).message})`));

  // Memory: take out the seeded entries, leave everything else exactly as it is.
  const files = await api<{ items: { path: string; version: string }[] }>('GET', '/memory/files').catch(
    () => ({
      items: [],
    }),
  );
  let cleaned = 0;
  for (const f of files.items) {
    const file = await api<{ content: string; version: string }>('GET', `/memory/files/${f.path}`);
    // Drop each seeded line, and the blank line seeding put beside it.
    const lines = file.content.split('\n');
    const out: string[] = [];
    for (let i = 0; i < lines.length; i++) {
      if (!/<!--[^>]*\bseed:1\b[^>]*-->/.test(lines[i] as string)) {
        out.push(lines[i] as string);
        continue;
      }
      if (out.at(-1)?.trim() === '' && lines[i + 1]?.trim() === '') i++;
    }
    const next = out.join('\n');
    if (next === file.content) continue;
    // A file seeding created holds nothing but headings once its entries go: remove it.
    const kept =
      f.path === 'AGENTS.md' || f.path === 'USER.md' || /(^|\/)(README|_template)\.md$/i.test(f.path);
    const body = next.replace(/^---\n[\s\S]*?\n---\n/, '');
    if (!kept && body.split('\n').every((l) => !l.trim() || /^#{1,6}\s/.test(l))) {
      await api('DELETE', `/memory/files/${f.path}`);
      cleaned++;
      continue;
    }
    await api('PUT', `/memory/files/${f.path}`, {
      content: next,
      base_sha: file.version,
      message: 'remove sample entries',
    });
    cleaned++;
  }
  if (cleaned) log(`sample entries out of ${cleaned} memory files`);

  await sql`delete from core.settings where key = ${MANIFEST_KEY}`;
}
