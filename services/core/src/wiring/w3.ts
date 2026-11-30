/**
 * ------------------------------------------------------------------
 *  Title    |  Wiring: the prompt library, personas and transformations
 *  Ref      |  W3
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Build the library, the persona service and the
 *           |  transformation runner from what main.ts already holds,
 *           |  start listening for sources that finish, and return the
 *           |  routes to mount, so main.ts takes one line.
 *  How      |  A persona's model is checked against the registry (is
 *           |  it there, can it answer) and against the thread's own
 *           |  scope (a private notebook keeps to models on this
 *           |  computer: factcheck/allow.ts's rule). Its tool preset
 *           |  is set the way PATCH /threads/:id/scope sets one. The
 *           |  bus listener is not started in safe mode, as for the
 *           |  automations: a source finishing then spends nothing.
 * ------------------------------------------------------------------
 */

import type { Hono } from 'hono';
import type { Sql } from 'postgres';
import type { AppEnv } from '../app';
import type { MessageBus } from '../events/bus';
import { scopeAllow } from '../factcheck/allow';
import type { ModelRegistry } from '../gateway/registry';
import type { KnowledgeClient } from '../knowledge/client';
import { logFor } from '../obs/logger';
import { PromptLibrary } from '../prompts/library';
import { PersonaService } from '../prompts/personas';
import { promptRoutes } from '../prompts/routes';
import { PgPromptStore, type PromptStore } from '../prompts/store';
import { Transformations } from '../prompts/transform';
import { allPresets, getEffectiveScope } from '../scopes';
import type { ScopeStore } from '../scopes/store';
import type { ThreadRepo } from '../threads/repo';
import { usableChatModel } from '../threads/service';

const log = logFor('prompts');

export function wirePrompts(d: {
  sql: Sql;
  owner: { workspaceId: string };
  registry: ModelRegistry;
  threads: ThreadRepo;
  scopeStore: ScopeStore;
  kn: Pick<KnowledgeClient, 'get' | 'post'>;
  events: Pick<MessageBus, 'listen'>;
  safeMode: boolean;
  /** Tests give a store; the app gives none and gets Postgres. */
  store?: PromptStore;
}): { routes: Hono<AppEnv>; transformations: Transformations } {
  const workspaceId = d.owner.workspaceId;
  const store = d.store ?? new PgPromptStore(d.sql);
  const library = new PromptLibrary({
    store,
    workspaceId,
    notebookExists: (id) => d.scopeStore.notebookExists(id),
  });
  const personas = new PersonaService({
    library,
    threads: d.threads,
    workspaceId,
    modelState: (id) => (!d.registry.get(id) ? 'gone' : usableChatModel(d.registry, id) ? 'ok' : 'not_ready'),
    modelName: (id) => d.registry.get(id)?.display_name ?? id,
    allowed: async (threadId, modelId) => {
      const m = d.registry.get(modelId);
      if (!m) return false;
      const scope = await getEffectiveScope(d.scopeStore, { threadId });
      return scopeAllow(scope)?.(m) === null;
    },
    presets: {
      exists: async (id) => (await allPresets(d.scopeStore)).has(id),
      current: async (threadId) =>
        (await d.scopeStore.getPatch('thread', threadId)).patch.tool_preset ?? null,
      apply: async (threadId, id) => {
        await d.scopeStore.mergePatch('thread', threadId, { tool_preset: id });
      },
    },
  });
  const transformations = new Transformations({ library, store, kn: d.kn, workspaceId });
  if (!d.safeMode)
    d.events.listen({ name: 'w3-transformations', topics: ['source.progress'] }, (m) => {
      const p = (m.payload ?? {}) as Record<string, unknown>;
      if (m.topic !== 'source.progress' || p.status !== 'ready' || typeof p.source_id !== 'string') return;
      // Not awaited: the bus must not wait for model calls. A failure is logged inside, never thrown.
      transformations
        .onSourceReady(p.source_id)
        .catch((err) => log.warn({ err }, 'new-source transformations failed'));
    });
  return { routes: promptRoutes({ library, personas, transformations }), transformations };
}
