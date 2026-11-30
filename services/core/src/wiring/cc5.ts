/**
 * ------------------------------------------------------------------
 *  Title    |  Wiring: the handoff pack
 *  Ref      |  CC5 · kept separate so main.ts stays small
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Build the handoff service from what main.ts already
 *           |  holds and hand back the few things main.ts needs: the
 *           |  routes, the text hook for Claude Code (a run's record,
 *           |  moved here unchanged, and now a pack), the summary
 *           |  hook for an engine that takes over a thread, and the
 *           |  "first answer of a thread started from a pack" test
 *           |  for the context compiler.
 *  How      |  `wireHandoff` makes the store over the database, the
 *           |  service, and a checkpoint watcher on the bus topic
 *           |  `task.state.changed` (ids only): a to-do closed while
 *           |  nothing runs writes a pack with no model. A thread that
 *           |  keeps its data on this computer is refused for a cloud
 *           |  engine by the service; any doubt about that counts as
 *           |  "keeps it here". `handoff.checkpoints` (settings,
 *           |  default on) switches the quiet packs off.
 *  Note     |  Nothing here grants anything and nothing leaves the
 *           |  computer on its own: a pack goes out only when the
 *           |  person loads it, through the need-to-know check.
 * ------------------------------------------------------------------
 */

import { hasStateBeyondTitle } from '@nvx/contracts';
import type { Hono } from 'hono';
import type { Sql } from 'postgres';
import { ulid } from 'ulid';
import type { AppEnv } from '../app';
import type { MessageBus } from '../events/bus';
import type { Gateway } from '../gateway/gateway';
import type { ModelRegistry } from '../gateway/registry';
import type { HandoffAsk } from '../handoff/ask';
import { CheckpointWatcher } from '../handoff/checkpoint';
import { modelDraft } from '../handoff/draft';
import { engineSummary } from '../handoff/engine';
import { gitProbe } from '../handoff/repo';
import { handoffRoutes } from '../handoff/routes';
import { HandoffService } from '../handoff/service';
import { PgHandoffStore } from '../handoff/store';
import type { ProjectFolders } from '../notebooks/folder';
import type { TaintLedger } from '../permissions/taint';
import type { NeedToKnow } from '../safety/needToKnow';
import type { HandoverService } from '../taskstate/handover';
import { handoffNeedsYou, threadSummariser } from '../taskstate/handover';
import type { TaskStateService } from '../taskstate/service';
import type { TaskStateLog } from '../taskstate/store';
import type { ThreadRepo } from '../threads/repo';
import { projectFolderFor } from './qf15';

export const CHECKPOINTS_KEY = 'handoff.checkpoints';

export function wireHandoff(d: {
  sql: Sql;
  owner: { workspaceId: string };
  threads: ThreadRepo;
  taskService: Pick<TaskStateService, 'currentRow'>;
  taskStates: Pick<TaskStateLog, 'get' | 'append'>;
  handover: Pick<HandoverService, 'handTo'>;
  runs: { activeForThread(threadId: string): Promise<readonly unknown[]> };
  registry: ModelRegistry;
  gateway: Gateway;
  settings: { get<T>(key: string): Promise<T | undefined> };
  events: Pick<MessageBus, 'listen'>;
  needToKnow: Pick<NeedToKnow, 'crossing'>;
  taint: Pick<TaintLedger, 'carry'>;
  /** May this thread's data go to a cloud model or engine? (A private notebook, or a scope that keeps data here: no.) */
  cloudOk: (threadId: string) => Promise<boolean>;
  /** main.ts builds the folders later; read when needed. */
  folders: () => ProjectFolders;
  notebookSources: (notebookId: string) => Promise<{ id: string; title: string }[]>;
  /** The quiet time after a task state change before a checkpoint is looked for (tests shorten it). */
  checkpointDelayMs?: number;
}) {
  const workspaceId = d.owner.workspaceId;
  const findFolder = projectFolderFor(d.folders);
  const sources = new Map<string, { at: number; list: { id: string; title: string }[] }>();
  const service = new HandoffService({
    workspaceId,
    store: new PgHandoffStore(d.sql),
    taskRow: (threadId) => d.taskService.currentRow(threadId),
    thread: async (id) => {
      const t = await d.threads.getThread(id);
      return t && t.workspace_id === workspaceId
        ? { id: t.id, notebook_id: t.notebook_id ?? null, title: t.title }
        : null;
    },
    summarise: threadSummariser(d.threads),
    draft: modelDraft({ registry: d.registry, gateway: d.gateway }),
    // Any doubt is private: a lookup that fails keeps the data here.
    keepsLocal: async (threadId) => !(await d.cloudOk(threadId).catch(() => false)),
    repo: gitProbe(async (threadId) => {
      const t = await d.threads.getThread(threadId);
      return t?.notebook_id ? ((await findFolder(t.notebook_id))?.dir ?? null) : null;
    }),
    // A source's title, read from its notebook's list (kept for half a minute so a pack asks Knowledge once).
    titles: async (kind, id, threadId) => {
      if (kind !== 'source') return null;
      const nb = (await d.threads.getThread(threadId))?.notebook_id;
      if (!nb) return null;
      const hit = sources.get(nb);
      const list =
        hit && Date.now() - hit.at < 30_000
          ? hit.list
          : await d.notebookSources(nb).catch(() => [] as { id: string; title: string }[]);
      sources.set(nb, { at: Date.now(), list });
      return list.find((s) => s.id === id)?.title ?? null;
    },
    busy: async (threadId) => (await d.runs.activeForThread(threadId)).length > 0,
    checkpointsOn: async () => (await d.settings.get<boolean>(CHECKPOINTS_KEY)) !== false,
    // SC4: what leaves for Claude Code is checked on its way out; you decide on anything it finds.
    crossing: async (a) => {
      if (a.sendAnyway) return;
      const r = await d.needToKnow.crossing({
        boundary: 'handoff',
        text: a.text,
        from: { threadId: a.threadId, notebookId: a.notebookId },
        destination: 'the engine claude_code',
        purpose: 'Carry on this work in Claude Code from a handoff',
        authoredBy: 'agent',
      });
      if (r.verdict !== 'allow') throw handoffNeedsYou(r);
    },
    carry: async (from, to) => {
      await d.taint.carry({ runId: null, threadId: from }, { runId: null, threadId: to });
    },
    now: () => new Date(),
    newId: (prefix) => (prefix === 'hop' ? `hop_${ulid().slice(10).toLowerCase()}` : `${prefix}_${ulid()}`),
    threads: d.threads,
  });

  // A pack at a clear checkpoint: ids only on the bus, the state is read when the dust has settled.
  const watcher = new CheckpointWatcher({
    check: (threadId) => service.checkpoint(threadId),
    busy: async (threadId) => (await d.runs.activeForThread(threadId)).length > 0,
    ...(d.checkpointDelayMs !== undefined && { delayMs: d.checkpointDelayMs }),
  });
  const listener = d.events.listen(
    { name: 'handoff-checkpoints', access: 'service', topics: ['task.state.changed'], merge: 'off' },
    (m) => {
      const thread = (m.payload as { thread?: unknown } | undefined)?.thread;
      if (typeof thread === 'string') watcher.touch(thread);
    },
  );

  return {
    service,
    routes: [handoffRoutes({ service, workspaceId })] as Hono<AppEnv>[],
    /**
     * The text Claude Code's first prompt carries: a handoff pack, or (HO2c, moved here unchanged) a run's record.
     * Either is refused when the thread's data may not leave this computer.
     */
    claudeHandoff: {
      text: async (a: HandoffAsk) => {
        if (a.packId) return service.claudeText(a.packId);
        const runId = a.runId as string;
        const row = await d.taskStates.get(runId);
        const out = await d.handover.handTo(runId, 'claude_code', {
          cloud: true,
          cloudOk: row ? await d.cloudOk(row.thread_id) : false,
        });
        return { text: out.text ?? '', note: out.note };
      },
    },
    /** What an engine that takes over a thread is given in the summary's place: a pack, else the summary as before. */
    engineSummary: (base: Parameters<typeof engineSummary>[1]) => engineSummary(service, base),
    /** EH1b (moved here from main.ts unchanged): the thread's task state says where the work went. */
    markHandover: async (threadId: string, to: string) => {
      const row = await d.taskService.currentRow(threadId);
      if (!row || !hasStateBeyondTitle(row.state)) return;
      await d.taskStates.append(
        {
          runId: row.run_id,
          threadId: row.thread_id,
          notebookId: row.notebook_id,
          private: row.private,
          baseRunId: row.base_run_id,
        },
        {
          kind: 'handoff.made',
          payload: { to: to.slice(0, 120), critical: false },
          trust: 'person',
          cause: 'person:switch_engine',
        },
      );
    },
    /** M11: is this the first answer of a thread started from a pack? */
    firstTurnFromPack: (threadId: string, headId: string | null) =>
      service.firstTurnFromPack(threadId, headId),
    stop: () => {
      listener.unsubscribe();
      watcher.stop();
    },
  };
}
