/**
 * ------------------------------------------------------------------
 *  Title    |  Wiring: Keystone's answers in the bar
 *  Ref      |  K4a · item 1
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Build /keystone from what main.ts already holds: the
 *           |  registry and gateway, the thread and notebook stores,
 *           |  Knowledge's search and the scope store, so main.ts
 *           |  takes one line and stays under its limit.
 *  How      |  keystoneRoutesFor() makes the dependencies keystoneAnswers()
 *           |  asks for. A scope is private when its notebook keeps
 *           |  data here or its thread says data does not leave this
 *           |  machine; any failure to find out counts as private.
 *           |  Searches are words only: nothing is embedded, so a
 *           |  query never leaves this computer to be searched.
 *           |  webReady() binds Web search in answers (the gate's
 *           |  Off rule and the model's own search) before the run
 *           |  worker starts, so a run recovered at boot is under it.
 *  Note     |  Reading is capped: a notebook's notes and a thread's
 *           |  last messages, never more than the prompt will hold.
 * ------------------------------------------------------------------
 */

import { asWebSearchMode, type SearchResponse } from '@nvx/contracts';
import type { Hono } from 'hono';
import type { AppEnv } from '../app';
import { nativeWebPlanner } from '../conductor/native-web';
import type { Gateway } from '../gateway/gateway';
import type { ModelRegistry } from '../gateway/registry';
import { keystoneAnswers } from '../keystone/answer';
import { GuideStore } from '../keystone/guide';
import { keystoneRoutes } from '../keystone/routes';
import { KeystoneToolbox } from '../keystone/toolbox';
import { searchWebLayer } from '../keystone/web';
import type { KnowledgeClient } from '../knowledge/client';
import { lookupTools } from '../lookups/tools';
import type { NotebookRepo } from '../notebooks/repo';
import type { ScopeStore } from '../scopes/store';
import type { SearchLayer } from '../search/layer';
import { bindWebMode, type PrefsReader } from '../search/web-mode';
import { setModelNames } from '../surfaces/views/names';
import { snippetOf, type ThreadRepo, textOf } from '../threads/repo';
import type { ToolRegistry } from '../tools/registry';
import { CARDS_SETTING } from './cmp1';
import { keystoneSurfaces } from './di3c';
import { bindLookupGate, lookupGate, onlineFrom, stocks, weather } from './k5';

const NOTEBOOK_READ_MAX = 6000;
const THREAD_MESSAGES = 16;

/**
 * A scope is private when its notebook keeps data here or its thread says data does not leave this machine.
 * Any failure to find out counts as private.
 */
const privateScope =
  (scopeStore: Pick<ScopeStore, 'getPatch'>, keepsLocal: (notebookId: string) => Promise<boolean>) =>
  async ({ notebookId, threadId }: { notebookId: string | null; threadId: string | null }) => {
    const nb = notebookId ? await keepsLocal(notebookId).catch(() => true) : false;
    const th = threadId
      ? await scopeStore
          .getPatch('thread', threadId)
          .then((p) => p.patch.data_leaves_machine === false)
          .catch(() => true)
      : false;
    return nb || th;
  };

/**
 * NW1: Web search in answers, ready before any run starts (main.ts calls this before the run worker). The gate
 * refuses NVX Ancile's web tools when the thread's value is Off, and a chat turn's model may search the web with
 * its own provider (conductor/native-web.ts, decided once per run). Both used to be bound while Keystone's routes
 * were built, after the worker had started, so a run recovered at boot met neither. `preferences` may be a
 * `lateReader` (search/web-mode.ts): the settings service is built after the worker.
 */
export function webReady(
  d: {
    gateway: Pick<Gateway, 'nativeWeb'>;
    scopeStore: Pick<ScopeStore, 'getPatch'>;
    owner: { workspaceId: string; userId?: string };
    preferences: PrefsReader;
  },
  keepsLocal: (notebookId: string) => Promise<boolean>,
  surfaces = keystoneSurfaces,
): void {
  bindWebMode(d.preferences);
  d.gateway.nativeWeb = nativeWebPlanner(() => ({
    gate: surfaces.gate,
    isPrivate: privateScope(d.scopeStore, keepsLocal),
    preferences: d.preferences,
    owner: { userId: d.owner.userId ?? 'owner', workspaceId: d.owner.workspaceId },
  }));
}

export function keystoneRoutesFor(
  d: {
    owner: { workspaceId: string; userId?: string };
    registry: ModelRegistry;
    gateway: Gateway;
    threads: ThreadRepo;
    notebooks: Pick<NotebookRepo, 'notes'> & Partial<Pick<NotebookRepo, 'getNote'>>;
    kn: Pick<KnowledgeClient, 'post'>;
    scopeStore: Pick<ScopeStore, 'getPatch'>;
    /** K5: the preferences, for `lookups.online` (read by name at each question). NW1: and `web.search` per thread. */
    preferences?: PrefsReader;
    /** The tool registry: the lookup tools and `guide_search` join it (a thread's model gets them too). */
    tools?: ToolRegistry;
    /** The web, through the search layer (Background jobs > Web lookups). */
    searchLayer?: SearchLayer;
  },
  keepsLocal: (notebookId: string) => Promise<boolean>,
  surfaces = keystoneSurfaces,
): Hono<AppEnv> {
  const workspaceId = d.owner.workspaceId;
  setModelNames((id) => d.registry.get(id)?.display_name); // PX3: views name a model as the catalogue does
  const isPrivate = privateScope(d.scopeStore, keepsLocal);
  // K5: lookups (the weather) ask the same question before anything leaves, and read `lookups.online` by name.
  if (d.preferences) {
    bindLookupGate({ online: onlineFrom(d.preferences), isPrivate });
    // K5: CMP1's `reading.surfaceCards` (pre-made, custom or both), read at each question; absent means both.
    const prefs = d.preferences;
    surfaces.bindCards(async () => (await prefs.get('everywhere')).values[CARDS_SETTING]);
    // NW1: the gate's Web search rule and the model's own search are bound earlier, by webReady (before the worker).
  }
  // The model decides, with tools: the lookups and the guide are registered tools (a thread's model gets them too),
  // and the bar's toolbox runs them behind the same permission gate.
  const guide = new GuideStore();
  const toolbox = new KeystoneToolbox();
  if (d.tools && d.preferences) {
    const registry = d.tools;
    const stored = d.preferences;
    // TODO(phase-5): pass config/tools.yaml in and register with overrideFor(config.tools?.tools, t.action).
    for (const t of lookupTools({ weather, stocks, gate: lookupGate, guide })) registry.register(t);
    toolbox.bind({
      tools: registry,
      gate: () => surfaces.gate,
      online: onlineFrom(d.preferences),
      web: d.searchLayer ? searchWebLayer(d.searchLayer) : null,
      webMode: async () => asWebSearchMode((await stored.get('everywhere')).values['web.search']),
      guide,
    });
  }
  const answers = keystoneAnswers({
    workspaceId,
    surfaces, // DI3c: views with no model, and a surface beside the words (bound by wiring/di3c.ts)
    toolbox,
    registry: d.registry,
    gateway: d.gateway,
    threads: d.threads,
    // Any doubt is private: a lookup that fails keeps the data here.
    isPrivate,
    search: {
      passages: async (q, o) => {
        const r = await d.kn.post<SearchResponse>('/search', {
          query: q.slice(0, 400),
          k: 8,
          mode: 'text',
          rerank: false,
          workspace_id: workspaceId,
          ...(o.notebookId ? { notebook_id: o.notebookId } : {}),
        });
        return r.hits.map((h) => ({
          source_id: h.source_id,
          chunk_id: h.chunk_id,
          title: h.source_title,
          text: h.text,
          char_start: h.char_start,
          char_end: h.char_end,
          version: h.version ?? null,
          notebook_id: o.notebookId,
        }));
      },
      messages: async (q, _o) => {
        const hits = await d.threads.searchMessages(workspaceId, q.slice(0, 400), 8);
        return hits.flatMap((h) => {
          const text = snippetOf(h.text, q);
          return text
            ? [
                {
                  thread_id: h.thread_id,
                  message_id: h.message_id,
                  title: h.title,
                  text,
                  notebook_id: h.notebook_id ?? null,
                },
              ]
            : [];
        });
      },
    },
    readNotebook: async (id) => {
      const notes = await d.notebooks.notes(id).catch(() => null);
      if (!notes) return null;
      return notes
        .map((n) => `${n.title}\n${n.content_md}`)
        .join('\n\n')
        .slice(0, NOTEBOOK_READ_MAX);
    },
    // NK2b: "Ask about this note": the one note, from this workspace's own notes.
    note: {
      get: async (id) => {
        const n = await d.notebooks.getNote?.(id).catch(() => undefined);
        return n
          ? { title: n.title || 'Untitled note', notebookId: n.notebook_id, text: n.content_md }
          : null;
      },
    },
    readThread: async (id) => {
      const t = await d.threads.getThread(id);
      if (!t || t.workspace_id !== workspaceId) return null;
      const all = await d.threads.messages(id);
      const byId = new Map(all.map((m) => [m.id, m]));
      // The branch on screen: from the head back to the first message.
      const path: typeof all = [];
      for (let cur = t.active_head_id ? byId.get(t.active_head_id) : undefined; cur; ) {
        path.unshift(cur);
        cur = cur.parent_id ? byId.get(cur.parent_id) : undefined;
      }
      const text = path
        .slice(-THREAD_MESSAGES)
        .map((m) => `${m.role === 'user' ? 'You' : 'Assistant'}: ${textOf(m.parts).trim()}`)
        .join('\n\n');
      return { title: t.title, notebookId: t.notebook_id, text };
    },
  });
  return keystoneRoutes({ answers, views: surfaces.views, guide });
}
