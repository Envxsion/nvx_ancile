/**
 * ------------------------------------------------------------------
 *  Title    |  Wiring for the flow tools
 *  Ref      |  ROADMAP.md FW3 · flows/tools.ts
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Build the real parts the flow tools need (a checked
 *           |  public-address transport, a read-only Postgres runner,
 *           |  the notification bus, the memory module's proposal
 *           |  door) out of what main.ts already has.
 *  How      |  Everything is passed in, so main.ts only lists what it
 *           |  owns and tests can pass fakes instead.
 * ------------------------------------------------------------------
 */

import type { EffectiveScope, GlobalEvent } from '@nvx/contracts';
import postgres from 'postgres';
import type { CaptureCandidate } from '../memory/capture';
import { decodeText, readBody, SearchTransport } from '../search/transport';
import type { ToolScope } from '../tools/registry';
import type { FlowToolDeps, SqlRunner } from './tools';

/** The address of a named database: the secret `sql.<name>`, else ANCILE_SQL_<NAME>. */
export function sqlRunner(
  secret: (name: string) => Promise<string | undefined>,
  env: Record<string, string | undefined> = process.env,
): SqlRunner {
  const urlOf = async (name: string) =>
    (await secret(`sql.${name}`)) ?? env[`ANCILE_SQL_${name.toUpperCase().replace(/-/g, '_')}`];
  return {
    async has(name) {
      return !!(await urlOf(name));
    },
    async run(name, query, opts) {
      const url = await urlOf(name);
      if (!url) throw new Error('There is no address for that database.');
      const db = postgres(url, {
        max: 1,
        connect_timeout: 10,
        idle_timeout: 2,
        onnotice: () => undefined,
        connection: { application_name: 'nvx-ancile-flow', statement_timeout: opts.timeoutMs },
      });
      const stop = () => void db.end({ timeout: 0 }).catch(() => undefined);
      opts.signal.addEventListener('abort', stop, { once: true });
      try {
        // A read-only transaction: the database itself refuses a write, whatever the text says.
        const res = await db.begin('read only', async (tx) => {
          await tx.unsafe(`SET LOCAL statement_timeout = ${Math.floor(opts.timeoutMs)}`);
          return tx.unsafe(query.replace(/;+\s*$/, '')).values();
        });
        const columns =
          (res as unknown as { columns?: { name: string }[] }).columns?.map((c) => c.name) ?? [];
        return { columns, rows: (res as unknown as unknown[][]).slice(0, opts.rows) };
      } finally {
        opts.signal.removeEventListener('abort', stop);
        await db.end({ timeout: 2 }).catch(() => undefined);
      }
    },
  };
}

export interface FlowWireDeps {
  userAgent(): string;
  proxy(): string | null;
  publish(e: GlobalEvent): Promise<unknown>;
  effectiveScope(s?: ToolScope): Promise<EffectiveScope | null>;
  keepsLocal(s: EffectiveScope): boolean;
  consider: (
    c: CaptureCandidate,
    opts: { notebook?: { id: string; slug: string; title: string } | null },
  ) => Promise<{ status: string } | null>;
  notebook(id: string): Promise<{ id: string; slug: string; title: string } | null>;
  searchMemory(
    q: string,
    limit: number,
  ): Promise<{ path: string; key: string; text: string; score: number }[]>;
  passages: FlowToolDeps['passages'];
  secret(name: string): Promise<string | undefined>;
  /** Tests: a fixed set of databases instead of Postgres. */
  sql?: SqlRunner;
}

export function flowToolDeps(w: FlowWireDeps): FlowToolDeps {
  const transport = new SearchTransport({ userAgent: () => w.userAgent(), proxy: () => w.proxy() });
  const mayLeave = async (scope?: ToolScope) => {
    if (!scope?.notebookId && !scope?.threadId) return true;
    const s = await w.effectiveScope(scope).catch(() => null);
    // A scope that cannot be read is treated as private: nothing leaves on a guess.
    return s ? !w.keepsLocal(s) : false;
  };
  return {
    hop: (url, init) =>
      transport.hop(url, {
        method: init.method as 'GET',
        headers: init.headers,
        ...(init.body !== undefined && { body: init.body }),
        signal: init.signal,
      }),
    readText: async (res, max) => {
      const { bytes, truncated } = await readBody(res, max);
      return { text: decodeText(bytes, res.headers.get('content-type'), false), truncated };
    },
    notify: async (n) => {
      await w.publish({ type: 'notification', category: 'runs', ...n } as GlobalEvent);
    },
    mayLeave,
    propose: async (c, o) => {
      const nb = o.notebookId ? await w.notebook(o.notebookId).catch(() => null) : null;
      return w.consider(c, { notebook: nb });
    },
    notebookSlug: async (id) => (await w.notebook(id).catch(() => null))?.slug ?? null,
    searchMemory: (q, l) => w.searchMemory(q, l),
    memoryReadable: async (scope) => {
      const s = await w.effectiveScope(scope).catch(() => null);
      return s ? s.scope.memory_read : true;
    },
    passages: w.passages,
    sql: w.sql ?? sqlRunner(w.secret),
  };
}
