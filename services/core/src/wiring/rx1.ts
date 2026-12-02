/**
 * ------------------------------------------------------------------
 *  Title    |  Wiring: the retrieval planner across every store (RX1)
 *  Ref      |  RX1 · docs/specs/0.2.0/RX1-retrieval.md · wiring/m11.ts
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Build the planner, the four stores that exist once
 *           |  (memory, other threads, skills, what has been learned)
 *           |  and the reader's privacy checks from what main.ts
 *           |  already holds, and hand the context compiler the one
 *           |  object it asks "what bears on this question" of.
 *  How      |  The planner runs the prompt `retrieval.plan` on a
 *           |  model on this computer only (the question never goes
 *           |  to a hosted model to be planned); with none it says so
 *           |  and every store is asked. The fusion embeds through
 *           |  Knowledge's `/embeddings/text`, which always answers
 *           |  from a local model and is cut into the batches it
 *           |  takes. Memory is read from the index by the rules
 *           |  `memory.pack` uses; a note from a private notebook's
 *           |  file is private. A scope that switches memory off
 *           |  switches off the stores that are memory to it.
 *  Note     |  Everything here fails to the safe side: a scope that
 *           |  cannot be read is private and memory is not read.
 * ------------------------------------------------------------------
 */

import { RETRIEVAL_STORES, type RetrievalStore } from '@nvx/contracts';
import type { Sql } from 'postgres';
import type { CrossWiring } from '../context-compiler/retrieve';
import type { Gateway } from '../gateway/gateway';
import type { ModelRegistry } from '../gateway/registry';
import type { KnowledgeClient } from '../knowledge/client';
import type { MemoryIndex } from '../memory';
import { isGuideFile } from '../memory';
import { globToRegExp } from '../memory/labels';
import { type Embedder, Neighbours, type VectorStore } from '../memory/neighbours';
import type { MemoryConfig } from '../memory/service';
import { contradictionNote, injectable, statusOf } from '../memory/states';
import { logFor } from '../obs/logger';
import { keepsLocalOrUnsure, privateOrUnsure, refusedForPrivacy } from '../privacy/helper-scope';
import { type MemoryNote, memoryAdapter } from '../retrieval/adapters/memory';
import { signalsAdapter } from '../retrieval/adapters/signals';
import { skillsAdapter } from '../retrieval/adapters/skills';
import { threadsAdapter } from '../retrieval/adapters/threads';
import { CrossRetriever } from '../retrieval/cross';
import type { PlannerModel } from '../retrieval/plan';
import type { PrivacyRef, StoreAdapter } from '../retrieval/types';
import type { ScopeResolver } from '../scopes';
import type { SignalService } from '../signals/service';
import { PgSkillStore, type SkillStore } from '../skills/store';
import type { ThreadRepo } from '../threads/repo';
import { runUtility, type UtilityDeps } from '../threads/utility';

const log = logFor('retrieval.wiring');

/** Knowledge takes this many texts at a time (routes.py `TextEmbedRequest`). */
const EMBED_BATCH = 64;

/** The prompt's own words, for a build with no prompts folder; prompts/retrieval/plan.md is the same text. */
const PLAN_FALLBACK =
  'Choose which of these places to look in to answer the question, and whether answering needs the result of one look to decide what to ask the next (multi-hop).\n\nPlaces:\n{{stores}}\n\nQuestion:\n{{question}}\n\nName the places most useful first. Return JSON only: {"stores": ["name", ...], "multi_hop": true|false}';

const STORE_WORDS: Record<RetrievalStore, string> = {
  memory: 'memory: lessons and standards the person has kept',
  sources: 'sources: the documents in this notebook',
  threads: 'threads: what was said in other conversations',
  skills: 'skills: ways of working the person approved',
  signals: 'signals: what NVX Ancile has learned about how models do here',
};

export interface Rx1Deps {
  sql: Sql;
  workspaceId: string;
  kn: Pick<KnowledgeClient, 'get' | 'post'>;
  index: Pick<MemoryIndex, 'paths' | 'file'>;
  memory: Pick<MemoryConfig, 'types'>;
  /** Where memory vectors outlive a restart (shared with the memory module). */
  vectors?: VectorStore | null;
  /** Every notebook with whether it is private (memory/notebookLookup.ts). */
  notebooks: () => Promise<{ slug: string; private: boolean }[]>;
  threads: Pick<ThreadRepo, 'searchMessages'>;
  signals: Pick<SignalService, 'recordOf'>;
  /** Tests give one; the app reads Postgres. */
  skills?: Pick<SkillStore, 'skills'>;
  registry: ModelRegistry;
  gateway: Gateway;
  promptsDir: string;
  scopes: ScopeResolver;
  now?: () => Date;
}

/**
 * Does a search of the sources embed its query on this computer? True only when the model Knowledge reads and the
 * one it is changing to are both on this computer (a `local/` fastembed model): then the search costs nothing and
 * stays home, and may be asked while the plan is being made. Anything else (a hosted embedder, a probe that has
 * not answered yet or failed) is false, and the sources are asked only once the plan has named them.
 */
export function sourcesStayHomeFrom(
  kn: Pick<KnowledgeClient, 'get'>,
  ttlMs = 60_000,
  now: () => number = Date.now,
): () => boolean {
  let stays = false;
  let at = Number.NEGATIVE_INFINITY;
  let refreshing = false;
  const refresh = () => {
    if (refreshing) return;
    refreshing = true;
    void kn
      .get<{ active_model_key?: string | null; configured_model_key?: string | null }>('/embeddings')
      .then((s) => {
        stays = [s.active_model_key, s.configured_model_key].every((k) => !k || k.startsWith('local/'));
      })
      .catch(() => {
        stays = false;
      })
      .finally(() => {
        at = now();
        refreshing = false;
      });
  };
  refresh();
  return () => {
    if (now() - at > ttlMs) refresh();
    return stays;
  };
}
/** Vectors for texts from a local model, in the batches Knowledge takes. */
export function localEmbedder(kn: Pick<KnowledgeClient, 'post'>): Embedder {
  return async (texts) => {
    let model = '';
    const vectors: number[][] = [];
    for (let i = 0; i < texts.length; i += EMBED_BATCH) {
      const out = await kn.post<{ model: string; vectors: number[][] }>('/embeddings/text', {
        // Knowledge refuses an empty text; one space stands for it.
        texts: texts.slice(i, i + EMBED_BATCH).map((t) => t || ' '),
      });
      if (model && out.model !== model) throw new Error('the embedding model changed between batches');
      model = out.model;
      vectors.push(...out.vectors);
    }
    return { model, vectors };
  };
}

/** The planning model: a small one on this computer, asked the prompt `retrieval.plan`. Null when there is none. */
export function localPlanner(u: UtilityDeps): PlannerModel {
  return async ({ question, stores, signal }) => {
    try {
      const res = await runUtility(u, {
        promptId: 'retrieval.plan',
        fallback: PLAN_FALLBACK,
        vars: {
          question: question.replace(/\s+/g, ' ').slice(0, 1_000),
          stores: stores.map((s) => `- ${STORE_WORDS[s]}`).join('\n'),
        },
        signal,
        maxOutputTokens: 80,
        // Always local: the question is the person's, and planning is not worth sending it anywhere.
        scope: { private: true },
      });
      return res ? { text: res.text, model: res.modelId } : null;
    } catch (err) {
      // No model on this computer is "none to ask"; any other fault is the planner failing.
      if (refusedForPrivacy(err)) return null;
      throw err;
    }
  };
}

/** The retrieved notes memory may offer, by the rules `memory.pack` uses (no stale, taken-back or replaced note). */
export function memoryPool(d: Pick<Rx1Deps, 'index' | 'memory' | 'now'>): () => Promise<MemoryNote[]> {
  return async () => {
    const now = (d.now ?? (() => new Date()))();
    const out: MemoryNote[] = [];
    for (const spec of Object.values(d.memory.types)) {
      if (spec.scope !== 'retrieved') continue;
      const re = globToRegExp(spec.path);
      for (const path of d.index.paths()) {
        if (!re.test(path) || isGuideFile(path)) continue;
        const file = d.index.file(path);
        if (!file) continue;
        for (const e of file.entries) {
          const s = statusOf(e, now);
          if (e.superseded || !injectable(s)) continue;
          const note =
            s.effective === 'disputed'
              ? (contradictionNote(s, (k) => file.entries.find((o) => o.key === k && !o.superseded)?.text) ??
                'disputed')
              : null;
          out.push({
            path,
            key: e.key,
            text: note ? `${e.text} (${note})` : e.text,
            state:
              s.effective === 'disputed'
                ? 'disputed'
                : s.effective === 'suggested'
                  ? 'suggested'
                  : 'confirmed',
            byYou: e.byYou,
            at: e.at,
            title: file.title,
          });
        }
      }
    }
    return out;
  };
}

export function wireRx1(d: Rx1Deps): CrossWiring {
  const embed = localEmbedder(d.kn);
  const near = new Neighbours(embed, undefined, undefined, d.vectors ?? null);
  const isPrivateRef = privateOrUnsure(d.scopes);
  const skillStore = d.skills ?? new PgSkillStore(d.sql);

  const stores: Partial<Record<Exclude<RetrievalStore, 'sources'>, StoreAdapter>> = {
    memory: memoryAdapter({
      pool: memoryPool(d),
      near,
      // A notebook's file is private when the notebook is; a file whose notebook is gone, or a lookup that
      // fails, counts as private (the same side memory takes for backups).
      privateFile: async (path) => {
        if (!/^PROJECTS\/[^/]+\.md$/.test(path)) return false;
        try {
          const nb = (await d.notebooks()).find((n) => `PROJECTS/${n.slug}.md` === path);
          return nb ? nb.private : true;
        } catch {
          return true;
        }
      },
    }),
    threads: threadsAdapter({
      search: (q, limit) => d.threads.searchMessages(d.workspaceId, q.slice(0, 400), limit),
      near,
    }),
    skills: skillsAdapter({
      published: (notebookId) => skillStore.skills(d.workspaceId, { notebookId, state: 'published' }),
      near,
    }),
    signals: signalsAdapter({
      recordOf: (model, task, notebookId) => d.signals.recordOf('model', model, task, notebookId),
      nameOf: (id) => d.registry.get(id)?.display_name ?? id,
    }),
  };

  const retriever = new CrossRetriever({
    planner: localPlanner({
      gateway: d.gateway,
      registry: d.registry,
      promptsDir: d.promptsDir,
      scopes: d.scopes,
    }),
    embed,
    stores,
  });
  log.info({ stores: RETRIEVAL_STORES }, 'retrieval across stores is wired');
  return {
    retriever,
    workspaceId: d.workspaceId,
    sourcesStayHome: sourcesStayHomeFrom(d.kn),
    localOnly: (ref: PrivacyRef) => keepsLocalOrUnsure(d.scopes, ref),
    isPrivate: (ref: PrivacyRef) => isPrivateRef(ref),
    memoryRead: async (ref: PrivacyRef) => {
      try {
        return (await d.scopes.effective(ref)).scope.memory_read;
      } catch {
        return false;
      }
    },
  };
}
