/**
 * Claude Code bindings and bulk message inserts: the same behaviour from
 * the memory store and the Postgres one.
 */
import { beforeEach, expect, it } from 'vitest';
import { type ClaudeCodeStore, MemoryClaudeCodeStore, PgClaudeCodeStore } from '../../src/claudecode/store';
import { MemoryNotebookRepo, type NotebookRepo, PgNotebookRepo } from '../../src/notebooks/repo';
import { MemoryThreadRepo, PgThreadRepo, type ThreadRepo } from '../../src/threads/repo';
import { eachBackend, uid } from '../support/stores';

eachBackend('Claude Code store', (backend) => {
  let threads: ThreadRepo;
  let notebooks: NotebookRepo;
  let store: ClaudeCodeStore;
  let ws: string;

  beforeEach(() => {
    const b = backend();
    ws = b.owner.workspaceId;
    threads = b.sql ? new PgThreadRepo(b.sql) : new MemoryThreadRepo();
    notebooks = b.sql ? new PgNotebookRepo(b.sql) : new MemoryNotebookRepo();
    store = b.sql
      ? new PgClaudeCodeStore(b.sql, 'win32')
      : new MemoryClaudeCodeStore(threads as MemoryThreadRepo, 'win32');
  });

  it('inserts a message tree in one go, keeping time, usage and provenance, and reads the mirror back', async () => {
    const t = await threads.createThread({ id: uid('thr'), workspace_id: ws, title: 'From Claude Code' });
    const a = uid('msg');
    const b = uid('msg');
    const c = uid('msg');
    const base = { thread_id: t.id, status: 'complete' as const, trace_id: '0'.repeat(32) };
    await threads.insertMessages([
      {
        ...base,
        id: a,
        parent_id: null,
        role: 'user',
        parts: [{ type: 'text', text: 'hi' }],
        created_at: '2026-10-01T09:00:00.000Z',
        provenance: { claude_code: { session_id: 's', uuid: 'u1', uuids: ['u1'] } },
      },
      {
        ...base,
        id: b,
        parent_id: a,
        role: 'assistant',
        parts: [{ type: 'text', text: 'hello' }],
        model_id: 'claude-code/claude-opus-5-5',
        usage: { input_tokens: 1, output_tokens: 2, cached_tokens: 3, cost_usd: 0 },
        created_at: '2026-10-01T09:00:01.000Z',
        provenance: { claude_code: { session_id: 's', uuid: 'a2', uuids: ['a1', 'a2'], last_api_id: 'm1' } },
      },
      {
        ...base,
        id: c,
        parent_id: b,
        role: 'user',
        parts: [{ type: 'text', text: 'more' }],
        created_at: '2026-10-01T09:00:02.000Z',
        provenance: { claude_code: { session_id: 's', uuid: 'u2', uuids: ['u2'] } },
      },
    ]);
    const msgs = await threads.messages(t.id);
    expect(msgs.map((m) => m.id)).toEqual([a, b, c]);
    expect(msgs[1]).toMatchObject({
      usage: { input_tokens: 1, output_tokens: 2, cached_tokens: 3 },
      created_at: '2026-10-01T09:00:01.000Z',
    });
    const mirror = await store.mirror(t.id);
    expect(mirror.byUuid.get('a1')).toBe(b);
    expect(mirror.messages.get(b)).toEqual({
      role: 'assistant',
      lastUuid: 'a2',
      hasChildren: true,
      lastApiId: 'm1',
      kind: null,
    });
    expect(mirror.messages.get(c)?.hasChildren).toBe(false);
  });

  it('binds folders case-insensitively on Windows, and sessions to threads', async () => {
    const nb = await notebooks.create({ id: uid('nbk'), workspace_id: ws, title: 'tidewater' });
    await store.putProject(ws, 'C:\\Code\\tidewater', nb.id);
    await store.putProject(ws, 'c:/code/TIDEWATER/', nb.id);
    const mine = (await store.projects(ws)).filter((p) => p.notebook_id === nb.id);
    expect(mine).toHaveLength(1);
    expect(mine[0]?.cwd).toBe('c:/code/TIDEWATER/');
    expect(mine[0]?.created_notebook).toBe(false);
    await store.putProject(ws, 'C:\\Code\\tidewater', nb.id, true);
    expect((await store.projects(ws)).find((p) => p.notebook_id === nb.id)?.created_notebook).toBe(true);
    expect(await store.removeProject(ws, 'C:\\CODE\\tidewater')).toBe(true);

    const t = await threads.createThread({ id: uid('thr'), workspace_id: ws });
    const sid = uid('ses');
    await store.putSession(ws, {
      session_id: sid,
      thread_id: t.id,
      title: 'x',
      cwd: 'C:\\a',
      last_modified: 1_760_000_000_000,
      synced_at: '2026-10-01T09:00:00.000Z',
      mapper_version: 2,
    });
    expect((await store.sessions(ws)).find((s) => s.session_id === sid)).toMatchObject({
      thread_id: t.id,
      last_modified: 1_760_000_000_000,
      mapper_version: 2,
    });
    // Several sessions may share one thread (a fork brought in as a branch).
    const sid2 = uid('ses');
    await store.putSession(ws, {
      session_id: sid2,
      thread_id: t.id,
      title: 'x',
      cwd: 'C:\\a',
      last_modified: 1,
      synced_at: '2026-10-01T09:00:00.000Z',
      mapper_version: 1,
    });
    expect((await store.sessions(ws)).filter((s) => s.thread_id === t.id)).toHaveLength(2);
    expect(await store.removeSession(ws, sid2)).toBe(true);
    expect(await store.removeSession(ws, sid2)).toBe(false);
    await threads.deleteThread(t.id);
    expect((await store.sessions(ws)).find((s) => s.session_id === sid)).toBeUndefined();
  });

  it('finds the thread that already holds a session’s entries (a terminal fork’s origin)', async () => {
    const [u1, a1, a2, other] = [uid('u'), uid('a'), uid('a'), uid('x')];
    const base = { status: 'complete' as const, trace_id: '0'.repeat(32), parts: [] };
    const t1 = await threads.createThread({ id: uid('thr'), workspace_id: ws, title: 'Origin' });
    const t2 = await threads.createThread({ id: uid('thr'), workspace_id: ws, title: 'Another' });
    const m1 = uid('msg');
    await threads.insertMessages([
      {
        ...base,
        id: m1,
        thread_id: t1.id,
        parent_id: null,
        role: 'user',
        provenance: { claude_code: { session_id: 's1', uuid: u1, uuids: [u1] } },
      },
      {
        ...base,
        id: uid('msg'),
        thread_id: t1.id,
        parent_id: m1,
        role: 'assistant',
        provenance: { claude_code: { session_id: 's1', uuid: a2, uuids: [a1, a2] } },
      },
      {
        ...base,
        id: uid('msg'),
        thread_id: t2.id,
        parent_id: null,
        role: 'user',
        provenance: { claude_code: { session_id: 's2', uuid: a1, uuids: [a1] } },
      },
    ]);
    // Most matches wins: t1 holds three of them, t2 one.
    expect(await store.threadHolding(ws, [u1, a1, a2, uid('nope')])).toBe(t1.id);
    expect(await store.threadHolding(ws, [other])).toBeNull();
    expect(await store.threadHolding(ws, [])).toBeNull();
    // A deleted thread holds nothing.
    await threads.deleteThread(t1.id);
    expect(await store.threadHolding(ws, [u1, a1, a2])).toBe(t2.id);
  });

  it('binds a deleted notebook’s folders again when it is restored, unless another notebook took one', async () => {
    const mine = await notebooks.create({ id: uid('nbk'), workspace_id: ws, title: `Mine ${uid('t')}` });
    const thief = await notebooks.create({ id: uid('nbk'), workspace_id: ws, title: `Other ${uid('t')}` });
    await store.putProject(ws, 'C:\\Code\\plan', mine.id, true);
    await store.putProject(ws, 'C:\\Code\\docs', mine.id, false);
    const folders = await store.dismissNotebook(ws, mine.id);
    expect(folders.map((f) => f.cwd).sort()).toEqual(['C:\\Code\\docs', 'C:\\Code\\plan']);
    expect((await store.dismissed(ws)).size).toBeGreaterThanOrEqual(2);

    // The person added one folder again before restoring: another notebook has it now.
    await store.undismiss(ws, 'C:\\Code\\docs');
    await store.putProject(ws, 'C:\\Code\\docs', thief.id, true);

    expect(await store.restoreFolders(ws, mine.id, folders)).toEqual({ restored: 1, taken: 1 });
    const bound = Object.fromEntries((await store.projects(ws)).map((p) => [p.cwd_key, p.notebook_id]));
    expect(bound['c:\\code\\plan']).toBe(mine.id);
    expect(bound['c:\\code\\docs']).toBe(thief.id);
    // The folder that came back is not dismissed any more; restoring twice changes nothing.
    expect((await store.dismissed(ws)).has('c:\\code\\plan')).toBe(false);
    expect(await store.restoreFolders(ws, mine.id, folders)).toEqual({ restored: 1, taken: 1 });
    expect((await store.projects(ws)).find((p) => p.cwd_key === 'c:\\code\\plan')?.created_notebook).toBe(
      true,
    );
  });

  it('keeps entries it cannot show once, raw, with the version that wrote them', async () => {
    const t = await threads.createThread({ id: uid('thr'), workspace_id: ws, title: 'Unknown entries' });
    const session = uid('sess');
    const raw = JSON.stringify({ type: 'tool-progress', uuid: 'k1', detail: { step: 1 } });
    const items = [
      { uuid: 'k1', type: 'tool-progress', raw },
      { uuid: 'k2', type: 'not_json', raw: 'x'.repeat(1_000_050) },
    ];
    expect(
      await store.keepUnknown(ws, { sessionId: session, threadId: t.id, cliVersion: '2.2.0', items }),
    ).toBe(2);
    // Read again: nothing new.
    expect(
      await store.keepUnknown(ws, { sessionId: session, threadId: t.id, cliVersion: '2.2.0', items }),
    ).toBe(0);
    const kept = await store.unknownFor(t.id);
    expect(kept.map((k) => [k.uuid, k.type, k.truncated])).toEqual([
      ['k1', 'tool-progress', false],
      ['k2', 'not_json', true],
    ]);
    expect(kept[0]?.raw).toBe(raw);
    expect(kept[1]?.raw.length).toBe(1_000_000);
  });
});
