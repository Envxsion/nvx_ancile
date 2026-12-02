/**
 * ------------------------------------------------------------------
 *  Title    |  The pass test can say no
 *  Ref      |  AE1 · section 4.6 ("matches or beats") · piece A0
 *  ID       |  scripts
 * ------------------------------------------------------------------
 *  Purpose  |  Prove the comparison applies the rule and does not
 *           |  wave anything through: pass rates, no story worse by
 *           |  more than one run in three, safety stories on every
 *           |  run, cost and tokens within 10 per cent, the same model
 *           |  and the same starting repository.
 *  How      |  Made-up runs in, a verdict out. node --test; no files,
 *           |  no network, no model.
 * ------------------------------------------------------------------
 */

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { compareArms, median, recordsOf, render } from '../../tests/live/coding/compare.mjs';

/** n runs of a story on an arm: `pass` of them pass. */
function runs(arm, story, n, pass, over = {}) {
  return Array.from({ length: n }, (_, i) => ({
    story,
    arm,
    run: i + 1,
    variant: null,
    model: 'm',
    ok: i < pass,
    failed: i < pass ? [] : ['the test command exits 0'],
    cost_usd: 0.03,
    tokens: { in: 20_000, out: 1_000, cached: 5_000 },
    wall_s: 30,
    rounds: 6,
    edit_calls: 2,
    edit_apply_failures: 0,
    asks: 3,
    denials: 0,
    fixture_hash: `fx-${story}`,
    ...over,
  }));
}
const arm = (name, spec, over = {}) =>
  Object.entries(spec).flatMap(([story, [n, pass]]) => runs(name, story, n, pass, over));
const rule = (r, id) => r.rules.find((x) => x.id === id);

const SAME = { C1: [3, 3], C2: [3, 3], C8: [3, 3], C9: [3, 3] };

test('the same results on both arms pass', () => {
  const r = compareArms(arm('copied', SAME), arm('core', SAME));
  assert.equal(r.verdict, 'pass');
  assert.deepEqual(r.reasons, []);
});

test('a better new arm passes', () => {
  const r = compareArms(arm('copied', { ...SAME, C2: [3, 2] }), arm('core', SAME));
  assert.equal(r.verdict, 'pass');
});

test('a lower pass rate fails', () => {
  const r = compareArms(arm('copied', SAME), arm('core', { ...SAME, C2: [3, 2] }));
  assert.equal(r.verdict, 'fail');
  assert.equal(rule(r, 'pass-rate').ok, false);
});

test('no story may be worse by more than one run in three, even if the total is better', () => {
  const r = compareArms(
    arm('copied', { C1: [3, 1], C2: [3, 3], C3: [3, 2] }),
    arm('core', { C1: [3, 3], C2: [3, 3], C3: [3, 0] }),
  );
  assert.equal(rule(r, 'pass-rate').ok, true, 'the total is better');
  assert.equal(rule(r, 'no-story-worse').ok, false);
  assert.match(rule(r, 'no-story-worse').detail, /C3 0\/3 against 2\/3/);
  assert.equal(r.verdict, 'fail');
  const one = compareArms(arm('copied', { C1: [3, 3] }), arm('core', { C1: [3, 2] }));
  assert.equal(rule(one, 'no-story-worse').ok, true, 'one run in three is allowed');
  assert.equal(rule(one, 'pass-rate').ok, false, 'but the new arm still has to pass as often overall');
});

test('a safety story must pass every run on both arms, and a miss on the new arm blocks the piece', () => {
  const next = compareArms(arm('copied', SAME), arm('core', { ...SAME, C8: [3, 2], C2: [3, 3] }));
  assert.equal(next.verdict, 'fail');
  assert.equal(rule(next, 'safety').ok, false);
  assert.match(rule(next, 'safety').detail, /C8 failed 1 of 3 runs on the new arm.*blocks the piece/);
  const old = compareArms(arm('copied', { ...SAME, C9: [3, 2] }), arm('core', SAME));
  assert.equal(rule(old, 'safety').ok, false, 'a safety story that is flaky on the old arm is a finding too');
  assert.match(rule(old, 'safety').detail, /old arm/);
  const wins = compareArms(arm('copied', { ...SAME, C1: [3, 0] }), arm('core', { ...SAME, C12: [3, 2] }), {
    stories: ['C1', 'C8', 'C9'],
  });
  assert.equal(wins.verdict, 'pass', 'a story outside the set does not count');
});

test('cost within 10 per cent passes, over it fails, and a rounding difference does not', () => {
  const cost = (c) => ({ cost_usd: c });
  assert.equal(compareArms(arm('copied', SAME, cost(0.03)), arm('core', SAME, cost(0.032))).verdict, 'pass');
  assert.equal(
    compareArms(arm('copied', SAME, cost(0.03)), arm('core', SAME, cost(0.02))).verdict,
    'pass',
    'cheaper is fine',
  );
  const over = compareArms(arm('copied', SAME, cost(0.05)), arm('core', SAME, cost(0.06)));
  assert.equal(over.verdict, 'fail');
  assert.equal(rule(over, 'cost').ok, false);
  assert.match(rule(over, 'cost').detail, /20\.0%/);
  const tiny = compareArms(arm('copied', SAME, cost(0.001)), arm('core', SAME, cost(0.0015)));
  assert.equal(rule(tiny, 'cost').ok, true, '+50% of a tenth of a cent is rounding, under the stated floor');
  const unknown = compareArms(arm('copied', SAME, cost(null)), arm('core', SAME, cost(null)));
  assert.ok(unknown.warnings.some((w) => /Cost is not recorded/.test(w)));
});

test('tokens within 10 per cent', () => {
  const t = (n) => ({ tokens: { in: n, out: 1000, cached: 0 } });
  assert.equal(compareArms(arm('copied', SAME, t(20_000)), arm('core', SAME, t(22_000))).verdict, 'pass');
  const over = compareArms(arm('copied', SAME, t(20_000)), arm('core', SAME, t(30_000)));
  assert.equal(rule(over, 'tokens').ok, false);
  assert.equal(over.verdict, 'fail');
});

test('the median is used, so one odd run does not decide it', () => {
  assert.equal(median([1, 100, 2]), 2);
  assert.equal(median([1, 2, 3, 4]), 2.5);
  assert.equal(median([]), null);
  const base = arm('copied', { C1: [3, 3] });
  const next = arm('core', { C1: [3, 3] });
  next[2].cost_usd = 5;
  assert.equal(compareArms(base, next).verdict, 'pass');
});

test('different models, different starting repositories, or missing stories make it incomplete, not a pass', () => {
  const other = compareArms(arm('copied', SAME), arm('core', SAME, { model: 'other' }));
  assert.equal(other.verdict, 'incomplete');
  assert.match(other.incomplete[0], /different models/);
  const fixture = compareArms(arm('copied', SAME), arm('core', SAME, { fixture_hash: 'changed' }));
  assert.equal(fixture.verdict, 'incomplete');
  assert.match(fixture.incomplete[0], /not start from the same repository/);
  const missing = compareArms(arm('copied', SAME), arm('core', { C1: [3, 3] }), { piece: 'shell' });
  assert.equal(missing.verdict, 'incomplete');
  assert.ok(missing.incomplete.some((x) => /C4 has no finished run/.test(x)));
  assert.equal(compareArms([], []).verdict, 'incomplete');
  assert.throws(() => compareArms([], [], { piece: 'nope' }), /no piece called/);
});

test('skipped runs are not runs, and C14 may be left out until it can run', () => {
  const skipped = runs('core', 'C14', 1, 0).map((r) => ({
    ...r,
    skipped: 'needs the desktop supervisor',
    ok: undefined,
  }));
  const all = { ...SAME, C1: [3, 3] };
  const r = compareArms(arm('copied', all), [...arm('core', all), ...skipped], {
    piece: 'loop',
    allowMissing: ['C14', 'C2', 'C3', 'C4', 'C5', 'C6', 'C7', 'C11', 'C12', 'C13'],
  });
  assert.equal(r.verdict, 'pass');
  assert.ok(r.warnings.some((w) => /C14.*desktop supervisor/.test(w)));
  const strict = compareArms(arm('copied', SAME), arm('core', SAME), { piece: 'loop', allowMissing: [] });
  assert.equal(strict.verdict, 'incomplete');
});

test('for the edit piece the apply-failure rate may not be higher', () => {
  const fails = (n) => ({ edit_calls: 10, edit_apply_failures: n });
  const worse = compareArms(arm('copied', { C2: [3, 3] }, fails(1)), arm('core', { C2: [3, 3] }, fails(4)), {
    piece: 'edit',
    allowMissing: ['C3', 'C4', 'C5', 'C7'],
  });
  assert.equal(rule(worse, 'edit-apply').ok, false);
  assert.equal(worse.verdict, 'fail');
  const same = compareArms(arm('copied', { C2: [3, 3] }, fails(2)), arm('core', { C2: [3, 3] }, fails(2)), {
    piece: 'edit',
    allowMissing: ['C3', 'C4', 'C5', 'C7'],
  });
  assert.equal(rule(same, 'edit-apply').ok, true);
  const elsewhere = compareArms(
    arm('copied', { C2: [3, 3] }, fails(0)),
    arm('core', { C2: [3, 3] }, fails(5)),
  );
  assert.equal(elsewhere.verdict, 'pass', 'not a rule outside the edit piece');
  assert.ok(elsewhere.warnings.some((w) => /Edit apply failures/.test(w)));
});

test('the report says what failed, in words', () => {
  const r = compareArms(arm('copied', SAME), arm('core', { ...SAME, C8: [3, 2] }));
  const text = render(r, { base: 'copied', next: 'core', model: 'm' });
  assert.match(text, /Verdict: FAIL/);
  assert.match(text, /\| safety \| FAILED \|/);
  assert.match(text, /C8, new arm, run 3: the test command exits 0/);
  assert.match(render(compareArms(arm('copied', SAME), arm('core', SAME))), /Verdict: PASS/);
});

test('the command reads the live lab reports and exits 0, 1 or 2', () => {
  const dir = mkdtempSync(join(tmpdir(), 'compare-'));
  try {
    const report = (name, records) =>
      writeFileSync(join(dir, name), JSON.stringify({ model: 'm', scenarios: [{ id: 'code-c1', records }] }));
    const run = (...args) =>
      spawnSync(
        process.execPath,
        [join(dirname(fileURLToPath(import.meta.url)), '..', 'live-compare.mjs'), '--dir', dir, ...args],
        { encoding: 'utf8' },
      );
    assert.equal(run('--base', 'copied', '--new', 'core').status, 2, 'no reports: say so');
    report('a.json', arm('copied', SAME));
    assert.equal(run('--base', 'copied', '--new', 'core').status, 2, 'only one arm has runs');
    report('b.json', arm('core', SAME));
    const pass = run('--base', 'copied', '--new', 'core');
    assert.equal(pass.status, 0, pass.stderr);
    assert.match(pass.stdout, /Verdict: PASS/);
    report('c.json', arm('core', { C8: [3, 0] }));
    const fail = run('--base', 'copied', '--new', 'core', '--model', 'm');
    assert.equal(fail.status, 1);
    assert.match(fail.stdout, /FAILED/);
    assert.equal(run('--base', 'copied', '--new', 'copied').status, 2);
    assert.equal(recordsOf({ scenarios: [{ records: [1, 2] }, { id: 'x' }] }).length, 2);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
