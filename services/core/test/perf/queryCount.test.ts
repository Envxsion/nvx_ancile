/**
 * ------------------------------------------------------------------
 *  Title    |  Query counts per route (N+1)
 *  Ref      |  EF1 §1 (Reads and writes), §6 · docs/testing.md
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Two routes asked for one thing per notebook: /notebooks
 *           |  asked Knowledge for each notebook's count, and
 *           |  /memory/files asked the database whether each notebook
 *           |  was private. Both now ask once. These tests hold that,
 *           |  and show the check can fail: a planted N+1 is caught.
 *  How      |  The real stores on the throwaway Postgres, with a client
 *           |  that counts every statement it sends, at 3 notebooks and
 *           |  at 9. A route that asks more questions the more rows
 *           |  there are (growsWithData, the rule `pnpm perf` uses)
 *           |  fails. The planted N+1 is the old code written out.
 * ------------------------------------------------------------------
 */
import { Hono } from 'hono';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import type { KnowledgeClient } from '../../src/knowledge/client';
import { notebookLookup } from '../../src/memory/notebookLookup';
import { MemoryNotebookRepo, type NotebookRecord, PgNotebookRepo } from '../../src/notebooks/repo';
import { notebookRoutes } from '../../src/notebooks/routes';
import { errorHandler } from '../../src/obs/errors';
import { MemoryScopeStore, PgScopeStore } from '../../src/scopes';
import { PgThreadRepo } from '../../src/threads/repo';
import { type CountingSql, countingSql, growsWithData } from '../support/queryCount';
import { uid } from '../support/stores';

const SMALL = 3;
const LARGE = 9;

/** A Knowledge that answers every question and counts them. */
function countingKn() {
  const asked: string[] = [];
  const answer = async <T>(path: string): Promise<T> => {
    asked.push(path.split('?')[0] ?? path);
    if (path.startsWith('/notebooks/source-counts')) return {} as T;
    return { sources: 1, ready: 1, chunks: 4 } as T;
  };
  const kn = {
    get: answer,
    post: answer,
    put: answer,
    patch: answer,
    del: async () => undefined,
    stream: async () => new Response('{}'),
  } as unknown as KnowledgeClient;
  return { kn, asked };
}

describe('growsWithData is the rule pnpm perf uses', () => {
  it('flags a count that rises by three and by a quarter, and not a fixed one or a small creep', () => {
    expect(growsWithData(4, 13)).toBe(true);
    expect(growsWithData(7, 12)).toBe(true);
    expect(growsWithData(3, 3)).toBe(false);
    expect(growsWithData(4, 6)).toBe(false);
    expect(growsWithData(20, 22)).toBe(false);
  });
});

describe('a planted N+1 is caught', () => {
  it('fails the check: one question for the list, then one more for every notebook in it', async () => {
    const scopes = new MemoryScopeStore();
    const notebooks = new MemoryNotebookRepo();
    let asked = 0;
    const counted = {
      isPrivate: async (id: string) => {
        asked++;
        return scopes.isPrivate(id);
      },
    };
    const naive = async (n: number) => {
      asked = 0;
      for (let i = 0; i < n; i++)
        await notebooks.create({ id: uid('nbk'), workspace_id: 'wsp_planted', title: `Planted ${i}` });
      const list = await notebooks.list('wsp_planted');
      asked++; // the list
      await Promise.all(list.map((nb) => counted.isPrivate(nb.id))); // the loop
      return asked;
    };
    const small = await naive(SMALL);
    const large = await naive(LARGE - SMALL); // six more in the same workspace: nine in all
    expect(small).toBe(SMALL + 1);
    expect(large).toBe(LARGE + 1);
    expect(growsWithData(small, large)).toBe(true);
  });
});

const pgUrl = inject('pgUrl');
const owner = inject('pgOwner');

describe.skipIf(!pgUrl || !owner)('the real routes on Postgres', () => {
  let db: CountingSql;

  beforeAll(() => {
    db = countingSql(pgUrl as string);
  });
  afterAll(async () => {
    await db.end();
  });

  /**
   * Make `n` more notebooks, each with a thread and a note, in the owner's workspace; say which they are. (Other
   * test files share this database and make and delete notebooks of their own meanwhile, so what a test judges
   * is its own: the statements, and the notebooks it made.)
   */
  async function grow(n: number, private_ = false) {
    const made: NotebookRecord[] = [];
    const ws = (owner as { workspaceId: string }).workspaceId;
    const notebooks = new PgNotebookRepo(db.sql);
    const threads = new PgThreadRepo(db.sql);
    const scopes = new PgScopeStore(db.sql);
    for (let i = 0; i < n; i++) {
      const nb = await notebooks.create({ id: uid('nbk'), workspace_id: ws, title: `Count ${uid('t')}` });
      await threads.createThread({ id: uid('thr'), workspace_id: ws, notebook_id: nb.id, title: 'T' });
      await notebooks.createNote({
        id: uid('not'),
        notebook_id: nb.id,
        kind: 'human',
        title: 'n',
        content_md: 'x',
      });
      if (private_ && i % 2 === 0) await scopes.setPrivate(nb.id, true);
      made.push(nb);
    }
    return made;
  }

  async function notebookList() {
    const ws = (owner as { workspaceId: string }).workspaceId;
    const { kn, asked } = countingKn();
    const app = new Hono();
    app.onError(errorHandler);
    app.route(
      '/',
      notebookRoutes({
        workspaceId: ws,
        notebooks: new PgNotebookRepo(db.sql),
        threads: new PgThreadRepo(db.sql),
        kn,
      }) as unknown as Hono,
    );
    // The first call pays for connections and cold caches; it is not counted (as pnpm perf does).
    await app.request('/notebooks');
    asked.length = 0;
    const run = await db.measure(async () => {
      const res = await app.request('/notebooks');
      expect(res.status).toBe(200);
      return (await res.json()) as { items: unknown[] };
    });
    return {
      statements: run.statements,
      knowledge: asked.length,
      rows: run.value.items.length,
      repeated: run.repeated,
    };
  }

  it('GET /notebooks asks the database and Knowledge the same questions at 3 notebooks and at 9', async () => {
    await grow(SMALL);
    const small = await notebookList();
    await grow(LARGE - SMALL);
    const large = await notebookList();
    expect(small.rows).toBeGreaterThanOrEqual(SMALL);
    expect(large.rows).toBeGreaterThanOrEqual(LARGE);
    // The list, the thread counts and the note counts: three statements however many notebooks there are.
    expect(large.statements).toBe(small.statements);
    expect(small.statements).toBeLessThanOrEqual(3);
    // Knowledge is asked once for every notebook's count, not once for each.
    expect(small.knowledge).toBe(1);
    expect(large.knowledge).toBe(1);
    expect(growsWithData(small.statements + small.knowledge, large.statements + large.knowledge)).toBe(false);
  });

  async function memoryFileLookup() {
    const ws = (owner as { workspaceId: string }).workspaceId;
    const lookup = notebookLookup({
      workspaceId: ws,
      notebooks: new PgNotebookRepo(db.sql),
      scopes: new PgScopeStore(db.sql),
    });
    await lookup();
    const run = await db.measure(lookup);
    return { statements: run.statements, rows: run.value.length, value: run.value, repeated: run.repeated };
  }

  it('the privacy lookup behind /memory/files asks one question for every notebook, not one each', async () => {
    await grow(SMALL, true);
    const small = await memoryFileLookup();
    await grow(LARGE - SMALL, true);
    const large = await memoryFileLookup();
    expect(small.rows).toBeGreaterThanOrEqual(SMALL);
    expect(large.rows).toBeGreaterThanOrEqual(LARGE);
    expect(small.statements).toBe(2);
    expect(large.statements).toBe(2);
    expect(growsWithData(small.statements, large.statements)).toBe(false);
    // It still tells private from not: every second notebook above was made private.
    expect(large.value.some((n) => n.private)).toBe(true);
    expect(large.value.some((n) => !n.private)).toBe(true);
  });

  it('would catch the old lookup: one privacy question for each notebook', async () => {
    const mine = await grow(SMALL);
    const old = async () => {
      const scopes = new PgScopeStore(db.sql);
      const run = async () =>
        Promise.all(
          mine.map(async (n) => ({
            id: n.id,
            slug: n.slug,
            title: n.title,
            private: await scopes.isPrivate(n.id),
          })),
        );
      await run();
      return db.measure(run);
    };
    const small = await old();
    mine.push(...(await grow(LARGE - SMALL)));
    const large = await old();
    expect(small.statements).toBe(SMALL);
    expect(large.statements).toBe(LARGE);
    expect(growsWithData(small.statements, large.statements)).toBe(true);
    expect(large.repeated?.query).toContain('select private from core.notebooks where id =');
  });
});
