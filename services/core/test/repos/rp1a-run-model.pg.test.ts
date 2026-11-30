/**
 * RP1a item 7, the Postgres half: the model an agent's commit names comes from the run's own records (the answer
 * message first, then the calls that are not chat answers). Needs CORE_TEST_DATABASE_URL (a throwaway server).
 */
import postgres, { type Sql } from 'postgres';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { runModelOf } from '../../src/wiring/rp1a';
import { uid } from '../support/stores';

const url = inject('pgUrl');
const owner = inject('pgOwner');

describe.skipIf(!url || !owner)('the model of a run, from the run records (postgres)', () => {
  let sql: Sql;
  const ws = owner?.workspaceId as string;
  beforeAll(() => {
    sql = postgres(url as string, { max: 2, onnotice: () => {} });
  });
  afterAll(async () => {
    await sql.end({ timeout: 5 });
  });

  it('reads the answer message, then a non-chat call, and says null for a run it knows nothing about', async () => {
    const model = runModelOf(sql);
    const thread = uid('thr');
    await sql`insert into core.threads (id, workspace_id, notebook_id, title) values (${thread}, ${ws}, ${null}, 'T')`;

    const chat = uid('run');
    await sql`insert into core.messages (id, thread_id, role, parts, status, run_id, trace_id, model_id)
      values (${uid('msg')}, ${thread}, 'assistant', ${sql.json([{ type: 'text', text: 'x' }])}, 'complete', ${chat}, ${'t'.repeat(32)}, 'anthropic/claude-sonnet-5-5')`;
    expect(await model(chat)).toBe('anthropic/claude-sonnet-5-5');

    const side = uid('run');
    await sql`insert into core.model_calls (workspace_id, purpose, engine, model_id, provider, run_id)
      values (${ws}, 'factcheck', 'gateway', 'openai/gpt-x', 'openai', ${side})`;
    expect(await model(side)).toBe('openai/gpt-x');

    expect(await model(uid('run'))).toBeNull();
  });
});
