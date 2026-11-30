/**
 * ------------------------------------------------------------------
 *  Title    |  The fixture workspace
 *  Ref      |  EF1 §2 · docs/testing.md (Efficiency budgets)
 *  ID       |  scripts/perf
 * ------------------------------------------------------------------
 *  Purpose  |  A small workspace for `pnpm perf` to measure against,
 *           |  made in two sizes so a route whose database work grows
 *           |  with the data shows up. The states gallery's fixtures
 *           |  live in the browser (no Core behind them), so this one
 *           |  is made through Core's own API, as a person would.
 *  How      |  grow() brings a workspace up to a size: small is 3
 *           |  notebooks, 20 threads, 10 sources and 9 notes; large is
 *           |  three times that. It only adds, so the same notebook and
 *           |  thread that were measured at the small size are the ones
 *           |  that have grown at the large one. Threads answer with
 *           |  the offline test model (`/say …`), the first thread has a
 *           |  regenerated reply (a branch), and sources are plain text
 *           |  that Knowledge reads and indexes.
 *  Note     |  Everything is original filler about a made-up garden
 *           |  project; nothing in it is real data.
 * ------------------------------------------------------------------
 */

import { sleep } from '../lib.mjs';

export const SIZES = {
  small: { notebooks: 3, threads: 20, sources: 10, notes: 9 },
  large: { notebooks: 9, threads: 60, sources: 30, notes: 27 },
};

const TOPICS = [
  'raised beds',
  'compost',
  'rainwater',
  'seed saving',
  'pruning',
  'soil tests',
  'pollinators',
  'greenhouse',
  'paths and edging',
];

const sentence = (topic, n) =>
  `Notes on ${topic}, part ${n}: keep a record of what was done, what it cost and what came up, so the next season starts from facts rather than memory.`;

const paragraph = (topic, n, sentences = 6) =>
  Array.from({ length: sentences }, (_, i) => sentence(topic, n + i)).join(' ');

/** An empty fixture. */
export const emptyFixture = () => ({ notebooks: [], threads: [], sources: [], notes: [], messages: 0 });

/** The part of the fixture a report quotes. */
export const describeFixture = (f) => ({
  notebooks: f.notebooks.length,
  threads: f.threads.length,
  messages: f.messages,
  sources: f.sources.length,
  notes: f.notes.length,
});

async function waitFor(what, test, { timeoutMs = 90_000, every = 400 } = {}) {
  const until = Date.now() + timeoutMs;
  for (;;) {
    const v = await test();
    if (v) return v;
    if (Date.now() > until) throw new Error(`Timed out waiting for ${what}.`);
    await sleep(every);
  }
}

/** One turn: a user message and the offline model's answer, finished. Returns the assistant message id. */
async function turn(api, threadId, parentId, text) {
  const sent = await api.need('POST', `/threads/${threadId}/messages`, {
    parent_id: parentId,
    parts: [{ type: 'text', text: `/say ${text}` }],
    model: 'offline/test',
  });
  const run = await waitFor(`the answer in ${threadId}`, async () => {
    const r = await api.get(`/runs/${sent.run_id}`);
    return ['succeeded', 'failed', 'cancelled'].includes(r.json?.status) ? r.json : null;
  });
  if (run.status !== 'succeeded') throw new Error(`The offline model's turn ended ${run.status}.`);
  return { head: sent.assistant_message_id, user: sent.user_message_id };
}

/** Run `fn` over `items`, `width` at a time. */
async function inBatches(items, width, fn) {
  for (let i = 0; i < items.length; i += width) await Promise.all(items.slice(i, i + width).map(fn));
}

/** Bring the workspace up to `size`, adding only what is missing. Mutates and returns `fixture`. */
export async function grow(api, fixture, size, log = () => {}) {
  const want = SIZES[size];

  // Notebooks first: everything else lands in them, round-robin, so the first notebook is the biggest.
  while (fixture.notebooks.length < want.notebooks) {
    const i = fixture.notebooks.length;
    const topic = TOPICS[i % TOPICS.length];
    const nb = await api.need('POST', '/notebooks', {
      title: `Garden project ${i + 1}: ${topic}`,
      description: `A made-up notebook about ${topic}, for measuring.`,
    });
    fixture.notebooks.push({ id: nb.id, topic });
  }
  const notebookAt = (i) => fixture.notebooks[i % fixture.notebooks.length];

  // Threads. The first one is long and has a regenerated reply, so tree, branches and path have something to do.
  const newThreads = [];
  while (fixture.threads.length < want.threads) {
    const i = fixture.threads.length;
    const nb = notebookAt(i);
    const t = await api.need('POST', '/threads', {
      title: `Fixture thread ${i + 1}: ${nb.topic}`,
      notebook_id: nb.id,
    });
    const entry = { id: t.id, notebook: nb.id, head: null, topic: nb.topic, index: i };
    fixture.threads.push(entry);
    newThreads.push(entry);
  }
  log(`  ${newThreads.length} threads`);
  await inBatches(newThreads, 5, async (t) => {
    const turns = t.index === 0 ? 4 : 1 + (t.index % 3);
    let parent = null;
    for (let n = 0; n < turns; n++) {
      const r = await turn(api, t.id, parent, paragraph(t.topic, n, 3));
      parent = r.head;
      fixture.messages += 2;
    }
    t.head = parent;
  });

  // The first thread keeps growing between sizes: more turns, and one regenerated reply each time.
  const focus = fixture.threads[0];
  if (focus) {
    const extra = size === 'large' ? 6 : 0;
    let parent = focus.head;
    for (let n = 0; n < extra; n++) {
      const r = await turn(api, focus.id, parent, paragraph(focus.topic, 40 + n, 3));
      parent = r.head;
      fixture.messages += 2;
    }
    focus.head = parent;
    if (!focus.regenerated || size === 'large') {
      const regen = await api.call('POST', `/messages/${focus.head}/regenerate`, { model: 'offline/test' });
      if (regen.ok) {
        const run = regen.json?.run_id;
        if (run)
          await waitFor('the regenerated reply', async () => {
            const r = await api.get(`/runs/${run}`);
            return ['succeeded', 'failed', 'cancelled'].includes(r.json?.status);
          });
        fixture.messages += 1;
        focus.regenerated = true;
      }
    }
  }

  // Sources: plain text Knowledge reads and indexes.
  const newSources = [];
  while (fixture.sources.length < want.sources) {
    const i = fixture.sources.length;
    const nb = notebookAt(i);
    const s = await api.need('POST', '/sources', {
      kind: 'text',
      title: `Garden source ${i + 1}: ${nb.topic}`,
      text: `# ${nb.topic}\n\n${paragraph(nb.topic, i, 12)}\n\n${paragraph(nb.topic, i + 20, 12)}`,
      notebook_id: nb.id,
    });
    const entry = { id: s.id, notebook: nb.id };
    newSources.push(entry);
    fixture.sources.push(entry);
  }
  log(`  ${newSources.length} sources`);
  await inBatches(newSources, 5, async (s) => {
    await waitFor(
      `source ${s.id} to be read`,
      async () => {
        const r = await api.get(`/sources/${s.id}`);
        return ['ready', 'failed'].includes(r.json?.status);
      },
      { timeoutMs: 120_000, every: 700 },
    );
  });

  // Notes.
  while (fixture.notes.length < want.notes) {
    const i = fixture.notes.length;
    const nb = notebookAt(i);
    const note = await api.need('POST', `/notebooks/${nb.id}/notes`, {
      title: `Fixture note ${i + 1}`,
      content_md: `## ${nb.topic}\n\n${paragraph(nb.topic, i, 4)}\n`,
    });
    fixture.notes.push({ id: note.id, notebook: nb.id });
  }
  return fixture;
}

/** The ids the route list is filled from: the biggest notebook, the longest thread, a source. */
export const routeIds = (fixture) => ({
  notebook: fixture.notebooks[0]?.id,
  thread: fixture.threads[0]?.id,
  source: fixture.sources[0]?.id,
});

/**
 * Is Knowledge still writing the one-line context for each passage of what the fixture added? That is a job of
 * its own that runs when the computer is quiet, one batch at a time, for as long as passages are waiting: work,
 * not rest. `waiting` and `working` mean passages are still owed a line; `done`, `off`, `limit` and `no_model`
 * mean nothing will run.
 */
export async function backgroundWorkLeft(api) {
  try {
    const r = await api.get('/knowledge/embeddings');
    const state = r.json?.context?.state;
    return state === 'working' || state === 'waiting';
  } catch {
    return false;
  }
}

/**
 * Wait until the services have stopped working on their own: no run is active, every source has been read,
 * `also` (if given) says no background job is left, and the database sees almost nothing for two stretches in a
 * row. An idle Core and Knowledge send the database no statements of their own except now and then a read, so
 * quiet is a few statements a second at the most. Titles, indexing and tidy-up that follow the fixture must not
 * be counted as rest. Resolves true when quiet, false when the time ran out.
 */
export async function waitQuiet(
  counter,
  { idlePerSecond = 3, windowMs = 4000, timeoutMs = 300_000, also = async () => false } = {},
) {
  const until = Date.now() + timeoutMs;
  const busy = async () => {
    try {
      const [{ n }] = await counter.sql`
        select (select count(*) from core.runs where status in ('queued', 'running', 'waiting_approval', 'waiting_compute'))
             + (select count(*) from knowledge.sources where status not in ('ready', 'failed')) as n`;
      return Number(n) > 0 || (await also());
    } catch {
      return false;
    }
  };
  let calm = 0;
  while (Date.now() < until) {
    await counter.reset();
    await sleep(windowMs);
    const { statements } = await counter.read(1);
    calm = statements <= (idlePerSecond * windowMs) / 1000 && !(await busy()) ? calm + 1 : 0;
    if (calm >= 2) return true;
  }
  return false;
}
