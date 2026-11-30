/**
 * ------------------------------------------------------------------
 *  Title    |  A generated workspace for browser checks
 *  Ref      |  UI glitch pass (25 Nov) · scripts/perf-long-thread.mjs
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Answer Core's API inside the browser from a generated
 *           |  workspace, so a check can open the Cockpit's own screens
 *           |  with a long imported thread (mixed message shapes), a
 *           |  long rail and a few notebooks, and nothing is read from
 *           |  a real workspace or sent to a model.
 *  How      |    const ws = workspace({ turns: 175, rail: 400 });
 *           |    await serve(page, ws);          // before page.goto
 *           |    await page.goto(`${base}/t/${ws.THREAD}`);
 *           |  The thread mixes what a Claude Code import holds: long
 *           |  markdown (lists, a table, a quote, code), a long paste
 *           |  that is clamped, tool groups of six steps, an image, and
 *           |  a compaction divider with its summary.
 *  Note     |  A call the generator does not model is a 404 in Core's
 *           |  own error shape, as in the gallery. Every route is
 *           |  answered here, never by a Core, so pointing a dev
 *           |  server's proxy at a closed port is safe.
 * ------------------------------------------------------------------
 */

const iso = (i) => new Date(Date.UTC(2026, 10, 1, 0, 0, i)).toISOString();

/** A small SVG as an image, so its height is known only once it has loaded. */
const IMG = `data:image/svg+xml;utf8,${encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" width="640" height="320"><rect width="640" height="320" fill="#446"/></svg>',
)}`;

const LIST = [
  '## What changed',
  '',
  ...Array.from(
    { length: 18 },
    (_, i) =>
      `- point ${i + 1}: a long line that wraps over more than one row in a narrow column, with \`code\` and a [link](https://example.com)`,
  ),
  '',
  '1. first step with a nested list',
  '   - nested a',
  '   - nested b with enough words to wrap in a narrow column so the item is two lines tall',
  '2. second step',
  '',
  '| name | value | note |',
  '|---|---|---|',
  ...Array.from(
    { length: 6 },
    (_, i) => `| row ${i} | ${i * 7} | a note that is a little longer than the others |`,
  ),
  '',
  '> a quote that wraps over a couple of lines so the block has a believable height when it is drawn in full.',
  '',
  '```ts',
  ...Array.from({ length: 10 }, (_, i) => `export const value${i} = compute(${i}, "text ${i}");`),
  '```',
  'A closing paragraph.',
].join('\n');

const TITLES = [
  'compare notion vs obsidian',
  'drift in the importer',
  'quarterly report outline',
  'postgres index review',
  'travel plan for lisbon',
  'terminal colours not showing',
  'kubernetes on a raspberry pi',
  'tax return questions',
  'recipe ideas for the week',
  'onboarding flow copy',
];

export function workspace({ turns = 175, rail = 400 } = {}) {
  const THREAD = 'thr_overlap';
  const msg = (i, role, parts, provenance = {}) => ({
    id: `m${i}`,
    thread_id: THREAD,
    parent_id: i ? `m${i - 1}` : null,
    role,
    model_id: role === 'assistant' ? 'offline/echo' : null,
    requested_model_id: null,
    status: 'complete',
    edit_of_id: null,
    provenance,
    usage: null,
    run_id: null,
    trace_id: '0'.repeat(32),
    created_at: iso(i),
    parts,
  });

  const MSGS = [];
  let n = 0;
  const push = (role, parts, prov) => MSGS.push(msg(n++, role, parts, prov));
  for (let t = 0; t < turns; t++) {
    const shape = t % 7;
    push('user', [
      {
        type: 'text',
        text:
          shape === 3
            ? `Question ${t + 1}: ${'a long pasted paragraph that goes on and on. '.repeat(40)}`
            : `Question ${t + 1}: how does the importer page a long transcript?`,
      },
    ]);
    if (shape === 2 || shape === 5) {
      // A tool group: six steps, then the answer.
      const parts = [{ type: 'text', text: `Looking into it (${t + 1}).` }];
      for (let k = 0; k < 6; k++) {
        parts.push({
          type: 'tool_call',
          call_id: `c${t}_${k}`,
          tool: 'Read',
          args: { file_path: `src/file${k}.ts` },
        });
        parts.push({
          type: 'tool_result',
          call_id: `c${t}_${k}`,
          ok: true,
          result: `line 1\nline 2 of file ${k}`,
          duration_ms: 3800,
        });
      }
      parts.push({ type: 'text', text: `Here is what I found.\n\n${LIST}` });
      push('assistant', parts);
    } else if (shape === 4) {
      push('assistant', [
        { type: 'text', text: `Answer ${t + 1} with a picture.\n\n${LIST}` },
        { type: 'image', url: IMG, mime: 'image/svg+xml', alt: 'a picture', width: 640, height: 320 },
      ]);
    } else {
      push('assistant', [{ type: 'text', text: `Answer ${t + 1}.\n\n${LIST}` }]);
    }
    if (shape === 6) {
      // Claude Code compacted its context here: the divider and what came before.
      push(
        'user',
        [
          {
            type: 'text',
            text: `The conversation so far: ${'a summary sentence that is long. '.repeat(30)}\n\n- one\n- two\n- three`,
          },
        ],
        { claude_code: { kind: 'compact_boundary' } },
      );
    }
  }

  const thread = (id, i) => ({
    id,
    title: id === THREAD ? 'A long imported session' : `${TITLES[i % TITLES.length]} ${i}`,
    notebook_id: i % 5 === 0 ? `nb_${i % 4}` : null,
    active_head_id: null,
    settings: {},
    pinned_at: i < 3 ? iso(i) : null,
    archived_at: null,
    created_at: iso(0),
    updated_at: new Date(Date.UTC(2026, 10, 24) - i * 3_600_000).toISOString(),
  });
  const summaries = [
    { ...thread(THREAD, 0), branches: 1, live: false },
    ...Array.from({ length: rail - 1 }, (_, i) => ({
      ...thread(`thr_${i + 1}`, i + 1),
      branches: 1,
      live: false,
    })),
  ];
  const notebooks = [0, 1, 2, 3].map((i) => ({
    id: `nb_${i}`,
    title: `Notebook ${i}`,
    description: '',
    icon: null,
    color: null,
    pinned: false,
    archived_at: null,
    grounded: false,
    counts: { sources: 0, threads: Math.floor(rail / 20) },
    created_at: iso(0),
    updated_at: iso(0),
  }));

  function answer(url) {
    const p = url.pathname.replace(/^\/api\/v1/, '');
    if (p === '/threads') return { items: summaries, next_cursor: null };
    if (/^\/threads\/([^/]+)\/path$/.test(p)) {
      const limit = Number(url.searchParams.get('limit') ?? MSGS.length);
      const before = url.searchParams.get('before');
      const end = before ? MSGS.findIndex((m) => m.id === before) : MSGS.length;
      const start = Math.max(0, end - limit);
      return {
        thread: thread(p.split('/')[2], 0),
        head_id: MSGS.at(-1).id,
        messages: MSGS.slice(start, end),
        active_run: null,
        total: MSGS.length,
        start,
        has_more: start > 0,
      };
    }
    if (p === '/notebooks') return { items: notebooks, next_cursor: null };
    if (p === '/setup') return { complete: true, preset: 'balanced', providers: [], offline_model: true };
    if (/^\/threads\/[^/]+$/.test(p)) return thread(p.split('/')[2], 0);
    if (p === '/repos/linked') return { repo: null };
    if (p.startsWith('/license')) return { features: [], build: 'free', edition: 'free' };
    return undefined;
  }

  return { THREAD, MSGS, answer };
}

/** Answer Core's API for `page` from the workspace, and mark the first-run notice as seen. Before `page.goto`. */
export async function serve(page, ws) {
  const headers = { 'x-trace-id': '0'.repeat(32) };
  await page.route('**/api/v1/**', (route) => {
    const url = new URL(route.request().url());
    if (route.request().method() !== 'GET')
      return route.fulfill({ status: 200, contentType: 'application/json', headers, body: '{}' });
    if (/\/(events|stream)/.test(url.pathname))
      return route.fulfill({ status: 200, contentType: 'text/event-stream', headers, body: ': ready\n\n' });
    const body = ws.answer(url);
    return route.fulfill({
      status: body === undefined ? 404 : 200,
      contentType: 'application/json',
      headers,
      body: JSON.stringify(
        body ?? {
          error: {
            code: 'check.not_modelled',
            title: 'Not part of the generated workspace',
            hint: 'The check models only the threads, notebooks and setup.',
            retryable: false,
            trace_id: '0'.repeat(32),
          },
        },
      ),
    });
  });
  await page.addInitScript(() => {
    try {
      localStorage.setItem('nvx.ancile.core-seen', '1');
    } catch {}
  });
}
