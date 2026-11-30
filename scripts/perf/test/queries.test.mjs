/**
 * ------------------------------------------------------------------
 *  Title    |  Queries per route
 *  Ref      |  EF1 §6 · docs/testing.md (Efficiency budgets)
 *  ID       |  scripts/perf
 * ------------------------------------------------------------------
 *  Purpose  |  The check for N+1 can fail: a route that runs one more
 *           |  statement for every row it returns is caught when the
 *           |  fixture grows, and routes that do a fixed amount of
 *           |  work, or whose work is capped by a page, are not.
 *  How      |  A real HTTP server stands in for Core. Each of its
 *           |  routes does its "database work" through a counting
 *           |  stand-in for the database, so measureRoutes() and
 *           |  findGrowth() run exactly as they do against Core and
 *           |  pg_stat_statements.
 * ------------------------------------------------------------------
 */

import { createServer } from 'node:http';
import { afterEach, describe, expect, it } from 'vitest';
import { confirmGrowth, fillPath, findGrowth, GROWTH, measureRoutes, ROUTES } from '../queries.mjs';

/** A "Core" whose routes ask a counted "database" different numbers of questions. */
function fakeCore() {
  let rows = 3;
  let blips = 0;
  let statements = 0;
  const seen = new Map();
  const db = (text) => {
    statements++;
    seen.set(text, (seen.get(text) ?? 0) + 1);
  };
  const routes = {
    // The same three questions however much data there is.
    '/flat': () => {
      db('select * from threads');
      db('select * from notebooks');
      db('select count(*) from sources');
    },
    // One question for the list, then one more for every row in it: the N+1.
    '/n1': () => {
      db('select * from items');
      for (let i = 0; i < rows; i++) db('select * from owners where id = $1');
    },
    // The N+1 shape, but a page holds five rows at most, so the work stops growing.
    '/paged': () => {
      db('select * from items limit 5');
      for (let i = 0; i < Math.min(rows, 5); i++) db('select * from owners where id = $1');
    },
    // The service's own loop fires while the route is counted: four statements, in the askings that `blipFor`
    // names, at the large size only. Not the route's work, and gone when it is asked again.
    '/blip': () => {
      db('select * from things');
      if (rows > 3 && blips > 0) {
        blips--;
        for (let i = 0; i < 4; i++) db(`select ${i} from a_loop_of_the_services_own`);
      }
    },
    // Grows by two as the data grows: under the threshold of three.
    '/slow-creep': () => {
      db('select 1 from a');
      db('select 2 from b');
      if (rows > 3) {
        db('select 3 from c');
        db('select 4 from d');
      }
    },
  };
  const server = createServer((req, res) => {
    const route = routes[req.url ?? ''];
    if (!route) {
      res.statusCode = 404;
      res.end('{}');
      return;
    }
    route();
    res.end('{}');
  });
  return {
    server,
    setRows: (n) => {
      rows = n;
    },
    /** The next `n` askings of /blip include a loop of the service's own. */
    blipFor: (n) => {
      blips = n;
    },
    /** The harness's counter: run `fn`, say how many statements the "database" saw meanwhile. */
    count: async (fn) => {
      statements = 0;
      seen.clear();
      const value = await fn();
      const top = [...seen.entries()].sort((a, b) => b[1] - a[1]).map(([query, calls]) => ({ calls, query }));
      return { value, statements, writes: 0, dbMs: 0, top };
    },
  };
}

let core;
afterEach(() => new Promise((resolve) => core?.server.close(resolve)));

async function measureAt(rows, ids = {}) {
  core.setRows(rows);
  const { port } = core.server.address();
  const get = async (path) => {
    const t = performance.now();
    const res = await fetch(`http://127.0.0.1:${port}${path}`);
    await res.text();
    return { status: res.status, ms: performance.now() - t };
  };
  const routes = [
    { id: 'flat', path: '/flat' },
    { id: 'n1', path: '/n1' },
    { id: 'paged', path: '/paged' },
    { id: 'creep', path: '/slow-creep' },
    { id: 'missing', path: '/nothing-here' },
  ];
  return measureRoutes({ routes, ids, get, count: core.count });
}

async function start() {
  core = fakeCore();
  await new Promise((resolve) => core.server.listen(0, '127.0.0.1', resolve));
}

describe('queries per route', () => {
  it('catches a planted N+1: the route that asks once more for every row', async () => {
    await start();
    const small = await measureAt(3);
    const large = await measureAt(12);
    expect(small.find((r) => r.id === 'n1')?.statements).toBe(4);
    expect(large.find((r) => r.id === 'n1')?.statements).toBe(13);

    const found = findGrowth(small, large);
    expect(found.map((f) => f.id)).toEqual(['n1']);
    expect(found[0]).toMatchObject({ small: 4, large: 13, more: 9 });
    // It names the statement inside the loop, so the fix has somewhere to start.
    expect(found[0].repeated).toEqual({ calls: 12, query: 'select * from owners where id = $1' });
  });

  it('is not fooled by a route that does a fixed amount of work', async () => {
    await start();
    const small = await measureAt(3);
    const large = await measureAt(30);
    expect(findGrowth(small, large).map((f) => f.id)).not.toContain('flat');
  });

  it('leaves out a route whose work is capped by its page, and one that grows by less than three', async () => {
    await start();
    const small = await measureAt(3);
    const large = await measureAt(30);
    const ids = findGrowth(small, large).map((f) => f.id);
    expect(ids).not.toContain('paged'); // 4 to 6: two more, under the threshold
    expect(ids).not.toContain('creep');
    expect(GROWTH.minMore).toBe(3);
  });

  it('does not count a route that did not answer', async () => {
    await start();
    const small = await measureAt(3);
    const large = await measureAt(30);
    const missing = large.find((r) => r.id === 'missing');
    expect(missing?.status).toBe(404);
    expect(findGrowth(small, large).map((f) => f.id)).not.toContain('missing');
  });

  it('finds nothing when the planted route is fixed', async () => {
    await start();
    const small = await measureAt(3);
    const large = await measureAt(3);
    expect(findGrowth(small, large)).toEqual([]);
  });

  it('asks again about a route that seems to grow: a real N+1 is still there, a loop that fired in the wrong moment is not', async () => {
    await start();
    const { port } = core.server.address();
    const get = async (path) => {
      const t = performance.now();
      const res = await fetch(`http://127.0.0.1:${port}${path}`);
      await res.text();
      return { status: res.status, ms: performance.now() - t };
    };
    const routes = [
      { id: 'flat', path: '/flat' },
      { id: 'n1', path: '/n1' },
      { id: 'paged', path: '/paged' },
      { id: 'blip', path: '/blip' },
    ];
    core.setRows(3);
    const small = await measureRoutes({ routes, ids: {}, get, count: core.count });
    core.setRows(12);
    // One uncounted asking per route comes first, then three counted: the loop fires in all three counted ones.
    core.blipFor(4);
    const large = await measureRoutes({ routes, ids: {}, get, count: core.count });
    // Counted once, the blip looks just like the planted N+1.
    expect(
      findGrowth(small, large)
        .map((f) => f.id)
        .sort(),
    ).toEqual(['blip', 'n1']);
    // Asked again, only the route that really asks more as the data grows still does.
    const confirmed = await confirmGrowth({
      small,
      large,
      ids: {},
      get,
      count: core.count,
      routes,
      repeats: 5,
    });
    expect(confirmed.found.map((f) => f.id)).toEqual(['n1']);
    expect(confirmed.dropped).toEqual(['blip']);
    expect(confirmed.found[0]).toMatchObject({ small: 4, large: 13 });
  });

  it('asks nothing again when nothing seems to grow', async () => {
    await start();
    const { port } = core.server.address();
    let asked = 0;
    const get = async (path) => {
      asked++;
      const res = await fetch(`http://127.0.0.1:${port}${path}`);
      await res.text();
      return { status: res.status, ms: 1 };
    };
    const routes = [{ id: 'flat', path: '/flat' }];
    core.setRows(3);
    const small = await measureRoutes({ routes, ids: {}, get, count: core.count });
    core.setRows(30);
    const large = await measureRoutes({ routes, ids: {}, get, count: core.count });
    const before = asked;
    const confirmed = await confirmGrowth({ small, large, ids: {}, get, count: core.count, routes });
    expect(confirmed.found).toEqual([]);
    expect(asked).toBe(before);
  });

  it('keeps the middle count, so one stray background statement does not move it', async () => {
    let call = 0;
    const out = await measureRoutes({
      routes: [{ id: 'x', path: '/x' }],
      ids: {},
      get: async () => ({ status: 200, ms: 1 }),
      // The first counted asking has a stray statement; the other two do not.
      count: async (fn) => ({
        value: await fn(),
        statements: call++ === 0 ? 9 : 4,
        writes: 0,
        dbMs: 0,
        top: [],
      }),
    });
    expect(out[0].statements).toBe(4);
  });
});

describe('the route list', () => {
  it('fills the ids of the fixture into a path', () => {
    expect(fillPath('/notebooks/{notebook}/sources', { notebook: 'nbk_1' })).toBe('/notebooks/nbk_1/sources');
    expect(fillPath('/threads/{thread}', { thread: 'a b' })).toBe('/threads/a%20b');
  });

  it('has an id for every route, and no id twice', () => {
    const ids = ROUTES.map((r) => r.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).toEqual(expect.arrayContaining(['notebooks', 'threads', 'thread.tree', 'models']));
  });
});
