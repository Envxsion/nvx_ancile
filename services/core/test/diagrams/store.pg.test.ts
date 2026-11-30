/**
 * ------------------------------------------------------------------
 *  Title    |  DI1: core.diagrams on Postgres
 *  Ref      |  migrations/0090_diagrams.sql
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  The diagram store against a real database: a spec and
 *           |  its nudges survive a round trip as they were written, an
 *           |  id from another workspace is not found, and a thread
 *           |  purge clears the thread's diagrams.
 *  How      |  Runs only with CORE_TEST_DATABASE_URL (test/support/
 *           |  pg-setup.ts migrates a throwaway database).
 * ------------------------------------------------------------------
 */

import type { DiagramSpec } from '@nvx/contracts';
import postgres, { type Sql } from 'postgres';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { PgDiagramStore } from '../../src/diagrams/store';
import { purgeThreads } from '../../src/threads/purge-plan';
import { uid } from '../support/stores';

const url = inject('pgUrl');
const owner = inject('pgOwner');

const SPEC = {
  title: 'Where a message goes',
  nodes: [
    { id: 'web', label: 'Cockpit', kind: 'service' },
    { id: 'core', label: 'Core', kind: 'service', evidence: { file: 'services/core/src/main.ts', line: 10 } },
  ],
  links: [{ from: 'web', to: 'core', kind: 'calls', label: 'HTTP' }],
  groups: [],
  commit: 'abcdef1',
} as DiagramSpec;

describe.skipIf(!url || !owner)('core.diagrams on Postgres', () => {
  let sql: Sql;
  beforeAll(() => {
    sql = postgres(url as string, { max: 4, onnotice: () => {} });
  });
  afterAll(async () => {
    await sql.end({ timeout: 5 });
  });

  it('keeps a spec and its nudges as they were written, and finds them again', async () => {
    const store = new PgDiagramStore(sql);
    const made = await store.create({
      workspaceId: (owner as { workspaceId: string }).workspaceId,
      threadId: uid('thr'),
      notebookId: null,
      runId: null,
      source: 'model',
      private: true,
      spec: SPEC,
    });
    expect(made.id).toMatch(/^dg_[a-z0-9]{16}$/);
    const ws = (owner as { workspaceId: string }).workspaceId;
    const got = await store.get(made.id, ws);
    expect(got?.spec).toEqual(SPEC);
    expect(got?.private).toBe(true);
    expect(got?.nudges).toEqual({});
    const nudged = await store.setNudges(made.id, ws, { web: { dx: 4.5, dy: -8 } });
    expect(nudged?.nudges).toEqual({ web: { dx: 4.5, dy: -8 } });
    expect((await store.get(made.id, ws))?.nudges).toEqual({ web: { dx: 4.5, dy: -8 } });
  });

  it('does not find a diagram from another workspace, or change its nudges', async () => {
    const store = new PgDiagramStore(sql);
    const made = await store.create({
      workspaceId: (owner as { workspaceId: string }).workspaceId,
      threadId: null,
      notebookId: null,
      runId: null,
      source: 'ancile',
      private: false,
      spec: SPEC,
    });
    expect(await store.get(made.id, 'wsp_someone_else')).toBeNull();
    expect(await store.setNudges(made.id, 'wsp_someone_else', { web: { dx: 1, dy: 1 } })).toBeNull();
    expect((await store.get(made.id, (owner as { workspaceId: string }).workspaceId))?.nudges).toEqual({});
  });

  it('is cleared when the thread is purged, and nothing else is', async () => {
    const store = new PgDiagramStore(sql);
    const ws = (owner as { workspaceId: string }).workspaceId;
    const thread = uid('thr');
    const mine = await store.create({
      workspaceId: ws,
      threadId: thread,
      notebookId: null,
      runId: null,
      source: 'model',
      private: false,
      spec: SPEC,
    });
    const other = await store.create({
      workspaceId: ws,
      threadId: uid('thr'),
      notebookId: null,
      runId: null,
      source: 'model',
      private: false,
      spec: SPEC,
    });
    await purgeThreads(sql, [thread]);
    expect(await store.get(mine.id, ws)).toBeNull();
    expect(await store.get(other.id, ws)).not.toBeNull();
  });
});
