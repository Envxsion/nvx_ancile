/**
 * ------------------------------------------------------------------
 *  Title    |  Automation wiring
 *  Ref      |  DESIGN.md §13.6 (A3)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  What main.ts hands the automations: the three actions'
 *           |  gate, send, note and export, and the event feed.
 *  How      |  One call each from main.ts. Everything outside the
 *           |  computer goes through `guarded` and the gate.
 * ------------------------------------------------------------------
 */
import { guarded } from '@nvx/resilience';
import { ulid } from 'ulid';
import type { KnowledgeClient } from '../knowledge/client';
import { withAutomationWrites } from '../notes/actor';
import { hostKind } from '../permissions/netaddr';
import type { ActionDeps } from './actionJobs';
import type { AutomationEventIn } from './events';
import { EventTriggers, eventsFromBus, notebookOfSource, triggerRunner } from './events';

// biome-ignore lint/suspicious/noExplicitAny: main.ts's own services, typed there
type Any = any;

export function automationActions(d: {
  gate: Any;
  owner: Any;
  notebooks: Any;
  portability: Any;
  events: Any;
}): ActionDeps {
  const { gate, owner, notebooks, portability, events } = d;
  return {
    gate: async (a) => {
      const d = await gate.check({
        userId: owner.userId,
        principal: `automation:${a.automationId}`,
        action: a.action,
        resource: a.resource,
        toolTier: 'gated',
        destructive: a.destructive,
        scope: { notebookId: a.notebookId, workspaceId: owner.workspaceId },
        runId: null,
        traceId: `automation-${a.automationId}`,
        automation: true,
        tool: a.tool,
        args: a.args,
        ...(a.ownNotebookId && { ownNotebookId: a.ownNotebookId }),
      });
      return d.outcome;
    },
    send: (url, text, signal) =>
      guarded(
        { key: 'automation-webhook', timeoutMs: 15_000, retry: { maxAttempts: 2 }, signal },
        async (sig) => {
          const u = new URL(url);
          const kind = hostKind(u.hostname);
          if (u.protocol !== 'https:' || (kind && kind !== 'public'))
            throw new Error('Webhooks go to public https addresses only. Edit the address and try again.');
          const res = await fetch(u, {
            method: 'POST',
            headers: { 'content-type': 'text/plain; charset=utf-8' },
            body: text,
            redirect: 'error',
            signal: sig,
          });
          return { status: res.status };
        },
      ),
    appendNote: (n) =>
      withAutomationWrites(async () => {
        const existing = (await notebooks.notes(n.notebook_id)).find(
          (x: { title: string }) => x.title === n.title,
        );
        if (!existing) {
          const made = await notebooks.createNote({
            id: `not_${ulid()}`,
            notebook_id: n.notebook_id,
            kind: 'ai',
            title: n.title,
            content_md: n.text,
          });
          return { id: made.id, created: true };
        }
        await notebooks.patchNote(existing.id, {
          content_md: `${existing.content_md}

${n.text}`,
          base_revision: existing.revision,
        });
        return { id: existing.id, created: false };
      }),
    exportNotebook: async (id) => {
      const job = portability.startExport({
        scope: { kind: 'notebook', notebook_id: id },
        include_private: false,
      });
      return { path: job.path ?? 'your exports folder' };
    },
    notify: async (n) =>
      events.publish({
        type: 'notification',
        id: `ntf_${n.id}_${Date.now()}`,
        level: 'info',
        title: n.title,
        body: n.body,
        action: { label: 'Open automations', href: '/settings/extensions#automations' },
      }),
  };
}

export function startEventTriggers(d: {
  automations: Any;
  events: Any;
  kn: Pick<KnowledgeClient, 'get'>;
  threads: { getThread(id: string): Promise<{ notebook_id?: string | null } | undefined> };
  sql: Any;
  safeMode: boolean;
  /** Every notebook in this workspace (Knowledge's own source rows carry no notebook). */
  notebooks: { list(workspaceId: string): Promise<{ id: string }[]> };
  owner: { workspaceId: string };
}): EventTriggers {
  const { automations, events, kn, threads, sql, safeMode, notebooks, owner } = d;
  const notebookIds = async () => (await notebooks.list(owner.workspaceId)).map((n) => n.id);
  const eventTriggers = new EventTriggers(triggerRunner(automations), {
    onCapped: (id) =>
      void events
        .publish({
          type: 'notification',
          id: `ntf_cap_${id}_${new Date().toISOString().slice(0, 10)}`,
          level: 'info',
          title: 'An automation reached its daily limit',
          body: 'It will start again tomorrow, or raise the limit on its card.',
          action: { label: 'Open automations', href: '/settings/extensions#automations' },
        })
        .catch(() => undefined),
  });
  if (!safeMode)
    events.listen(
      { name: 'automation-events', topics: ['source.progress', 'run.updated'] },
      eventsFromBus(
        {
          notebookOfSource: (id) => notebookOfSource(kn, notebookIds, id),
          notebookOfThread: async (id) =>
            (await threads.getThread(id).catch(() => undefined))?.notebook_id ?? null,
          // An answer that is a child of an automation's firing (or of any other run) is not a fresh answer.
          runFromAutomation: async (id) => {
            const r = await sql`select parent_run_id from core.runs where id = ${id}`;
            return r.length > 0 && r[0]?.parent_run_id != null;
          },
        },
        (e) => eventTriggers.emit(e),
      ),
    );
  sink = (e) => eventTriggers.emit(e);
  return eventTriggers;
}

/** Where a finished fact-check is told to the automations (set when they start; a check that ends before is not lost, only not heard). */
let sink: ((e: AutomationEventIn) => Promise<void>) | null = null;

/** NK2b: tell the automations something happened (a note changed). Before they start, nothing hears it. */
export const emitAutomationEvent = (e: AutomationEventIn): Promise<void> => sink?.(e) ?? Promise.resolve();

/**
 * A3: wrap the fact-check's `onChecked` so a check that ends with a claim the evidence contradicts
 * is an event for automations. The check itself is untouched; a fault here never reaches it.
 */
export function withFactFailed<T extends { notebookId?: string | null; counts: { contradicted: number } }>(
  base: (c: T) => void,
): (c: T) => void {
  return (c) => {
    base(c);
    if (c.counts.contradicted > 0)
      void sink?.({ event: 'fact_check_failed', notebook_id: c.notebookId ?? null })?.catch(() => undefined);
  };
}
