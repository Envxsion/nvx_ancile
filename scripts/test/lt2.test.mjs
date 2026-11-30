import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  compileFragments,
  costGate,
  FRAGMENT_BEGIN,
  FRAGMENT_END,
  logRow,
  parseVitest,
  planChunks,
  splitByLength,
  storyIds,
  sumLog,
  summaryText,
} from '../lib/lt2.mjs';

test('splitByLength keeps a chunk on one command line, and every file once', () => {
  const files = Array.from({ length: 30 }, (_, i) => `test/some/folder/file-${i}.test.ts`);
  const out = splitByLength(
    [
      { id: 1, files: ['short.test.ts'], seconds: 5 },
      { id: 2, files, seconds: 90 },
    ],
    200,
  );
  assert.equal(out[0].id, 1);
  assert.ok(out.length > 2);
  for (const c of out) assert.ok(c.files.join(' ').length <= 200, `chunk ${c.id} is too long`);
  assert.deepEqual(
    out
      .slice(1)
      .map((c) => c.id)
      .slice(0, 2),
    ['2a', '2b'],
  );
  assert.deepEqual(out.flatMap((c) => c.files).sort(), ['short.test.ts', ...files].sort());
});

test('planChunks keeps every chunk under the budget and every file once', () => {
  const files = [
    { file: 'a', seconds: 300 },
    { file: 'b', seconds: 200 },
    { file: 'c', seconds: 150 },
    { file: 'd', seconds: 100 },
    { file: 'e' },
  ];
  const chunks = planChunks(files, { budgetS: 400, defaultS: 8 });
  for (const c of chunks) assert.ok(c.seconds <= 400, `chunk ${c.id} is ${c.seconds} s`);
  assert.deepEqual(chunks.flatMap((c) => c.files).sort(), ['a', 'b', 'c', 'd', 'e']);
});

test('planChunks gives a file too big for a chunk a chunk of its own', () => {
  const chunks = planChunks(
    [
      { file: 'big', seconds: 900 },
      { file: 'x', seconds: 5 },
    ],
    { budgetS: 400 },
  );
  assert.equal(chunks.length, 2);
  assert.deepEqual(chunks.find((c) => c.files.includes('big')).files, ['big']);
});

test('planChunks with nothing returns nothing', () => assert.deepEqual(planChunks([]), []));

test('parseVitest reads counts and failures', () => {
  const log =
    ' Test Files  1 failed | 4 passed (5)\n      Tests  2 failed | 30 passed (32)\n FAIL  test/a.test.ts > thing\n FAIL  test/a.test.ts > thing\n';
  const p = parseVitest(log);
  assert.equal(p.passed, 30);
  assert.equal(p.failed, 2);
  assert.deepEqual(p.failures, ['FAIL  test/a.test.ts > thing']);
});

test('summaryText says FAILED, shows the first lines of a failure and how to resume', () => {
  const text = summaryText({
    results: [
      { name: 'contracts', ok: true, seconds: 3, passed: 10, failed: 0 },
      { name: 'core-chunk-1', ok: false, seconds: 40, passed: 5, failed: 1, head: 'FAIL x' },
      { name: 'gallery', ok: true, skipped: true, note: 'no story changed' },
    ],
    startedAt: 'now',
    branch: 'b',
    head: 'abc',
    extra: [{ title: 'Gallery baseline', lines: [] }],
  });
  assert.match(text, /^# Batch verification: FAILED/);
  assert.match(text, /FAIL x/);
  assert.match(text, /--from/);
  assert.match(text, /skipped/);
  assert.match(text, /## Gallery baseline\nNone\./);
});

test('summaryText says PASSED when everything passed', () => {
  assert.match(summaryText({ results: [{ name: 'a', ok: true, seconds: 1 }], startedAt: 'now' }), /PASSED/);
});

test('costGate stops at the per-run cap and the total cap', () => {
  assert.equal(costGate({ spentTotal: 1, spentRun: 0.5, nextEstimate: 0.1 }).ok, true);
  assert.equal(costGate({ spentTotal: 1, spentRun: 1.95, nextEstimate: 0.1 }).ok, false);
  assert.equal(costGate({ spentTotal: 24.95, spentRun: 0, nextEstimate: 0.1 }).ok, false);
  assert.equal(costGate({ spentTotal: 0, spentRun: 3, runCap: 5 }).ok, true);
});

test('the log round-trips through sumLog', () => {
  const rows = [
    logRow({ when: 'a', run: 'caps', models: ['m'], cost: 0.5 }),
    logRow({ when: 'b', run: 'export', models: [], cost: 1.25 }),
  ].join('\n');
  assert.equal(sumLog(`| When | Run | Models | Cost | Notes |\n|---|---|---|---|---|\n${rows}\n`), 1.75);
});

test('compileFragments is stable, ordered by name and replaces its own region', () => {
  const doc = '# Doc\n\ntext\n';
  const once = compileFragments(doc, [
    { name: 'b.md', text: '## B\n' },
    { name: 'a.md', text: '## A\n' },
  ]);
  assert.ok(once.indexOf('## A') < once.indexOf('## B'));
  assert.ok(once.includes(FRAGMENT_BEGIN) && once.endsWith(`${FRAGMENT_END}\n`));
  assert.equal(
    compileFragments(once, [
      { name: 'a.md', text: '## A\n' },
      { name: 'b.md', text: '## B\n' },
    ]),
    once,
  );
  assert.equal(compileFragments(once, []), '# Doc\n\ntext\n');
  assert.equal(compileFragments(doc, []), doc);
});

test("storyIds reads a story file's own ids, not its fixtures'", () => {
  const text = [
    'const notebooks = [',
    "  { id: 'nbk_1', title: 'Pumps' },",
    '];',
    'const run = {',
    "  id: 'run_1',",
    '};',
    'export const story = {',
    "  id: 'ops.automation-events',",
    '  states: {},',
    '};',
  ].join('\n');
  assert.deepEqual(storyIds(text), ['ops.automation-events']);
});
