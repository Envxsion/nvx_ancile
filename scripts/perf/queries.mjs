/**
 * ------------------------------------------------------------------
 *  Title    |  Queries per route
 *  Ref      |  EF1 §1 (Reads and writes), §6 · docs/testing.md
 *  ID       |  scripts/perf
 * ------------------------------------------------------------------
 *  Purpose  |  Count the database statements behind each of the main
 *           |  GET routes, and say which routes ask the database more
 *           |  questions the more rows there are (an N+1).
 *  How      |  ROUTES is the fixed list. measureRoutes() asks each
 *           |  route a few times against a quiet counter and keeps the
 *           |  middle count. findGrowth() compares the counts from two
 *           |  fixture sizes: a route whose count rises by at least
 *           |  three and by a quarter is growing with the data.
 *           |  confirmGrowth() asks the routes that seem to grow again,
 *           |  more times: the services run loops of their own (a look
 *           |  for a queued run, a check for an approval that expired),
 *           |  and one that fires while a route is being counted adds
 *           |  its statements to it. Growth that is not there when the
 *           |  route is asked again was one of those, not the route.
 *           |  The counter is a parameter (pg_stat_statements in the
 *           |  harness, a fake in the tests), so the logic is tested
 *           |  without a database.
 * ------------------------------------------------------------------
 */

/**
 * The main GET routes, in the order the Cockpit meets them. `{notebook}`, `{thread}` and `{source}` are filled
 * from the fixture: the notebook and the thread are the biggest ones, so they grow the most between sizes.
 */
export const ROUTES = [
  { id: 'system.health', path: '/system/health' },
  { id: 'system.startup', path: '/system/startup' },
  { id: 'notebooks', path: '/notebooks' },
  { id: 'notebook', path: '/notebooks/{notebook}' },
  { id: 'notebook.sources', path: '/notebooks/{notebook}/sources' },
  { id: 'notebook.notes', path: '/notebooks/{notebook}/notes' },
  { id: 'notebook.scope', path: '/notebooks/{notebook}/scope' },
  { id: 'threads', path: '/threads' },
  { id: 'threads.search', path: '/threads/search?q=fixture' },
  { id: 'threads.trash', path: '/threads/trash' },
  { id: 'thread', path: '/threads/{thread}' },
  { id: 'thread.tree', path: '/threads/{thread}/tree' },
  { id: 'thread.branches', path: '/threads/{thread}/branches' },
  { id: 'thread.path', path: '/threads/{thread}/path' },
  { id: 'thread.context-budget', path: '/threads/{thread}/context-budget' },
  { id: 'thread.scope', path: '/threads/{thread}/scope/effective' },
  { id: 'source', path: '/sources/{source}' },
  { id: 'source.versions', path: '/sources/{source}/versions' },
  { id: 'models', path: '/models' },
  { id: 'engines', path: '/engines' },
  { id: 'routing', path: '/routing' },
  { id: 'flows', path: '/flows' },
  { id: 'notifications', path: '/notifications' },
  { id: 'activity', path: '/activity' },
  { id: 'approvals', path: '/approvals' },
  { id: 'memory.files', path: '/memory/files' },
  { id: 'memory.proposals', path: '/memory/proposals' },
  { id: 'memory.log', path: '/memory/log' },
  { id: 'storage', path: '/storage' },
  { id: 'usage', path: '/usage' },
  { id: 'traces', path: '/traces' },
  { id: 'mcp.servers', path: '/mcp/servers' },
  { id: 'automations', path: '/automations' },
  { id: 'permissions.decisions', path: '/permissions/decisions' },
  { id: 'trash', path: '/trash' },
  { id: 'knowledge.storage', path: '/knowledge/storage' },
  { id: 'license', path: '/license' },
];

/** `{notebook}` and the like, filled from the fixture's ids. */
export function fillPath(path, ids) {
  return path.replace(/\{(\w+)\}/g, (_, k) => encodeURIComponent(ids[k] ?? ''));
}

const median = (xs) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
};

/**
 * Ask every route `repeats` times and keep the middle count (a stray background query in one asking does not
 * move it). `get(path)` answers `{ status, ms }`; `count(fn)` runs `fn` and answers
 * `{ value, statements, writes, dbMs, top }`.
 */
export async function measureRoutes({ routes = ROUTES, ids, get, count, repeats = 3 }) {
  const out = [];
  for (const route of routes) {
    const path = fillPath(route.path, ids);
    // The first call pays for connections and cold caches; it is not counted.
    await get(path);
    const runs = [];
    for (let i = 0; i < repeats; i++) {
      const run = await count(() => get(path));
      runs.push({ ...run, status: run.value.status, ms: run.value.ms });
    }
    const mid = [...runs].sort((a, b) => a.statements - b.statements)[Math.floor(runs.length / 2)];
    out.push({
      id: route.id,
      path,
      status: mid.status,
      statements: mid.statements,
      writes: Math.min(...runs.map((r) => r.writes)),
      dbMs: median(runs.map((r) => r.dbMs)),
      ms: median(runs.map((r) => r.ms)),
      top: mid.top,
    });
  }
  return out;
}

/**
 * The routes that seem to grow, asked again at the larger size, `repeats` times each, and judged again. A route
 * that really asks more as the data grows asks more every time; a loop of the service's own that fired in the
 * wrong moment does not.
 */
export async function confirmGrowth({
  small,
  large,
  ids,
  get,
  count,
  routes = ROUTES,
  repeats = 7,
  growth = GROWTH,
}) {
  const seemed = findGrowth(small, large, growth);
  if (!seemed.length) return { large, found: [], dropped: [] };
  const ask = routes.filter((r) => seemed.some((f) => f.id === r.id));
  const again = new Map(
    (await measureRoutes({ routes: ask, ids, get, count, repeats })).map((r) => [r.id, r]),
  );
  const merged = large.map((r) => again.get(r.id) ?? r);
  const found = findGrowth(small, merged, growth);
  return {
    large: merged,
    found,
    dropped: seemed.filter((s) => !found.some((f) => f.id === s.id)).map((s) => s.id),
  };
}

/** Growth that counts: at least this many more statements, and at least this share more. */
export const GROWTH = { minMore: 3, minShare: 0.25 };

/**
 * Which routes ask the database more as the data grows. `small` and `large` are measureRoutes() results for two
 * fixture sizes. Routes that did not answer 2xx at both sizes are left out: their count says nothing.
 */
export function findGrowth(small, large, growth = GROWTH) {
  const bySmall = new Map(small.map((r) => [r.id, r]));
  const found = [];
  for (const l of large) {
    const s = bySmall.get(l.id);
    if (!s || s.status >= 300 || l.status >= 300) continue;
    const more = l.statements - s.statements;
    if (more >= growth.minMore && l.statements >= s.statements * (1 + growth.minShare)) {
      const repeated = l.top[0];
      found.push({
        id: l.id,
        path: l.path,
        small: s.statements,
        large: l.statements,
        more,
        // The statement run most often is usually the one inside the loop.
        repeated: repeated ? { calls: repeated.calls, query: repeated.query } : null,
      });
    }
  }
  return found.sort((a, b) => b.more - a.more);
}
