/**
 * ------------------------------------------------------------------
 *  Title    |  Wiring: the context compiler and its receipts (M11)
 *  Ref      |  M11 · spec M11
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  What main.ts calls to put the context compiler into the
 *           |  conductor and its receipt route on the API, and the
 *           |  Why line's evidence reader, which lived inline in
 *           |  main.ts and moved here unchanged so main.ts stays
 *           |  small.
 *  How      |  `wireM11` takes what main.ts already holds (the
 *           |  database, the thread repository, the handover
 *           |  service, the memory config) and returns the compiler
 *           |  for ConductorDeps.context and the routes to mount.
 * ------------------------------------------------------------------
 */

import type { Hono } from 'hono';
import type { Sql } from 'postgres';
import type { AppEnv } from '../app';
import { knowledgeRetriever, type RetrievalLimits } from '../conductor/retrieval';
import { contextRoutes } from '../context-compiler/routes';
import { searchTestRoutes } from '../context-compiler/search-test';
import { ContextCompiler, type ContextCompilerDeps } from '../context-compiler/service';
import { PgReceiptStore } from '../context-compiler/store';
import type { TrustRouteDeps } from '../factcheck/routes';
import type { ModelRegistry } from '../gateway/registry';
import type { KnowledgeClient } from '../knowledge/client';
import type { MemoryIndex } from '../memory/index';
import { DEFAULT_MEMORY_CONFIG, type MemoryConfig } from '../memory/service';
import { injectable, statusOf } from '../memory/states';
import type { NotebookRepo } from '../notebooks/repo';
import type { SignalService } from '../signals/service';
import type { HandoverService } from '../taskstate/handover';
import type { ThreadRepo } from '../threads/repo';

/** The most notes a receipt names as left out for their state in one read. */
const MAX_SKIPPED = 60;

/**
 * Notes in these files that the memory service never offers because of what they are: out of date (stale),
 * taken back (refuted) or replaced (superseded). The service filters them before packing, so the compiler
 * never sees them; this names them for the receipt, by the same rule (states.ts).
 */
export function skippedNotes(
  index: Pick<MemoryIndex, 'file'>,
  now: () => Date = () => new Date(),
): NonNullable<ContextCompilerDeps['skipped']> {
  return (paths) => {
    const at = now();
    const out: ReturnType<NonNullable<ContextCompilerDeps['skipped']>> = [];
    for (const path of paths)
      for (const e of index.file(path)?.entries ?? []) {
        const s = statusOf(e, at);
        if (!e.superseded && injectable(s)) continue;
        out.push({
          path,
          key: e.key,
          state: e.superseded ? 'superseded' : s.effective === 'refuted' ? 'refuted' : 'stale',
        });
        if (out.length >= MAX_SKIPPED) return out;
      }
    return out;
  };
}

/** What Test search needs that main.ts holds: the Knowledge client, notebooks, the models and the limits. */
interface SearchTestWiring {
  kn: KnowledgeClient;
  notebooks: Pick<NotebookRepo, 'get'>;
  registry: Pick<ModelRegistry, 'chain'>;
  limits: RetrievalLimits;
}

export function wireM11(d: {
  sql: Sql;
  owner: { workspaceId: string };
  threads: Pick<ThreadRepo, 'getMessage' | 'getThread'>;
  handoverSvc: Pick<HandoverService, 'holdsTools'>;
  memory?: MemoryConfig | null | undefined;
  index: Pick<MemoryIndex, 'file'>;
  /** CC5: the first answer of a thread started from a handoff pack reads its memory in the handoff mode too. */
  packFirstTurn?: (threadId: string, headId: string | null) => Promise<boolean>;
  /** RX1: the retrieval planner across every store (wiring/rx1.ts). Absent: the sources are searched alone. */
  cross?: ContextCompilerDeps['cross'];
}): {
  compiler: ContextCompiler;
  routes: Hono<AppEnv>[];
  searchTest: (s: SearchTestWiring) => Hono<AppEnv>[];
} {
  const compiler = new ContextCompiler({
    store: new PgReceiptStore(d.sql),
    types: (d.memory ?? DEFAULT_MEMORY_CONFIG).types,
    // A critical handover waiting on this turn: the compiler's handoff mode.
    handoff: async (q) =>
      (await d.handoverSvc.holdsTools(q.threadId, q.headId, q.runId)) ||
      ((await d.packFirstTurn?.(q.threadId, q.headId).catch(() => false)) ?? false),
    skipped: skippedNotes(d.index),
    ...(d.cross && { cross: d.cross }),
  });
  return {
    compiler,
    routes: [contextRoutes({ workspaceId: d.owner.workspaceId, repo: d.threads, compiler })],
    /** SR3: Test search, at the end of the routes (it needs the Knowledge client, which main.ts holds). */
    searchTest: (s: SearchTestWiring): Hono<AppEnv>[] => [
      searchTestRoutes({
        workspaceId: d.owner.workspaceId,
        notebookOf: (id) => s.notebooks.get(id),
        retriever: knowledgeRetriever(s.kn, s.limits),
        limits: s.limits,
        windowOf: () => {
          try {
            return s.registry.chain('chat.default', null)[0]?.context_window ?? null;
          } catch {
            // No model is set up: the panel then tries a typical window.
            return null;
          }
        },
      }),
    ],
  };
}

/** IL1a: the Why line from the model's record. A model you chose says so; your choice always wins. */
export function whyEvidence(
  signalLayer: Pick<SignalService, 'load' | 'evidence'>,
  threads: Pick<ThreadRepo, 'getThread'>,
): NonNullable<TrustRouteDeps['evidence']> {
  return async (m) => {
    if (!m.model_id) return null;
    await signalLayer.load();
    const t = await threads.getThread(m.thread_id);
    return signalLayer.evidence({
      modelId: m.model_id,
      task: 'chat.default',
      notebookId: t?.notebook_id ?? null,
      traceId: m.trace_id,
      chosen: !!m.requested_model_id && m.requested_model_id === m.model_id,
    });
  };
}
