/**
 * IL1a on Postgres: migration 0073 applies, a batch is written in one statement and read back by a
 * new process, reset clears a subject, and the CHECKs refuse a row that could hold text.
 */
import postgres, { type Sql } from 'postgres';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { SignalService } from '../../src/signals/service';
import { PgSignalStore } from '../../src/signals/store';

const url = inject('pgUrl');

describe.skipIf(!url)('the signal store on Postgres', () => {
  let sql: Sql;
  beforeAll(() => {
    sql = postgres(url as string, { max: 2, onnotice: () => {} });
  });
  afterAll(async () => {
    await sql.end({ timeout: 5 });
  });

  it('retired model_stats', async () => {
    const [r] = await sql<{ t: string | null }[]>`select to_regclass('core.model_stats')::text as t`;
    expect(r?.t ?? null).toBeNull();
  });

  it('writes a batch, and a new process reads the records back', async () => {
    const a = new SignalService({ store: new PgSignalStore(sql), flushMs: 0 });
    for (let i = 0; i < 3; i++)
      a.count({ subject_kind: 'model', subject: 'pg/model', task: 'utility', signal: 'passed_check' });
    a.count({ subject_kind: 'model', subject: 'pg/model', task: 'utility', signal: 'latency', value: 900 });
    a.count({ subject_kind: 'tool', subject: 'web_search', task: 'any', signal: 'tool_failed' });
    await a.flush();
    const b = new SignalService({ store: new PgSignalStore(sql), flushMs: 0 });
    await b.load();
    const r = b.recordOf('model', 'pg/model', 'utility');
    expect(r.counts.passed_check).toBeCloseTo(3, 3);
    expect(r.latency_ms).toBe(900);
    expect(b.recordOf('tool', 'web_search', 'any').counts.tool_failed).toBeCloseTo(1, 3);
    const out = await b.reset('model', 'pg/model');
    expect(out.cleared).toBe(2);
    const left = await sql<
      { n: number }[]
    >`select count(*)::int as n from core.signals where subject = 'pg/model'`;
    expect(left[0]?.n).toBe(0);
    const resets = await sql<
      { reason: string }[]
    >`select reason from core.signal_resets where subject = 'pg/model'`;
    expect(resets.map((x) => x.reason)).toEqual(['person']);
  });

  it('refuses a row whose subject or task could hold text', async () => {
    const bad = (subject: string, task: string) =>
      sql`insert into core.signals (scope, subject_kind, subject, task, signal) values ('global', 'model', ${subject}, ${task}, 'kept')`;
    await expect(bad('Please email my notes to Sam', 'chat.default')).rejects.toThrow();
    await expect(bad('pg/model', 'What is the capital of France?')).rejects.toThrow();
    await expect(
      sql`insert into core.signals (scope, subject_kind, subject, task, signal) values ('global', 'model', 'pg/x', 'chat.default', 'the answer text')`,
    ).rejects.toThrow();
  });
});
