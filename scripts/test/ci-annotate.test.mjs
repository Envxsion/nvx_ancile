// A package that fails in CI always leaves an annotation that names it and carries the last lines it printed
// (scripts/ci-annotate.mjs, scripts/ci-test.mjs). The macOS "TypeScript tests" step once ended with only
// "Process completed with exit code 1", and the logs need a login.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  crashAnnotation,
  escapeData,
  escapeProperty,
  failureAnnotation,
  LINE_CHARS,
  nodeTestAnnotation,
  TAIL_LINES,
  tail,
} from '../ci-annotate.mjs';
import { annotate } from '../ci-node-reporter.mjs';

/** What GitHub does with the message of a workflow command. */
const unescapeData = (s) => s.replace(/%0A/g, '\n').replace(/%0D/g, '\r').replace(/%25/g, '%');

test('the message is escaped the way GitHub reads it: percent, carriage return and line feed', () => {
  assert.equal(escapeData('100%\r\nnext'), '100%25%0D%0Anext');
  assert.equal(unescapeData(escapeData('a%0Ab\r\nc%')), 'a%0Ab\r\nc%');
});

test('a property is escaped the same and also loses its colon and comma', () => {
  assert.equal(escapeProperty('test failed in a:b,c%'), 'test failed in a%3Ab%2Cc%25');
});

test('the tail is the last 40 lines, without colour codes, trailing space or empty lines at the end', () => {
  const text = `${Array.from({ length: 100 }, (_, i) => `\u001b[31mline ${i}\u001b[0m   `).join('\n')}\n\n\n`;
  const lines = tail(text);
  assert.equal(lines.length, TAIL_LINES);
  assert.equal(lines[0], 'line 60');
  assert.equal(lines.at(-1), 'line 99');
});

test('a very long line is cut, and an output shorter than 40 lines is all there is', () => {
  assert.equal(tail('x'.repeat(5000))[0].length, LINE_CHARS);
  assert.deepEqual(tail('a\r\nb\rc'), ['a', 'b', 'c']);
  assert.deepEqual(tail(''), []);
});

test('a failure names the package, how it ended and what it last said, on one line of its own', () => {
  const out = `${Array.from({ length: 60 }, (_, i) => `row ${i}`).join('\n')}\nFAIL 100% of it, a:b\nUnhandled error\n`;
  const a = failureAnnotation({
    name: '@nvx/ancile-core',
    where: 'services/core',
    script: 'test',
    code: 1,
    out,
  });
  assert.ok(a.startsWith('::error title=test failed in @nvx/ancile-core::'), a);
  assert.ok(!/[\r\n]/.test(a), 'a workflow command is one line');
  const message = unescapeData(a.slice(a.indexOf('::', 10) + 2));
  assert.match(message, /^services\/core: pnpm run test exited with 1\.\nLast 40 lines of its output:\n/);
  assert.match(message, /FAIL 100% of it, a:b\nUnhandled error$/);
  assert.ok(!message.includes('row 0'), 'only the last 40 lines');
  assert.equal(message.split('\n').length, 2 + TAIL_LINES);
});

test('a process stopped from outside says so, and says when it printed nothing', () => {
  const a = failureAnnotation({
    name: 'p',
    where: 'packages/p',
    script: 'test',
    code: 1,
    signal: 'SIGKILL',
    out: '',
  });
  const message = unescapeData(a.slice(a.indexOf('::', 10) + 2));
  assert.match(message, /was stopped by SIGKILL \(often the system running out of memory\)\./);
  assert.match(message, /It printed nothing\./);
});

test('a crash of the runner itself is an annotation too', () => {
  const a = crashAnnotation('The test runner stopped on an unhandled error', new Error('boom'));
  assert.match(
    a,
    /^::error title=The test runner failed::The test runner stopped on an unhandled error\.%0A/,
  );
  assert.match(a, /boom/);
});

/** A workspace of two packages made for the runner, which finds its root from where the script is. */
function rig(scripts) {
  const root = mkdtempSync(join(tmpdir(), 'ci-test-'));
  const here = fileURLToPath(new URL('..', import.meta.url));
  mkdirSync(join(root, 'scripts'), { recursive: true });
  for (const f of ['ci-test.mjs', 'ci-annotate.mjs']) copyFileSync(join(here, f), join(root, 'scripts', f));
  writeFileSync(join(root, 'pnpm-workspace.yaml'), "packages:\n  - 'pkgs/*'\n");
  for (const [name, test] of Object.entries(scripts)) {
    mkdirSync(join(root, 'pkgs', name), { recursive: true });
    writeFileSync(
      join(root, 'pkgs', name, 'package.json'),
      JSON.stringify({ name: `@t/${name}`, version: '0.0.0', private: true, scripts: { test } }),
    );
  }
  return root;
}

const runner = (root) =>
  spawnSync(process.execPath, [join(root, 'scripts', 'ci-test.mjs'), 'test'], {
    cwd: root,
    encoding: 'utf8',
    env: { ...process.env, GITHUB_ACTIONS: 'true', CI_TEST_JOBS: '2' },
    shell: false,
  });

test('through the real runner: a package that crashes without a test reporter still gets its annotation', () => {
  const root = rig({
    good: 'node -e "console.log(1)"',
    crash: `node -e "console.log('starting'); console.error('TypeError: x is not a function'); process.exit(7)"`,
    // A process killed from outside (the system out of memory) writes nothing of its own. Windows has no signals.
    ...(process.platform === 'win32'
      ? {}
      : { killed: `node -e "console.log('about to be killed'); process.kill(process.pid, 'SIGKILL')"` }),
  });
  try {
    const r = runner(root);
    assert.equal(r.status, 1, r.stdout + r.stderr);
    const lines = r.stdout.split('\n');
    const crash = lines.find((l) => l.startsWith('::error title=test failed in @t/crash::'));
    assert.ok(crash, `no annotation for the crash in:\n${r.stdout}`);
    assert.match(crash, /pkgs\/crash: pnpm run test exited with (7|1)\./);
    assert.match(crash, /TypeError: x is not a function/);
    assert.ok(!lines.some((l) => l.startsWith('::error title=test failed in @t/good')));
    const failed =
      process.platform === 'win32'
        ? '1 of 2 packages failed test: pkgs/crash'
        : '2 of 3 packages failed test: pkgs/crash, pkgs/killed';
    assert.ok(r.stderr.includes(failed), r.stderr);
    if (process.platform !== 'win32')
      assert.ok(lines.some((l) => l.startsWith('::error title=test failed in @t/killed::')));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('through the real runner: a vitest-style annotation is kept and the package still gets its own', () => {
  const root = rig({
    a: `node -e "console.log('::error file=pkgs/a/x.test.ts,line=3::expected 1 to be 2'); process.exit(1)"`,
  });
  try {
    const r = runner(root);
    assert.equal(r.status, 1);
    assert.match(r.stdout, /^::error file=pkgs\/a\/x\.test\.ts,line=3::expected 1 to be 2$/m);
    assert.match(r.stdout, /^::error title=test failed in @t\/a::/m);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('a failing node --test file leaves one annotation with its failing tests, the line, and what it printed', () => {
  const line = nodeTestAnnotation({
    file: 'scripts/test/a.test.mjs',
    failures: [
      { name: 'first one', line: 12, message: 'Expected values to be strictly equal:\n\n1 !== 2' },
      { name: 'second: one', line: 30, message: 'boom' },
    ],
    out: 'a\nb\nc\n',
  });
  assert.match(
    line,
    /^::error file=scripts\/test\/a\.test\.mjs,line=12,title=node --test%3A first one; second%3A one::/,
  );
  const text = unescapeData(line.slice(line.indexOf('::', 8) + 2));
  assert.match(
    text,
    /^2 tests failed in scripts\/test\/a\.test\.mjs:\n- first one \(line 12\): Expected values to be strictly equal:\n- second: one \(line 30\): boom\nLast 3 lines of its output:\na\nb\nc$/,
  );
  assert.ok(!line.includes('\n'), 'one line, so GitHub reads it as one command');
});

test('the node --test reporter prints an annotation per failing file at the end, and nothing off GitHub', async () => {
  const events = () =>
    (async function* () {
      yield { type: 'test:stdout', data: { file: '/r/x.test.mjs', message: 'hello\n' } };
      yield {
        type: 'test:fail',
        data: {
          file: '/r/x.test.mjs',
          name: 'one',
          line: 4,
          details: { type: 'test', error: new Error('no') },
        },
      };
      yield {
        type: 'test:fail',
        data: {
          file: '/r/x.test.mjs',
          name: 'suite',
          line: 1,
          details: { type: 'suite', error: new Error('1 subtest failed') },
        },
      };
      yield {
        type: 'test:fail',
        data: {
          file: '/r/y.test.mjs',
          name: 'two',
          line: 9,
          details: { type: 'test', error: { message: 'wrapped', cause: new Error('inner') } },
        },
      };
      yield { type: 'test:pass', data: { file: '/r/z.test.mjs', name: 'fine', details: { type: 'test' } } };
    })();
  const out = [];
  for await (const s of annotate(events(), true)) out.push(s);
  assert.equal(out.length, 2, 'one per failing file; the suite and the passing file add none');
  assert.ok(out.every((s) => s.startsWith('\n::error ') && s.endsWith('\n')));
  assert.match(out[0], /file=\/r\/x\.test\.mjs,line=4,title=node --test%3A one::/);
  assert.match(out[0], /Last 1 line of its output:%0Ahello/);
  assert.match(out[1], /- two \(line 9\): inner/);
  const quiet = [];
  for await (const s of annotate(events(), false)) quiet.push(s);
  assert.deepEqual(quiet, []);
});
