/**
 * ------------------------------------------------------------------
 *  Title    |  Sample-data seeder
 *  Ref      |  scripts/seed.mjs (entry), scripts/seed/world.mjs (data)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Turn the world in scripts/seed/world.mjs into real rows:
 *           |  notebooks and genuinely ingested sources, threads with
 *           |  edited and regenerated branches, citations that point
 *           |  at real chunks, fact-checks scored with Core's own
 *           |  formula, memory committed through the memory routes, a
 *           |  merge made by the merge route, and one approval that is
 *           |  really waiting.
 *  How      |  Core's HTTP API wherever a route exists (sources, search,
 *           |  memory, merge, approvals); SQL for history no route can
 *           |  write (backdated, finished turns with chosen models).
 *           |  Everything this creates carries "SEED" in its id or is
 *           |  listed in core.settings['seed.manifest'], and --reset
 *           |  removes exactly that.
 *  Note     |  Re-running resets first, so dates stay fresh and nothing
 *           |  is doubled.
 * ------------------------------------------------------------------
 */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { ClaimEvidence, Part, RetrievalTrace, SearchHit, SearchResponse } from '@nvx/contracts';
import {
  type CheckedClaim,
  type ClaimOutcome,
  countVerdicts,
  isSealed,
  messageScore,
  scoreOutcome,
  toStored,
} from '../src/factcheck/pipeline';

import {
  api,
  log,
  NAMES,
  PRICE,
  ROOT,
  SCORE_CFG,
  saveManifest,
  sid,
  sleep,
  sql,
  tokens,
  traceId,
  when,
  world,
} from './seed-env';
import { seedMemory, stampMemoryPacks } from './seed-memory';
import { reset } from './seed-reset';
import { seedApproval, seedMerge, seedRest } from './seed-rest';
import type { Cite, Ctx, SeedMessage, SeedThread } from './seed-world';

/* ---- Seed --------------------------------------------------------------------------- */

async function search(ctx: Ctx, notebookId: string, sourceId: string, query: string): Promise<SearchHit[]> {
  const key = `${sourceId}|${query}`;
  const cached = ctx.searchCache.get(key);
  if (cached) return cached;
  const res = await api<SearchResponse>('POST', '/search', {
    query,
    notebook_id: notebookId,
    source_ids: [sourceId],
    k: 4,
  });
  ctx.searchCache.set(key, res.hits);
  if (res.hits.length === 0) throw new Error(`no passage found for "${query}"`);
  return res.hits;
}

/** The sentence of a passage that best matches the query, with its offset in the source. */
function bestQuote(hit: SearchHit, query: string): { quote: string; start: number; end: number } {
  const words = new Set(query.toLowerCase().match(/[a-z0-9£%.,]+/g) ?? []);
  let best = { quote: hit.text, start: hit.char_start, end: hit.char_end, score: -1 };
  const re = /[^.!?\n]+[.!?]?/g;
  for (let m = re.exec(hit.text); m; m = re.exec(hit.text)) {
    const s = m[0];
    const trimmed = s.trim();
    if (trimmed.length < 12) continue;
    const score = (trimmed.toLowerCase().match(/[a-z0-9£%.,]+/g) ?? []).filter((w) => words.has(w)).length;
    if (score > best.score) {
      const lead = s.indexOf(trimmed);
      const start = hit.char_start + m.index + lead;
      best = { quote: trimmed, start, end: start + trimmed.length, score };
    }
  }
  return { quote: best.quote, start: best.start, end: best.end };
}

async function seedNotebooks(ctx: Ctx): Promise<void> {
  console.log('Notebooks and sources');
  for (const nb of world.NOTEBOOKS) {
    const id = sid('nbk');
    const taken =
      await sql`select 1 from core.notebooks where workspace_id = ${ctx.workspaceId} and slug = ${nb.slug}`;
    const slug = taken.length ? `${nb.slug}-sample` : nb.slug;
    const created = when(nb.daysAgo, 9);
    await sql`
      insert into core.notebooks (id, workspace_id, title, slug, description, color, memory_path, settings,
        pinned_at, last_opened_at, created_at, updated_at)
      values (${id}, ${ctx.workspaceId}, ${nb.title}, ${slug}, ${nb.description}, ${nb.color}, ${`notebooks/${slug}`},
        ${sql.json({ seed: true, ...(nb.grounded && { grounded: true }) })},
        ${nb.pinned ? created : null}, ${when(0, 7)}, ${created}, ${created})`;
    const sources = new Map<string, { id: string; title: string }>();
    for (const s of nb.sources) {
      const path = join(ROOT, 'scripts', 'seed', 'sources', s.file);
      let created: { id: string; title: string };
      if (s.upload) {
        const form = new FormData();
        form.set('file', new Blob([readFileSync(path)], { type: s.upload }), s.file);
        form.set('notebook_id', id);
        form.set('title', s.title);
        created = await api('POST', '/sources', form);
      } else {
        created = await api('POST', '/sources', {
          kind: 'text',
          notebook_id: id,
          title: s.title,
          text: readFileSync(path, 'utf8'),
        });
      }
      sources.set(s.key, { id: created.id, title: s.title });
      ctx.manifest.sources.push(created.id);
    }
    ctx.notebooks.set(nb.key, { id, slug, sources });
    log(`${nb.title}: ${nb.sources.length} sources`);
  }
  await saveManifest(ctx);

  // Wait until every source has been read, chunked and indexed.
  const deadline = Date.now() + 4 * 60_000;
  for (const [key, nb] of ctx.notebooks) {
    for (;;) {
      const list = await api<{ items: { id: string; status: string; title: string }[] }>(
        'GET',
        `/notebooks/${nb.id}/sources`,
      );
      const waiting = list.items.filter((s) => s.status !== 'ready' && s.status !== 'failed');
      const failed = list.items.filter((s) => s.status === 'failed');
      if (failed.length)
        throw new Error(`source failed to ingest in ${key}: ${failed.map((f) => f.title).join(', ')}`);
      if (waiting.length === 0) break;
      if (Date.now() > deadline) throw new Error(`sources still being read after 4 minutes in ${key}`);
      await sleep(1500);
    }
  }
  // Sources arrived with their notebook, a day or two after it was made.
  for (const def of world.NOTEBOOKS) {
    const nb = ctx.notebooks.get(def.key);
    const ids = [...(nb?.sources.values() ?? [])].map((s) => s.id);
    const added = when(Math.max(0, def.daysAgo - 1), 10);
    await sql`update knowledge.sources set created_at = ${added}, updated_at = ${added}, fetched_at = ${added}
      where id = any(${ids})`.catch(() => undefined);
  }
  log('every source is read and searchable');
}

function partsFor(m: SeedMessage, text: string, citeParts: Part[]): Part[] {
  const parts: Part[] = [];
  for (const [i, t] of (m.tools ?? []).entries()) {
    const callId = `call_seed_${m.k}_${i}`;
    parts.push({ type: 'tool_call', call_id: callId, tool: t.tool, args: t.args });
    parts.push({ type: 'tool_result', call_id: callId, ok: t.ok, result: t.result });
  }
  parts.push({ type: 'text', text });
  return [...parts, ...citeParts];
}

async function seedThread(ctx: Ctx, t: SeedThread): Promise<void> {
  const id = sid('thr');
  const nb = t.notebook ? ctx.notebooks.get(t.notebook) : undefined;
  const msgs = new Map<string, string>();
  const texts = new Map<string, string>();
  for (const m of t.messages) msgs.set(m.k, sid('msg'));
  const start = when(t.daysAgo, t.hour);
  const at = (minutes: number) => new Date(start.getTime() + minutes * 60_000);
  const last = Math.max(...t.messages.map((m) => m.at));

  await sql`
    insert into core.threads (id, workspace_id, notebook_id, title, title_source, root_message_id, active_head_id,
      settings, pinned_at, archived_at, created_at, updated_at)
    values (${id}, ${ctx.workspaceId}, ${nb?.id ?? null}, ${t.title}, 'user', null, null, ${sql.json({})},
      ${t.pinned ? at(last) : null}, ${t.archived ? at(last + 60) : null}, ${start}, ${at(last)})`;
  ctx.manifest.threads.push(id);

  const summaryId = t.compaction ? sid('sum') : null;
  for (const m of t.messages) {
    const msgId = msgs.get(m.k) as string;
    const parentId = m.p ? (msgs.get(m.p) as string) : null;
    let provenance: Record<string, unknown> = {};
    const citeParts: Part[] = [];

    if (m.role === 'assistant') {
      const model = m.model ?? 'sonnet';
      const answered = world.MODELS[model];
      const requested = m.fallback ? world.MODELS[m.fallback.from] : answered;
      provenance = {
        chain: m.fallback ? [requested, answered] : [answered],
        attempts: m.fallback
          ? [{ model: requested, reason: m.fallback.reason, detail: m.fallback.detail }]
          : [],
        model_name: NAMES[model],
      };
      if (m.cites && Object.keys(m.cites).length && nb) {
        const hits: RetrievalTrace['hits'] = [];
        const used = new Set<string>();
        let firstExtra: SearchHit | undefined;
        const markers = Object.keys(m.cites)
          .map(Number)
          .sort((a, b) => a - b);
        for (const n of markers) {
          const [sourceKey, query] = m.cites[String(n)] as Cite;
          const src = nb.sources.get(sourceKey);
          if (!src) throw new Error(`${t.key}/${m.k}: unknown source ${sourceKey}`);
          const found = await search(ctx, nb.id, src.id, query);
          const hit = found[0] as SearchHit;
          firstExtra ??= found.find((h) => h.chunk_id !== hit.chunk_id);
          used.add(hit.chunk_id);
          hits.push({
            marker: n,
            kind: hit.kind,
            chunk_id: hit.chunk_id,
            source_id: hit.source_id,
            source_title: src.title,
            page: hit.page,
            score: hit.score,
            rerank_score: hit.rerank_score,
            ranks: hit.ranks,
            cited: true,
          });
          citeParts.push({
            type: 'citation_ref',
            marker: n,
            chunk_id: hit.chunk_id,
            source_id: hit.source_id,
            char_start: hit.char_start,
            char_end: hit.char_end,
            quote: hit.text.slice(0, 600),
          });
        }
        // Retrieval always finds a little more than the answer uses.
        if (firstExtra && !used.has(firstExtra.chunk_id)) {
          hits.push({
            marker: markers.length + 1,
            kind: firstExtra.kind,
            chunk_id: firstExtra.chunk_id,
            source_id: firstExtra.source_id,
            source_title: firstExtra.source_title,
            page: firstExtra.page,
            score: firstExtra.score,
            rerank_score: firstExtra.rerank_score,
            ranks: firstExtra.ranks,
            cited: false,
          });
        }
        const question = t.messages.find((x) => x.k === m.p)?.text ?? '';
        provenance.retrieval = {
          query: question.slice(0, 400),
          notebook_id: nb.id,
          mode: 'hybrid',
          embedder: 'local/bge-small-en-v1.5',
          ms: 120 + Math.floor(Math.random() * 180),
          hits,
          invalid_markers: 0,
          grounded: true,
        } satisfies RetrievalTrace;
      }
      if (m.compacted && t.compaction && summaryId) {
        provenance.compaction = {
          summary_id: summaryId,
          upto_message_id: msgs.get(t.compaction.upto),
          tokens_before: t.compaction.tokensBefore,
          tokens_after: t.compaction.tokensAfter,
        };
      }
    }

    texts.set(m.k, m.text);
    const parts = m.role === 'assistant' ? partsFor(m, m.text, citeParts) : [{ type: 'text', text: m.text }];
    const model = m.model ?? 'sonnet';
    // Every turn sees the path before it: count it for a believable input size.
    const usage =
      m.role === 'assistant'
        ? (() => {
            const input =
              700 +
              tokens(
                t.messages
                  .filter((x) => x.at <= m.at)
                  .map((x) => x.text)
                  .join(''),
              );
            const output = tokens(m.text);
            const [pin, pout] = PRICE[model];
            return {
              input_tokens: input,
              output_tokens: output,
              cached_tokens: m.at > 2 ? Math.floor(input * 0.6) : 0,
              cost_usd: Number(((input * pin + output * pout) / 1e6).toFixed(5)),
            };
          })()
        : null;

    await sql`
      insert into core.messages (id, thread_id, parent_id, role, parts, model_id, requested_model_id, status,
        edit_of_id, provenance, usage, run_id, trace_id, created_at)
      values (${msgId}, ${id}, ${parentId}, ${m.role}, ${sql.json(parts as never)},
        ${m.role === 'assistant' ? world.MODELS[model] : null},
        ${m.role === 'assistant' ? (m.fallback ? world.MODELS[m.fallback.from] : world.MODELS[model]) : null},
        'complete', ${m.editOf ? (msgs.get(m.editOf) ?? null) : null}, ${sql.json(provenance as never)},
        ${usage ? sql.json(usage) : null}, null, ${traceId()}, ${at(m.at)})`;
  }

  const root = msgs.get(t.messages[0]?.k ?? '') ?? null;
  await sql`update core.threads set root_message_id = ${root}, active_head_id = ${msgs.get(t.head) ?? null} where id = ${id}`;

  for (const b of t.branches ?? []) {
    const head = t.messages.find((m) => m.k === b.head);
    await sql`
      insert into core.branches (id, thread_id, head_message_id, fork_message_id, name, color, created_by, created_at)
      values (${sid('brn')}, ${id}, ${msgs.get(b.head) as string}, ${msgs.get(b.fork) as string}, ${b.name},
        ${b.color}, 'user', ${at((head?.at ?? 0) + 1)})`;
  }

  if (t.compaction && summaryId) {
    const upto = t.messages.find((m) => m.k === t.compaction?.upto);
    await sql`
      insert into core.summaries (id, thread_id, upto_message_id, kind, content, tokens, model_id, created_at)
      values (${summaryId}, ${id}, ${msgs.get(t.compaction.upto) as string}, 'compaction', ${t.compaction.summary},
        ${tokens(t.compaction.summary)}, ${world.MODELS.haiku}, ${at((upto?.at ?? 0) + 15)})`;
  }

  if (t.draft) {
    await sql`
      insert into core.drafts (thread_id, parent_id, user_id, content, updated_at)
      values (${id}, ${msgs.get(t.head) as string}, ${ctx.userId}, ${sql.json({ text: t.draft })}, ${at(last + 30)})
      on conflict (thread_id, parent_id, user_id) do update set content = excluded.content`;
  }

  ctx.threads.set(t.key, { id, msgs, texts });
  for (const f of t.factchecks ?? []) await seedFactcheck(ctx, t, f, nb?.id ?? null, at);
  const forks = new Set(t.messages.map((m) => m.p)).size < t.messages.length ? ' (branching)' : '';
  log(`${t.title}${forks}`);
}

async function seedFactcheck(
  ctx: Ctx,
  t: SeedThread,
  f: NonNullable<SeedThread['factchecks']>[number],
  notebookId: string | null,
  at: (m: number) => Date,
): Promise<void> {
  const th = ctx.threads.get(t.key);
  const nb = t.notebook ? ctx.notebooks.get(t.notebook) : undefined;
  if (!th || !nb || !notebookId) throw new Error(`fact-check in ${t.key} needs a notebook`);
  const messageId = th.msgs.get(f.message) as string;
  const answer = th.texts.get(f.message) as string;
  const checked: CheckedClaim[] = [];
  for (const c of f.claims) {
    const start = answer.indexOf(c.text);
    if (start < 0) throw new Error(`${t.key}/${f.message}: claim not found in the answer: "${c.text}"`);
    const evidence: ClaimEvidence[] = [];
    for (const [sourceKey, query, stance, score] of c.evidence) {
      const src = nb.sources.get(sourceKey);
      if (!src) throw new Error(`unknown source ${sourceKey}`);
      const hit = (await search(ctx, notebookId, src.id, query))[0] as SearchHit;
      const q = bestQuote(hit, query);
      evidence.push({
        kind: 'chunk',
        ref: hit.chunk_id,
        source_id: hit.source_id,
        source_title: src.title,
        page: hit.page,
        char_start: q.start,
        char_end: q.end,
        quote: q.quote,
        stance,
        score,
      });
    }
    const outcome: ClaimOutcome = {
      claim: {
        text: c.text,
        charStart: start,
        charEnd: start + c.text.length,
        importance: c.importance,
        checkable: true,
      },
      evidence,
      coverage: c.verdict === 'supported' ? 0.92 : c.verdict === 'contradicted' ? 0.85 : 0.35,
      verdict: c.verdict,
      rationale: c.rationale,
    };
    checked.push(scoreOutcome(outcome, SCORE_CFG));
  }
  const stored = checked.map((c) => toStored(c, sid('clm')));
  const counts = countVerdicts(stored);
  const confidence = messageScore(checked);
  const sealed = isSealed(counts);
  const fcId = sid('fck');
  const msg = t.messages.find((m) => m.k === f.message);
  const doneAt = at((msg?.at ?? 0) + 2);
  await sql.begin(async (tx) => {
    await tx`
      insert into core.factchecks (id, message_id, status, confidence, verifier_model_id, run_id, scope, created_at, finished_at)
      values (${fcId}, ${messageId}, 'done', ${confidence}, ${world.MODELS[f.verifier]}, null,
        ${tx.json({ notebook_id: notebookId, web: false })}, ${doneAt}, ${doneAt})`;
    for (const [seq, c] of stored.entries()) {
      await tx`
        insert into core.claims (id, factcheck_id, seq, text, char_start, char_end, importance, verdict, confidence,
          support, agreement, retrieval, evidence, rationale)
        values (${c.id}, ${fcId}, ${seq}, ${c.text}, ${c.char_start}, ${c.char_end}, ${c.importance}, ${c.verdict},
          ${c.confidence}, ${c.support}, ${c.agreement}, ${c.retrieval}, ${tx.json(c.evidence as never)}, ${c.rationale})`;
    }
    await tx`
      update core.messages set provenance = provenance || ${tx.json({
        factcheck: { id: fcId, status: 'done', confidence, sealed },
      })}
      where id = ${messageId}`;
  });
  const verdicts = stored.map((c) => c.verdict).join(', ');
  const expected = f.claims
    .map((c) =>
      c.verdict === 'supported' ? 'verified' : c.verdict === 'contradicted' ? 'contradicted' : 'unverified',
    )
    .join(', ');
  if (verdicts !== expected)
    console.warn(`  ! ${t.key}/${f.message}: scored ${verdicts}, expected ${expected}`);
}

/* ---- Main ------------------------------------------------------------------------------- */

async function main(): Promise<void> {
  const args = new Set(process.argv.slice(2));
  await api('GET', '/system/health').catch(() => {
    throw new Error('Core is not answering. Start the stack with `pnpm start`, then run `pnpm seed` again.');
  });
  await reset();
  if (args.has('--reset')) {
    console.log('Done. Your own data was left as it was.');
    return;
  }

  const owner = await sql<{ user_id: string; workspace_id: string }[]>`
    select user_id, workspace_id from core.members where role = 'owner' order by workspace_id limit 1`;
  if (!owner[0]) throw new Error('No workspace yet. Start Core once with `pnpm start`, then seed.');
  const ctx: Ctx = {
    userId: owner[0].user_id,
    workspaceId: owner[0].workspace_id,
    notebooks: new Map(),
    threads: new Map(),
    manifest: {
      version: 1,
      seeded_at: new Date().toISOString(),
      sources: [],
      threads: [],
      memory_created: [],
    },
    searchCache: new Map(),
  };
  await saveManifest(ctx);

  await seedNotebooks(ctx);
  console.log('Threads');
  for (const t of world.THREADS) await seedThread(ctx, t);
  await saveManifest(ctx);
  await seedMemory(ctx);
  await stampMemoryPacks(ctx);
  await seedRest(ctx);
  await seedMerge(ctx);
  await seedApproval(ctx);
  // Notebooks sort by when they were last touched: the latest thread in each.
  await sql`
    update core.notebooks n set updated_at = coalesce(
      (select max(t.updated_at) from core.threads t where t.notebook_id = n.id), n.updated_at)
    where n.id like 'nbk\\_SEED%'`;
  await saveManifest(ctx);
  console.log('\nDone. Open the Cockpit and look around; `pnpm seed --reset` takes it all out again.');
}

try {
  await main();
} catch (err) {
  console.error(`\nSeeding stopped: ${(err as Error).message}`);
  process.exitCode = 1;
} finally {
  await sql.end({ timeout: 5 });
}
