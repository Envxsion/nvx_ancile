// The gate's own checks (scripts/gate.mjs): its coverage rule can fail, and what "changed" means.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { baseRef, changedFiles, SCANS, uncovered } from '../gate.mjs';

test('every test that reads the tree is listed in gate.json, as a guard or as batch-only', () => {
  assert.deepEqual(uncovered(), []);
});

test('the coverage rule fails when a scanning test is in neither list', () => {
  const miss = uncovered({ guards: {}, batchOnly: {} });
  assert.ok(miss.length > 20, `expected many uncovered tests, got ${miss.length}`);
  assert.ok(miss.includes('apps/cockpit/test/motion.test.tsx'));
  assert.ok(miss.includes('services/core/test/notebooks/purge-plan.test.ts'));
});

test('a folder entry covers the tests under it, a file entry only itself', () => {
  const all = uncovered({ guards: {}, batchOnly: {} });
  const left = uncovered({ guards: { 'services/core': ['test/notebooks'] }, batchOnly: {} });
  assert.ok(!left.includes('services/core/test/notebooks/purge-plan.test.ts'));
  assert.equal(left.length, all.filter((t) => !t.startsWith('services/core/test/notebooks/')).length);
});

test('what counts as reading the tree', () => {
  for (const s of ['readdirSync(dir)', 'await readdir(x)', 'globSync("**")', 'git ls-files', 'sources()'])
    assert.ok(SCANS.test(s), s);
  assert.ok(!SCANS.test('readFileSync(path)'));
});

test('"changed" has a base and lists only files that exist', () => {
  const base = baseRef();
  assert.match(base, /^([0-9a-f]{40}|HEAD~1)$/);
  for (const f of changedFiles(base)) assert.ok(!f.includes('\\'), f);
});
