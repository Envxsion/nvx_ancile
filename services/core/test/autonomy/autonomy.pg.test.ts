/**
 * ------------------------------------------------------------------
 *  Title    |  R1 on Postgres: migration 0074
 *  Ref      |  spec R1 §5
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  The tier rows survive a restart and clear; an answer
 *           |  keeps the full approved arguments and the "similar" it
 *           |  chose beside the hash; a step's call key is kept and
 *           |  found under its run whatever its number; a run's
 *           |  decision tally is kept on its ledger row.
 *  How      |  A throwaway Postgres (CORE_TEST_DATABASE_URL); skipped
 *           |  without one.
 * ------------------------------------------------------------------
 */

import postgres, { type Sql } from 'postgres';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { PgPermissionStore } from '../../src/permissions/store';
import { DecisionTallies, PgTallyStore } from '../../src/permissions/tally';
import { Autonomy, PgTierRows } from '../../src/permissions/tiers';
import { PgRunLedger } from '../../src/runs/ledger';
import { PgRunStore } from '../../src/runs/store';
import { testOwnerAction } from '../support/ownerAction';
import { uid } from '../support/stores';

const url = inject('pgUrl');
const owner = inject('pgOwner');

describe.skipIf(!url || !owner)('R1 on Postgres', () => {
  let sql: Sql;
  const ws = uid('wsp');
  beforeAll(async () => {
    sql = postgres(url as string, { max: 4, onnotice: () => {} });
    await sql`insert into core.workspaces (id, name, slug) values (${ws}, 'R1 test', ${ws.toLowerCase()})`;
  });
  afterAll(async () => {
    await sql.end({ timeout: 5 });
  });

  it('keeps the tier rows across a restart, and clears one', async () => {
    const thread = uid('thr');
    const notebook = uid('ntb');
    const a = new Autonomy({ rows: new PgTierRows(sql) });
    await a.load('balanced');
    await a.set('thread', thread, 'auto', testOwnerAction());
    await a.set('notebook', notebook, 'manual', testOwnerAction());
    const b = new Autonomy({ rows: new PgTierRows(sql) });
    await b.load('balanced');
    expect(b.for({ threadId: thread, notebookId: notebook })).toMatchObject({
      tier: 'auto',
      scope: 'thread',
    });
    await b.set('thread', thread, null, testOwnerAction());
    const c = new Autonomy({ rows: new PgTierRows(sql) });
    await c.load('balanced');
    expect(c.for({ threadId: thread, notebookId: notebook })).toMatchObject({
      tier: 'manual',
      scope: 'notebook',
    });
  });

  it('keeps the full approved arguments and the similar it chose beside the hash', async () => {
    const perms = new PgPermissionStore(sql);
    const run = await new PgRunStore(sql).create({
      id: uid('run'),
      kind: 'agent',
      traceId: 't'.repeat(32),
      threadId: null,
      messageId: null,
      checkpoint: {},
    });
    const a = await perms.createApproval({
      runId: run.id,
      stepSeq: 1,
      threadId: null,
      callId: uid('call'),
      principal: 'agent:default',
      tool: 'Bash',
      action: 'shell.exec',
      resource: 'shell:pnpm test',
      args: { command: 'pnpm test' },
      argsPreview: { command: 'pnpm test' },
      tier: 'gated',
      suggestions: [],
    });
    const offer = {
      action_pattern: 'shell.exec',
      resource_pattern: 'shell:pnpm test*',
      covers: 'Running pnpm test, with any options',
      scope: 'always' as const,
      tier: 'auto' as const,
      tier_reason: 'Auto, the setting for everywhere',
    };
    expect(
      await perms.resolveApproval(a.id, {
        status: 'approved',
        approvedArgsHash: a.args_hash ?? '',
        approvedArgs: { command: 'pnpm test' },
        similar: offer,
      }),
    ).toBe(true);
    const back = await perms.getApproval(a.id);
    expect(back?.approved_args).toEqual({ command: 'pnpm test' });
    expect(back?.similar).toEqual(offer);
    // The append-only record keeps the hash only.
    const [rec] = await perms.approvalRecords({ runId: a.run_id });
    expect(Object.keys(rec ?? {})).not.toContain('approved_args');
    expect(JSON.stringify(rec)).not.toContain('"command"');
  });

  it('keeps a step’s call key, and finds it under its run whatever its number', async () => {
    const store = new PgRunStore(sql);
    const run = await store.create({
      id: uid('run'),
      kind: 'agent',
      traceId: 't'.repeat(32),
      threadId: null,
      messageId: null,
      checkpoint: {},
    });
    await store.putStep({
      runId: run.id,
      seq: 3,
      kind: 'tool_call',
      idempotencyKey: `${run.id}:3`,
      status: 'in_progress',
      input: {},
      output: null,
      callKey: 'ck:x:0',
    });
    await store.putStep({
      runId: run.id,
      seq: 3,
      kind: 'tool_call',
      idempotencyKey: `${run.id}:3`,
      status: 'succeeded',
      input: {},
      output: 1,
    });
    expect(await store.stepByCallKey(run.id, 'ck:x:0')).toMatchObject({ seq: 3, status: 'succeeded' });
    expect((await store.step(run.id, 3))?.callKey).toBe('ck:x:0');
    expect(await store.stepByCallKey(run.id, 'ck:y:0')).toBeUndefined();
  });

  it('keeps a run’s decision tally on its ledger row', async () => {
    const ledger = new PgRunLedger(sql, ws);
    const runs = new PgRunStore(sql, ledger);
    const run = await runs.create({
      id: uid('run'),
      kind: 'agent',
      traceId: 't'.repeat(32),
      threadId: null,
      messageId: null,
      checkpoint: {},
    });
    const tallies = new DecisionTallies({ store: new PgTallyStore(sql) });
    await tallies.note(run.id, 'model');
    await tallies.note(run.id, 'allowlist');
    await tallies.note(run.id, 'rules', true);
    await tallies.flush();
    const again = new DecisionTallies({ store: new PgTallyStore(sql) });
    expect(await again.get(run.id)).toMatchObject({ total: 3, model: 1, without_model: 2, cap_asks: 1 });
  });
});
