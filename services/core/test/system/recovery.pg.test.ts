/**
 * DR1 on a real database (needs CORE_TEST_DATABASE_URL): an answer that was streaming when its run was cut off
 * keeps what arrived and is marked Interrupted; the list "What was recovered" shows it with the drafts and the
 * interrupted runs; Dismiss hides the list but keeps the marker; safe mode is switched by a route; the
 * durability check reads the real server.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Hono } from 'hono';
import { afterAll, beforeAll, beforeEach, describe, expect, inject, it } from 'vitest';
import type { AppEnv } from '../../src/app';
import { checkDurability } from '../../src/db/durability';
import { migrate } from '../../src/db/migrate';
import { errorHandler } from '../../src/obs/errors';
import {
  beginSession,
  isSafeMode,
  markCleanExit,
  recoveryRoutes,
  recoverySnapshot,
  settleInterrupted,
} from '../../src/system/recovery';
import { type Throwaway, throwawayDb } from '../support/throwaway-db';

const base = inject('pgUrl');

describe.skipIf(!base)('what was recovered (postgres)', () => {
  let db: Throwaway;
  let dataDir: string;
  const dirs: string[] = [];

  beforeAll(async () => {
    db = await throwawayDb(base as string, 'ancile_coretest_recovered');
    await migrate(db.sql);
  }, 120_000);
  afterAll(async () => {
    await db?.drop();
    for (const d of dirs) rmSync(d, { recursive: true, force: true });
  });

  beforeEach(async () => {
    dataDir = mkdtempSync(join(tmpdir(), 'ancile-rec-'));
    dirs.push(dataDir);
    await db.sql`delete from core.drafts`;
    await db.sql`delete from core.messages`;
    await db.sql`delete from core.runs`;
    await db.sql`delete from core.threads`;
    await db.sql`insert into core.workspaces (id, name, slug) values ('ws_r', 'Home', 'home-r') on conflict do nothing`;
    await db.sql`insert into core.threads (id, workspace_id, title) values ('thr_1', 'ws_r', 'Tax questions'), ('thr_2', 'ws_r', 'Second'), ('thr_3', 'ws_r', 'Third')`;
  });

  const run = (
    id: string,
    status: string,
    checkpoint: unknown = null,
    interruption: unknown = null,
    thread = 'thr_1',
  ) =>
    db.sql`insert into core.runs (id, kind, thread_id, status, checkpoint, interruption, trace_id, updated_at)
           values (${id}, 'chat_turn', ${thread}, ${status}, ${db.sql.json(checkpoint as never)}, ${db.sql.json(interruption as never)}, ${'0'.repeat(32)}, now() - interval '10 minutes')`;
  const message = (
    id: string,
    status: string,
    text: string,
    runId: string | null,
    partialAt?: string,
    thread = 'thr_1',
  ) =>
    db.sql`insert into core.messages (id, thread_id, role, parts, status, run_id, trace_id, provenance, created_at)
           values (${id}, ${thread}, 'assistant', ${db.sql.json([{ type: 'text', text }] as never)}, ${status}, ${runId}, ${'0'.repeat(32)},
                   ${db.sql.json((partialAt ? { partial_at: partialAt } : {}) as never)}, now() - interval '10 minutes')`;
  const messageRow = async (id: string) =>
    (
      await db.sql<{ status: string; parts: { text: string }[]; provenance: Record<string, unknown> }[]>`
        select status, parts, provenance from core.messages where id = ${id}`
    )[0];

  it('keeps what arrived and marks the answer Interrupted when its run is gone', async () => {
    await run('run_dead', 'interrupted', null, { effects_total: 2 });
    await message(
      'msg_a',
      'streaming',
      'The answer so far, about the deduction',
      'run_dead',
      '2026-11-13T05:12:00.000Z',
    );
    expect(await settleInterrupted(db.sql)).toBe(1);
    const m = await messageRow('msg_a');
    expect(m?.status).toBe('stopped');
    expect(m?.parts[0]?.text).toBe('The answer so far, about the deduction');
    expect(m?.provenance.interrupted).toMatchObject({
      at: '2026-11-13T05:12:00.000Z',
      chars: 38,
      run_id: 'run_dead',
    });
    // settled once: the second pass finds nothing
    expect(await settleInterrupted(db.sql)).toBe(0);
  });

  it('prefers the run checkpoint when it holds more text than the message row', async () => {
    await run('run_cp', 'failed', {
      parts: [{ type: 'text', text: 'a much longer answer from the checkpoint' }],
    });
    await message('msg_b', 'streaming', 'short', 'run_cp');
    await settleInterrupted(db.sql);
    expect((await messageRow('msg_b'))?.parts[0]?.text).toBe('a much longer answer from the checkpoint');
  });

  it('leaves an answer alone while its run still owns it', async () => {
    await run('run_live', 'running');
    await message('msg_c', 'streaming', 'still going', 'run_live');
    await run('run_wait', 'waiting_approval', null, null, 'thr_2');
    await message('msg_d', 'streaming', 'waiting for you', 'run_wait', undefined, 'thr_2');
    expect(await settleInterrupted(db.sql)).toBe(0);
    expect((await messageRow('msg_c'))?.status).toBe('streaming');
    expect((await messageRow('msg_d'))?.status).toBe('streaming');
  });

  it('gives a run that just failed a minute: its own handler writes its message', async () => {
    await db.sql`insert into core.runs (id, kind, thread_id, status, trace_id)
                 values ('run_new', 'chat_turn', 'thr_1', 'failed', ${'0'.repeat(32)})`;
    await message('msg_new', 'streaming', 'being finished by the handler', 'run_new');
    expect(await settleInterrupted(db.sql)).toBe(0);
    expect((await messageRow('msg_new'))?.status).toBe('streaming');
  });

  it('marks an answer whose run vanished', async () => {
    await message('msg_e', 'streaming', 'orphan', null);
    expect(await settleInterrupted(db.sql)).toBe(1);
  });

  it('lists the answers, the drafts and the interrupted runs after an unclean stop; Dismiss hides them', async () => {
    beginSession(dataDir, new Date('2026-11-13T05:00:00Z'));
    // ... crash. The next start:
    const session = beginSession(dataDir, new Date('2026-11-13T05:30:00Z'));
    expect(session.unclean).toBe(true);
    await run('run_x', 'interrupted', null, { effects_total: 3 });
    await message('msg_f', 'streaming', 'Interrupted answer body', 'run_x', '2026-11-13T05:12:00.000Z');
    await settleInterrupted(db.sql);
    await db.sql`insert into core.drafts (thread_id, parent_id, user_id, content, updated_at)
                 values ('thr_1', '', 'usr_x', ${db.sql.json({ text: 'A half-written reply' } as never)}, '2026-11-13T04:55:00Z')`;

    const snap = await recoverySnapshot({ sql: db.sql, dataDir, session });
    expect(snap.unclean).toBe(true);
    expect(snap.answers).toEqual([
      expect.objectContaining({
        message_id: 'msg_f',
        thread_title: 'Tax questions',
        at: '2026-11-13T05:12:00.000Z',
        preview: 'Interrupted answer body',
      }),
    ]);
    expect(snap.drafts.map((d) => d.preview)).toEqual(['A half-written reply']);
    expect(snap.runs).toEqual([expect.objectContaining({ run_id: 'run_x', effects_total: 3 })]);
    expect(snap.safe_mode).toEqual({ active: false, offered: false });

    const app = new Hono<AppEnv>();
    app.onError(errorHandler);
    app.route('/', recoveryRoutes({ sql: db.sql, dataDir, session }));
    const res = await app.request('/system/recovery/dismiss', { method: 'POST' });
    expect(res.status).toBe(200);
    const after = await recoverySnapshot({ sql: db.sql, dataDir, session });
    expect(after.dismissed).toBe(true);
    expect(after.answers).toEqual([]);
    // the answer itself keeps its marker in its thread
    expect((await messageRow('msg_f'))?.provenance.interrupted).toBeDefined();
  });

  it('shows nothing from a clean stop except runs that wait for a person', async () => {
    beginSession(dataDir, new Date('2026-11-13T05:00:00Z'));
    markCleanExit(dataDir);
    const session = beginSession(dataDir, new Date('2026-11-13T05:30:00Z'));
    await db.sql`insert into core.drafts (thread_id, parent_id, user_id, content)
                 values ('thr_1', '', 'usr_x', ${db.sql.json({ text: 'an ordinary draft' } as never)})`;
    const snap = await recoverySnapshot({ sql: db.sql, dataDir, session });
    expect(snap.unclean).toBe(false);
    expect(snap.drafts).toEqual([]);
  });

  it('safe mode is switched by a route, and a managed app is asked to start again', async () => {
    const session = beginSession(dataDir);
    const exits: number[] = [];
    const app = new Hono<AppEnv>();
    app.onError(errorHandler);
    app.route(
      '/',
      recoveryRoutes({ sql: db.sql, dataDir, session, managed: true, exit: (c) => exits.push(c) }),
    );
    const on = await app.request('/system/safe-mode', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ on: true }),
    });
    expect(await on.json()).toEqual({ safe_mode: true, restarting: true });
    expect(isSafeMode(dataDir)).toBe(true);
    expect(exits).toEqual([75]);
    const off = await app.request('/system/safe-mode', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ on: false }),
    });
    expect(await off.json()).toEqual({ safe_mode: false, restarting: true });
    expect(isSafeMode(dataDir)).toBe(false);
  });

  // A throwaway test server may run with fsync off for speed; whether the real one is durable is the boot check's.
  it('the durability check reads the real server, as the server itself reports it', async () => {
    const d = await checkDurability(db.sql);
    expect(d.settings.map((s) => s.name)).toEqual(['synchronous_commit', 'fsync', 'full_page_writes']);
    const rows = await db.sql<{ name: string; setting: string }[]>`
      select name, setting from pg_settings where name in ('synchronous_commit', 'fsync', 'full_page_writes')`;
    for (const s of d.settings) {
      expect(s.value).toBe(rows.find((r) => r.name === s.name)?.setting);
      expect(s.ok).toBe(s.value === 'on');
    }
    expect(d.ok).toBe(d.settings.every((s) => s.value === 'on'));
  });
});
