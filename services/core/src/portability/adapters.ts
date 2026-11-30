/**
 * ------------------------------------------------------------------
 *  Title    |  Export and import: the real ports
 *  Ref      |  0.2.0 row EX1
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Connect the portability ports (ports.ts) to Knowledge
 *           |  (sources), the memory repository, the settings table,
 *           |  flows and automations.
 *  How      |  Sources go through Core's Knowledge client, so every
 *           |  call is already retried and traced. Originals stream
 *           |  from Knowledge to disk and back (openAsBlob keeps an
 *           |  upload on disk, not in memory). Memory is read from the
 *           |  repository and written only as proposals through
 *           |  MemoryTransfer (GR3). Automations come back switched off.
 *  Note     |  main.ts builds these once.
 * ------------------------------------------------------------------
 */

import { openAsBlob } from 'node:fs';
import { Readable } from 'node:stream';
import type { FlowGraph } from '@nvx/contracts';
import type { Sql } from 'postgres';
import { ulid } from 'ulid';
import type { FlowStore } from '../flows/store';
import type { KnowledgeClient } from '../knowledge/client';
import { isGuideFile } from '../memory';
import type { GitMemoryProvider } from '../memory/repo';
import { parseScopePath } from '../memory/scopes';
import type { MemoryTransfer } from '../memory/transfer';
import type { SettingsStore } from '../settings';
import { ensureFreeSpace, sourceNeeds } from '../system/disk';
import { safeName } from './format';
import type { AutomationPort, FlowPort, MemoryPort, SettingsPort, SourceInfo, SourcePort } from './ports';

const enc = encodeURIComponent;

interface KnSource {
  id: string;
  kind: SourceInfo['kind'];
  title: string;
  uri: string | null;
  mime: string | null;
  bytes: number | null;
  tags: string[];
  context_level?: string;
}

export function knowledgeSources(d: {
  kn: KnowledgeClient;
  workspaceId: string;
  /** Every notebook id here, for an export of everything. */
  notebookIds: () => Promise<string[]>;
  dataDir: string;
}): SourcePort {
  const ws = `workspace_id=${enc(d.workspaceId)}`;
  return {
    async list(notebookIds) {
      const ids = notebookIds ?? (await d.notebookIds());
      const links = new Map<string, SourceInfo['notebooks']>();
      const seen = new Map<string, KnSource>();
      for (const nb of ids) {
        for (const s of await d.kn.get<KnSource[]>(`/notebooks/${enc(nb)}/sources?${ws}`)) {
          seen.set(s.id, s);
          links.set(s.id, [...(links.get(s.id) ?? []), { id: nb, context_level: s.context_level ?? null }]);
        }
      }
      if (notebookIds === null)
        for (const s of await d.kn.get<KnSource[]>(`/sources?${ws}`)) if (!seen.has(s.id)) seen.set(s.id, s);
      return [...seen.values()].map((s) => ({
        id: s.id,
        kind: s.kind,
        title: s.title,
        uri: s.uri,
        mime: s.mime,
        bytes: s.bytes,
        tags: s.tags ?? [],
        notebooks: links.get(s.id) ?? [],
      }));
    },
    async original(id) {
      try {
        const res = await d.kn.stream('GET', `/sources/${enc(id)}/file?${ws}`, {});
        if (!res.ok || !res.body) return null;
        const cd = res.headers.get('content-disposition') ?? '';
        const name = /filename\*?=(?:UTF-8'')?"?([^";]+)"?/i.exec(cd)?.[1];
        return {
          name: safeName(name ? decodeURIComponent(name) : 'file'),
          body: Readable.fromWeb(res.body as never),
        };
      } catch {
        return null;
      }
    },
    async text(id) {
      try {
        return (await d.kn.get<{ markdown: string }>(`/sources/${enc(id)}/content?${ws}`)).markdown;
      } catch {
        return null;
      }
    },
    async addFile(f) {
      const blob = await openAsBlob(f.path, f.mime ? { type: f.mime } : {});
      await ensureFreeSpace(d.dataDir, sourceNeeds(blob.size), 'importing this source');
      const form = new FormData();
      form.set('file', blob, f.name);
      form.set('workspace_id', d.workspaceId);
      form.set('title', f.title);
      if (f.notebookIds.length) form.set('notebook_ids', f.notebookIds.join(','));
      const res = await d.kn.stream('POST', '/sources/upload', { body: form });
      if (!res.ok) throw new Error(`Knowledge answered ${res.status}`);
      return ((await res.json()) as { id: string }).id;
    },
    async addText(t) {
      return (
        await d.kn.post<{ id: string }>('/sources', {
          workspace_id: d.workspaceId,
          kind: 'text',
          title: t.title,
          text: t.text,
          notebook_ids: t.notebookIds,
        })
      ).id;
    },
    async addUrl(u) {
      return (
        await d.kn.post<{ id: string }>('/sources', {
          workspace_id: d.workspaceId,
          kind: 'url',
          title: u.title,
          url: u.url,
          notebook_ids: u.notebookIds,
        })
      ).id;
    },
  };
}

/**
 * QF15h: the notebook a thread or task note belongs to, looking in the Trash too. A thread or run that cannot be
 * found at all throws, which keeps the note out of an export unless private notebooks are included.
 */
export function scopeOf(d: {
  runThread: (runId: string) => Promise<string | null | undefined>;
  stateOf: (threadId: string) => Promise<{ notebook_id: string | null } | null | undefined>;
}): (kind: 'thread' | 'task', id: string) => Promise<string | null> {
  return async (kind, id) => {
    const threadId = kind === 'thread' ? id : await d.runThread(id);
    const state = threadId ? await d.stateOf(threadId) : null;
    if (!state) throw new Error(`no thread found for the ${kind} note ${id}`);
    return state.notebook_id;
  };
}

export function gitMemory(d: {
  provider: GitMemoryProvider;
  transfer: MemoryTransfer;
  notebooks: () => Promise<{ id: string; slug: string; private: boolean }[]>;
  /** QF15f: the notebook a thread or a task (run) note belongs to; null when it is unfiled. A throw keeps the note out of a public export. */
  scopeNotebook?: (kind: 'thread' | 'task', id: string) => Promise<string | null>;
  /** QF15h: the same lookup, built by scopeOf from a run's thread and a thread's state (the Trash included). */
  scope?: Parameters<typeof scopeOf>[0];
}): MemoryPort {
  const scopeNotebook = d.scopeNotebook ?? (d.scope && scopeOf(d.scope));
  return {
    async files({ notebookId, includePrivate }) {
      const nbs = await d.notebooks();
      const bySlug = new Map(nbs.map((n) => [`PROJECTS/${n.slug}.md`, n]));
      const byId = new Map(nbs.map((n) => [n.id, n]));
      const out: { path: string; content: string; notebook_id: string | null }[] = [];
      for (const f of await d.provider.list()) {
        if (isGuideFile(f.path)) continue;
        let nb = bySlug.get(f.path);
        const scoped = parseScopePath(f.path);
        if (scoped && scopeNotebook) {
          // A thread or task note follows its notebook: private stays private, and one notebook's export holds its own.
          try {
            const id = await scopeNotebook(scoped.scope, scoped.id);
            nb = id ? byId.get(id) : undefined;
            if (id && !nb) continue;
          } catch {
            if (!includePrivate) continue;
          }
        }
        if (notebookId && nb?.id !== notebookId) continue;
        if (nb?.private && !includePrivate) continue;
        out.push({
          path: f.path,
          content: (await d.provider.read(f.path)).content,
          notebook_id: nb?.id ?? null,
        });
      }
      return out;
    },
    async propose(o) {
      try {
        const view = await d.transfer.create({
          origin: 'markdown',
          filename: o.filename,
          text: o.text,
          target: o.target,
        });
        return { proposed: view.proposals.length };
      } catch (err) {
        if ((err as { code?: string }).code === 'memory.import_empty') return { proposed: 0 };
        throw err;
      }
    },
  };
}

export function pgSettings(sql: Sql, store: SettingsStore): SettingsPort {
  return {
    async all() {
      return sql<{ key: string; value: unknown }[]>`select key, value from core.settings order by key`;
    },
    async has(key) {
      return (await store.get(key)) !== undefined;
    },
    set: (key, value) => store.set(key, value),
  };
}

export function flowsPort(d: { flows: FlowStore; notebookIds: () => Promise<string[]> }): FlowPort {
  return {
    async list(notebookIds) {
      const out: Awaited<ReturnType<FlowPort['list']>> = [];
      const homes: { scope: 'workspace' | 'notebook'; ref: string | null }[] = notebookIds
        ? []
        : [{ scope: 'workspace', ref: null }];
      for (const id of notebookIds ?? (await d.notebookIds())) homes.push({ scope: 'notebook', ref: id });
      for (const h of homes) {
        for (const s of await d.flows.list({ scope: h.scope, ref: h.ref })) {
          const full = await d.flows.get(s.id);
          if (full)
            out.push({
              id: full.id,
              name: full.name,
              description: full.description,
              scope: full.scope,
              scope_ref: full.scope_ref,
              graph: { nodes: full.nodes, edges: full.edges },
            });
        }
      }
      return out;
    },
    async add(f) {
      const there = await d.flows.list({ scope: f.scope as 'workspace' | 'notebook', ref: f.scope_ref });
      if (there.some((x) => x.name === f.name)) return false;
      await d.flows.create({
        name: f.name,
        description: f.description,
        scope: f.scope,
        scope_ref: f.scope_ref,
        graph: f.graph as FlowGraph,
        active: false,
      });
      return true;
    },
  };
}

export function pgAutomations(sql: Sql): AutomationPort {
  return {
    async list() {
      return sql<{ id: string; kind: string; title: string | null; cron: string | null; config: unknown }[]>`
        select id, kind, title, cron, config from core.automations where origin = 'user' order by created_at`;
    },
    async add(a) {
      const id = a.id || `auto_${ulid()}`;
      const rows = await sql`
        insert into core.automations (id, kind, origin, title, cron, config, enabled)
        values (${id}, ${a.kind}, 'user', ${a.title}, ${a.cron}, ${sql.json(a.config as never)}, false)
        on conflict (id) do nothing returning id`;
      return rows.length > 0;
    },
  };
}
