/**
 * ------------------------------------------------------------------
 *  Title    |  Wiring: agent mail between threads
 *  Ref      |  AM1 · design note: agent mail · kept separate so main.ts stays small
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  The two calls main.ts makes for agent mail: `newMail`
 *           |  early, so the gate's fixed checks can hold the mail
 *           |  guard, and `mail.wire` at the end, which registers the
 *           |  `thread_message` tool, gives the context compiler its
 *           |  mailbox, starts the waker and returns the routes.
 *  How      |  newMail builds the store over the database and the
 *           |  outbox, and the mailbox on it, with the few things it
 *           |  asks of the rest of Core: the scope's privacy (the one
 *           |  rule a private notebook already follows), the thread
 *           |  and notebook titles, and the last time the person wrote.
 *           |  wire() sets `compiler.deps.mail` (the compiler is built
 *           |  before the mailbox), subscribes the waker to the bus
 *           |  topic `thread.mail.sent` and starts a woken turn the way
 *           |  an automation does (threads/service.ts startTurn).
 *  Note     |  Reading a thread or a notebook title is a plain query on
 *           |  Core's own tables, so this needs nothing built after the
 *           |  gate. Everything the person did not write is data: see
 *           |  mail/block.ts.
 * ------------------------------------------------------------------
 */

import { MAIL_ACTION, type ThreadMailSent } from '@nvx/contracts';
import type { Hono } from 'hono';
import type { Sql } from 'postgres';
import type { AppEnv } from '../app';
import type { ContextCompiler } from '../context-compiler/service';
import type { MessageBus } from '../events/bus';
import { MailGuard } from '../mail/guard';
import { mailRoutes } from '../mail/routes';
import { MailService, type MailThread, type MailThreads } from '../mail/service';
import { PgMailStore } from '../mail/store';
import { mailTool } from '../mail/tool';
import { MailWaker, WAKE_LINE } from '../mail/wake';
import type { CoreOutbox } from '../outbox/writer';
import type { TaintLedger } from '../permissions/taint';
import type { Autonomy } from '../permissions/tiers';
import type { ScopeResolver } from '../scopes';
import { keepsLocal } from '../scopes/combine';
import { startTurn, type TurnDeps } from '../threads/service';
import { overrideFor, type ToolOverride, type ToolRegistry } from '../tools/registry';

/** Threads and notebooks as the mailbox reads them: plain queries on Core's own tables. */
export class PgMailThreads implements MailThreads {
  constructor(private readonly sql: Sql) {}

  async get(id: string): Promise<MailThread | undefined> {
    const [r] = await this.sql<MailThread[]>`
      select id, title, notebook_id, workspace_id, settings from core.threads
      where id = ${id} and deleted_at is null`;
    return r;
  }

  async byTitle(workspaceId: string, notebookId: string | null, title: string): Promise<MailThread[]> {
    return this.sql<MailThread[]>`
      select id, title, notebook_id, workspace_id, settings from core.threads
      where workspace_id = ${workspaceId} and deleted_at is null and archived_at is null
        and notebook_id is not distinct from ${notebookId} and lower(title) = lower(${title})
      order by created_at limit 5`;
  }
}

export function newMail(d: {
  sql: Sql;
  owner: { workspaceId: string };
  scopes: ScopeResolver;
  autonomy: Pick<Autonomy, 'for'>;
  outbox: CoreOutbox;
  events: Pick<MessageBus, 'publishMessage' | 'listen'>;
  taint: Pick<TaintLedger, 'note'>;
}) {
  const threads = new PgMailThreads(d.sql);
  const store = new PgMailStore(d.sql, d.outbox);
  const service = new MailService({
    store,
    workspaceId: d.owner.workspaceId,
    threads,
    notebookTitle: async (id) =>
      (await d.sql<{ title: string }[]>`select title from core.notebooks where id = ${id}`)[0]?.title ?? null,
    // The rule a private notebook already follows: its own scope, or a thread scope that keeps data here.
    keepsLocal: async (s) =>
      keepsLocal(await d.scopes.effective({ threadId: s.threadId, notebookId: s.notebookId })),
    personAt: async (ids) => {
      const [r] = await d.sql<{ at: Date | null }[]>`
        select max(created_at) as at from core.messages
        where thread_id in ${d.sql(ids)} and role = 'user' and provenance->>'typed_by_person' = 'true'`;
      return r?.at ?? null;
    },
    taint: d.taint,
    changed: (c) => d.events.publishMessage('thread.mail.changed', c),
  });
  const guard = new MailGuard({ mail: service, autonomy: d.autonomy });

  return {
    service,
    guard,
    /**
     * At the end of start-up: the tool, the compiler's mailbox, the waker and the routes. `turn` is what starting a
     * turn needs, as the automations use it.
     */
    wire(
      w: {
        tools: ToolRegistry;
        compiler: ContextCompiler;
        overrides: Record<string, Record<string, ToolOverride>> | undefined;
      },
      turn: TurnDeps,
    ): Hono<AppEnv>[] {
      w.tools.register(mailTool({ mail: service }), overrideFor(w.overrides, MAIL_ACTION));
      // The compiler is built before the mailbox; the turn reads it through this, once per turn.
      w.compiler.deps.mail = async (q) => (await service.take(q)).block;
      const waker = new MailWaker({
        store,
        threads,
        autonomy: d.autonomy,
        keepsLocal: service.deps.keepsLocal,
        busy: async (id) => (await turn.runs.activeForThread(id)).length > 0,
        start: async (t, mailId) => {
          const thread = await turn.repo.getThread(t.id);
          if (!thread) return;
          // Unattended: nobody typed it, so anything with side effects asks for a deliberate yes (base.cedar).
          await startTurn(turn, {
            thread,
            user: { parentId: thread.active_head_id ?? null, parts: [{ type: 'text', text: WAKE_LINE }] },
            automation: true,
            provenanceExtra: { woken_by_mail: mailId },
          });
        },
      });
      d.events.listen({ name: 'mail-wake', topics: ['thread.mail.sent'] }, async (m) => {
        await waker.onSent(m.payload as ThreadMailSent);
      });
      return [mailRoutes({ workspaceId: d.owner.workspaceId, threads, mail: service })];
    },
  };
}
