/**
 * ------------------------------------------------------------------
 *  Title    |  The flow tools: http_request, notify_send, memory_propose,
 *           |  memory_search, notebook_search and sql_query
 *  Ref      |  ROADMAP FW3 · spec FW34
 *  ID       |  core/test/flows
 * ------------------------------------------------------------------
 *  Purpose  |  Each tool does its job on good arguments, refuses bad
 *           |  ones in words, leaves nothing out of a private
 *           |  notebook, and the SQL tool runs one read-only query.
 *  How      |  Fakes for the network, the bus, memory and the database.
 * ------------------------------------------------------------------
 */

import { describe, expect, it } from 'vitest';
import { type FlowToolDeps, flowTools, sqlProblem } from '../../src/flows/tools';
import { applyPolicy, type CaptureCandidate } from '../../src/memory/capture';
import type { ToolScope, ToolSpec } from '../../src/tools/registry';

const signal = new AbortController().signal;

function deps(
  over: Partial<FlowToolDeps> = {},
): FlowToolDeps & { sent: unknown[]; proposed: CaptureCandidate[]; hops: string[] } {
  const sent: unknown[] = [];
  const proposed: CaptureCandidate[] = [];
  const hops: string[] = [];
  const d: FlowToolDeps = {
    hop: async (url) => {
      hops.push(url);
      return new Response('{"ok":true}', { status: 200, headers: { 'content-type': 'application/json' } });
    },
    readText: async (res) => ({ text: await res.text(), truncated: false }),
    notify: async (n) => void sent.push(n),
    mayLeave: async () => true,
    propose: async (c) => {
      proposed.push(c);
      return { status: 'pending' };
    },
    notebookSlug: async () => 'pumps',
    searchMemory: async () => [{ path: 'USER.md', key: 'k', text: 'Uses British spelling', score: 0.9 }],
    passages: async (q) => `[1] about ${q.query}`,
    sql: {
      has: async (n) => n === 'sales',
      run: async () => ({
        columns: ['id', 'name'],
        rows: [
          [1, 'a'],
          [2, 'b'],
        ],
      }),
    },
    ...over,
  };
  return Object.assign(d, { sent, proposed, hops });
}

const tool = (name: string, d: FlowToolDeps): ToolSpec =>
  flowTools(d).find((t) => t.name === name) as ToolSpec;
const run = (t: ToolSpec, args: unknown, scope?: ToolScope) =>
  t.execute(args, { idempotencyKey: 'k', signal, ...(scope && { scope }) });

describe('http_request', () => {
  it('reaches a public address and wraps the reply as data', async () => {
    const d = deps();
    const out = (await run(tool('http_request', d), {
      url: 'https://example.com/a',
      method: 'POST',
      body: 'x',
    })) as {
      status: number;
      ok: boolean;
      body: string;
    };
    expect(d.hops).toEqual(['https://example.com/a']);
    expect(out.status).toBe(200);
    expect(out.body).toContain('untrusted');
  });

  it('is gated, and its resource is the address (so the network floors apply)', () => {
    const t = tool('http_request', deps());
    expect(t.tier).toBe('gated');
    expect(t.resource({ url: 'https://example.com/a' })).toBe('http:https://example.com/a');
  });

  it('is refused in a private notebook, before anything is sent', async () => {
    const d = deps({ mayLeave: async () => false });
    await expect(
      run(tool('http_request', d), { url: 'https://example.com' }, { notebookId: 'n' }),
    ).rejects.toMatchObject({
      code: 'flow.private_outward',
    });
    expect(d.hops).toEqual([]);
  });

  it('says what to do when the address cannot be reached', async () => {
    const refused = Object.assign(new Error('It points inside your network or at this computer'), {
      name: 'Refused',
    });
    const d = deps({
      hop: async () => {
        throw refused;
      },
    });
    await expect(run(tool('http_request', d), { url: 'http://192.168.0.1' })).rejects.toMatchObject({
      code: 'flows.http_unreachable',
      hint: expect.stringContaining('public web addresses'),
    });
  });

  it('refuses arguments that do not fit', async () => {
    await expect(run(tool('http_request', deps()), { url: '' })).rejects.toMatchObject({
      code: 'flows.tool_bad_args',
    });
  });
});

describe('notify_send', () => {
  it('publishes a notification', async () => {
    const d = deps();
    await run(tool('notify_send', d), { title: 'Done', body: 'All good', level: 'success' });
    expect(d.sent).toMatchObject([{ title: 'Done', body: 'All good', level: 'success' }]);
  });

  it('is refused in a private notebook', async () => {
    const d = deps({ mayLeave: async () => false });
    await expect(run(tool('notify_send', d), { title: 'x' }, { threadId: 't' })).rejects.toMatchObject({
      code: 'flow.private_outward',
    });
    expect(d.sent).toEqual([]);
  });
});

describe('memory_propose and memory_search', () => {
  it('files a proposal from tool output, which the memory policy can never apply by itself', async () => {
    const d = deps();
    await run(
      tool('memory_propose', d),
      { text: 'Acme invoices are due in 30 days', scope: 'notebook' },
      { notebookId: 'nb' },
    );
    const c = d.proposed[0] as CaptureCandidate;
    expect(c.provenance).toBe('tool_output');
    expect(c.explicit).toBeUndefined();
    expect(c.targetPath).toBe('PROJECTS/pumps.md');
    // Even in the most trusting mode with the lowest bar, content from a tool only proposes.
    const verdict = applyPolicy(c, { op: 'add', text: c.text, rationale: '' }, 0, 'auto_confident');
    expect(verdict).toBe('propose');
  });

  it('puts a user-scope suggestion in USER.md and an everywhere one in AGENTS.md', async () => {
    const d = deps();
    await run(tool('memory_propose', d), { text: 'Prefers short answers', scope: 'user' });
    await run(tool('memory_propose', d), { text: 'Never run destructive commands', scope: 'everywhere' });
    expect(d.proposed.map((p) => p.targetPath)).toEqual(['USER.md', 'AGENTS.md']);
  });

  it('says so when nothing was proposed', async () => {
    const d = deps({ propose: async () => null });
    const out = (await run(tool('memory_propose', d), { text: 'Something durable' })) as {
      proposed: boolean;
    };
    expect(out.proposed).toBe(false);
  });

  it('searches memory, and answers nothing when memory is off for the notebook', async () => {
    const t = tool('memory_search', deps());
    expect(((await run(t, { query: 'spelling' })) as { items: unknown[] }).items).toHaveLength(1);
    const off = tool('memory_search', deps({ memoryReadable: async () => false }));
    expect(
      ((await run(off, { query: 'spelling' }, { notebookId: 'n' })) as { items: unknown[] }).items,
    ).toEqual([]);
  });
});

describe('notebook_search', () => {
  it('returns passages for the thread’s notebook', async () => {
    const out = (await run(
      tool('notebook_search', deps()),
      { query: 'pumps' },
      { notebookId: 'nb', workspaceId: 'w' },
    )) as {
      passages: string;
    };
    expect(out.passages).toContain('about pumps');
  });

  it('says there is nothing to search outside a notebook', async () => {
    const out = (await run(tool('notebook_search', deps()), { query: 'pumps' })) as { note: string };
    expect(out.note).toMatch(/not in a notebook/);
  });
});

describe('sql_query', () => {
  it('runs one read-only query on a database the person named', async () => {
    const out = (await run(tool('sql_query', deps()), {
      database: 'sales',
      query: 'SELECT id, name FROM t;',
    })) as {
      columns: string[];
      row_count: number;
      truncated: boolean;
    };
    expect(out.columns).toEqual(['id', 'name']);
    expect(out.row_count).toBe(2);
    expect(out.truncated).toBe(false);
  });

  it('caps the rows and says it did', async () => {
    const rows = Array.from({ length: 500 }, (_, i) => [i]);
    const d = deps({ sql: { has: async () => true, run: async () => ({ columns: ['n'], rows }) } });
    const out = (await run(tool('sql_query', d), { database: 'sales', query: 'select n from t' })) as {
      row_count: number;
      truncated: boolean;
    };
    expect(out.row_count).toBe(200);
    expect(out.truncated).toBe(true);
  });

  it('refuses a name nobody gave', async () => {
    await expect(
      run(tool('sql_query', deps()), { database: 'nope', query: 'select 1' }),
    ).rejects.toMatchObject({
      code: 'flows.sql_unknown_database',
    });
  });

  it('is gated and its resource names the database', () => {
    const t = tool('sql_query', deps());
    expect(t.tier).toBe('gated');
    expect(t.resource({ database: 'sales' })).toBe('sql:sales');
  });

  it.each([
    ['delete from t', 'Only SELECT'],
    ['select 1; drop table t', 'one statement'],
    ['with x as (delete from t returning *) select * from x', 'delete'],
    ['select * into copy from t', 'into'],
    ['update t set a = 1', 'Only SELECT'],
    ['select pg_sleep(1); select 2', 'one statement'],
    ['', 'no query'],
  ])('refuses %s', async (query, why) => {
    const problem = sqlProblem(query);
    expect(problem).toMatch(new RegExp(why, 'i'));
    if (!query) return;
    await expect(run(tool('sql_query', deps()), { database: 'sales', query })).rejects.toMatchObject({
      code: 'flows.sql_read_only',
    });
  });

  it('lets a keyword inside a string or a comment through', () => {
    expect(sqlProblem("select 'drop table x' as note -- delete everything")).toBeNull();
    expect(sqlProblem('WITH a AS (SELECT 1) SELECT * FROM a')).toBeNull();
    expect(sqlProblem('explain select * from t')).toBeNull();
  });
});
