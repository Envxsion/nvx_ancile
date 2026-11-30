/**
 * ------------------------------------------------------------------
 *  Title    |  Command output read by fixed rules (TS3)
 *  Ref      |  docs/terminal.md (Output agents can use)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Each known format, read from recorded output with
 *           |  colour codes planted: the counts, the failing tests
 *           |  with file, line and assertion, the compiler and linter
 *           |  findings, a message in another language passing
 *           |  through untouched, and unknown output left plain.
 * ------------------------------------------------------------------
 */

import { describe, expect, it } from 'vitest';
import { stripNoise } from '../../src/saver/noise';
import { detectFormat, readOutput } from '../../src/terminal/agent/formats';
import * as o from './outputs';

const read = (command: string, text: string, exit: number | null = 1) =>
  readOutput(command, stripNoise(text), exit);

describe('test runners', () => {
  it('vitest: the failing test, its file, line and assertion, and the counts', () => {
    const r = read('pnpm test', o.VITEST_FAIL);
    expect(r.format).toBe('vitest');
    expect(r.counts).toMatchObject({ failed: 1, passed: 4 });
    expect(r.failures).toEqual([
      {
        name: 'math > adds numbers',
        file: 'test/math.test.ts',
        line: 12,
        assertion: 'AssertionError: expected 3 to be 4 // Object.is equality',
      },
    ]);
    expect(r.summary).toBe('1 failed, 4 passed (vitest).');
  });

  it('vitest: all passing is one sentence', () => {
    const r = read('npx vitest run', o.VITEST_OK, 0);
    expect(r.failures).toEqual([]);
    expect(r.summary).toBe('All 42 tests passed (vitest).');
  });

  it('jest', () => {
    const r = read('npx jest', o.JEST_FAIL);
    expect(r.format).toBe('jest');
    expect(r.counts).toMatchObject({ failed: 1, passed: 3 });
    expect(r.failures[0]).toMatchObject({
      name: 'sum > adds two numbers',
      file: 'src/sum.test.ts',
      line: 4,
      assertion: 'expect(received).toBe(expected) // Object.is equality',
    });
  });

  it('pytest: keeps a message in another language as it was printed', () => {
    const r = read('python -m pytest -q', o.PYTEST_FAIL);
    expect(r.format).toBe('pytest');
    expect(r.counts).toMatchObject({ failed: 1, passed: 2 });
    expect(r.failures).toEqual([
      {
        name: 'tests/test_calc.py::test_divide_by_zero',
        file: 'tests/test_calc.py',
        line: 14,
        assertion: "AssertionError: assert None == 'エラー'",
      },
    ]);
  });

  it('cargo test: panic location and message', () => {
    const r = read('cargo test', o.CARGO_TEST_FAIL);
    expect(r.format).toBe('cargo-test');
    expect(r.counts).toMatchObject({ failed: 1, passed: 1 });
    expect(r.failures[0]).toMatchObject({ name: 'tests::subtracts', file: 'src/lib.rs', line: 20 });
    expect(r.failures[0]?.assertion).toContain('assertion `left == right` failed');
  });

  it('go test: the file and line the test printed', () => {
    const r = read('go test ./...', o.GO_TEST_FAIL);
    expect(r.format).toBe('go-test');
    expect(r.failures).toEqual([
      { name: 'TestSub', file: 'calc_test.go', line: 17, assertion: 'sub(5, 3) = 3; want 2' },
    ]);
    expect(r.counts).toMatchObject({ failed: 1, passed: 1 });
  });
});

describe('compilers', () => {
  it('tsc: file, line, column, code and the message, in any language', () => {
    const r = read('pnpm typecheck', o.TSC_ERRORS);
    expect(r.format).toBe('tsc');
    expect(r.counts.errors).toBe(3);
    expect(r.findings).toHaveLength(3);
    expect(r.findings[0]).toEqual({
      severity: 'error',
      file: 'src/app.ts',
      line: 12,
      column: 5,
      code: 'TS2322',
      message: "Type 'string' is not assignable to type 'number'.",
    });
    expect(r.findings[2]?.message).toContain("La propriété 'longeur' n'existe pas");
    expect(r.summary).toBe('3 errors in 2 files (tsc).');
  });

  it('tsc: the pretty form, with colour codes', () => {
    const r = read('npx tsc --pretty', o.TSC_PRETTY);
    expect(r.findings[0]).toMatchObject({ file: 'src/a.ts', line: 3, column: 7, code: 'TS2322' });
  });

  it('rustc: errors before warnings, with the code and location', () => {
    const r = read('cargo build', o.RUSTC_ERRORS);
    expect(r.format).toBe('rustc');
    expect(r.findings.map((f) => f.severity)).toEqual(['error', 'warning']);
    expect(r.findings[0]).toEqual({
      severity: 'error',
      file: 'src/main.rs',
      line: 4,
      column: 18,
      code: 'E0308',
      message: 'mismatched types',
    });
    expect(r.summary).toBe('1 error and 1 warning in 1 file (rustc).');
  });

  it('go build', () => {
    const r = read('go build ./...', o.GO_BUILD_ERR);
    expect(r.format).toBe('go-build');
    expect(r.findings[0]).toMatchObject({ file: 'main.go', line: 5, column: 2, message: 'undefined: fmt' });
    expect(r.counts.errors).toBe(2);
  });
});

describe('linters', () => {
  it('eslint stylish', () => {
    const r = read('npx eslint .', o.ESLINT_STYLISH);
    expect(r.format).toBe('eslint');
    expect(r.counts).toMatchObject({ errors: 2, warnings: 1 });
    expect(r.findings[0]).toMatchObject({
      file: '/repo/src/a.js',
      line: 3,
      column: 7,
      code: 'no-unused-vars',
    });
    // An error is listed before the warning that came between.
    expect(r.findings.map((f) => f.severity)).toEqual(['error', 'error', 'warning']);
  });

  it('biome', () => {
    const r = read('pnpm biome check', o.BIOME_OUT);
    expect(r.format).toBe('biome');
    expect(r.findings[0]).toMatchObject({
      file: 'src/a.ts',
      line: 3,
      column: 7,
      code: 'lint/suspicious/noExplicitAny',
      message: 'Unexpected any. Specify a different type.',
    });
  });

  it('ruff and mypy: file:line lines', () => {
    const ruff = read('ruff check', o.RUFF_OUT);
    expect(ruff.format).toBe('ruff');
    expect(ruff.findings[0]).toMatchObject({ file: 'src/a.py', line: 3, column: 1, code: 'F401' });
    const mypy = read('mypy app', o.MYPY_OUT);
    expect(mypy.findings[0]).toMatchObject({ file: 'app/models.py', line: 12, code: 'assignment' });
  });
});

describe('package managers', () => {
  it('npm: the error code and the first line', () => {
    const r = read('npm install not-a-real-package-xyz', o.NPM_ERR);
    expect(r.format).toBe('npm');
    expect(r.findings[0]).toMatchObject({ severity: 'error', code: 'E404' });
    expect(r.summary).toContain('npm failed: E404');
  });

  it('pnpm: error and success', () => {
    const bad = read('pnpm add left-pad@99', o.PNPM_ERR);
    expect(bad.findings[0]).toMatchObject({ code: 'ERR_PNPM_NO_MATCHING_VERSION' });
    const ok = read('pnpm install', o.PNPM_OK, 0);
    expect(ok.format).toBe('pnpm');
    expect(ok.summary).toMatch(/^pnpm: /);
  });

  it('pip, uv and cargo', () => {
    expect(read('pip install not-a-pkg', o.PIP_ERR).findings.map((f) => f.message)).toEqual([
      'Could not find a version that satisfies the requirement not-a-pkg (from versions: none)',
      'No matching distribution found for not-a-pkg',
    ]);
    expect(read('uv add x', o.UV_ERR).format).toBe('uv');
    expect(read('cargo add nope-crate', o.CARGO_ERR).findings[0]?.message).toContain('no matching package');
  });
});

describe('everything else', () => {
  it('unknown output stays plain, and a failing exit code is said', () => {
    const r = read('echo hi', o.PLAIN, 3);
    expect(r.format).toBe('plain');
    expect(r.summary).toBe('The command exited with code 3.');
    expect(read('echo hi', o.PLAIN, 0).summary).toBe('The command finished.');
  });

  it('colour codes never reach a field', () => {
    const r = read('pnpm test', o.VITEST_FAIL);
    expect(JSON.stringify(r)).not.toContain('\u001b');
  });

  it('picks the format from the output before the command', () => {
    expect(detectFormat('pnpm test', o.VITEST_OK)).toBe('vitest');
    expect(detectFormat('make check', o.TSC_ERRORS)).toBe('tsc');
    expect(detectFormat('pnpm install', 'nothing special')).toBe('pnpm');
  });

  it('caps the list and counts the rest, errors before warnings', () => {
    const lines = Array.from(
      { length: 40 },
      (_, i) => `src/a.ts(${i + 1},1): error TS2304: Cannot find name 'x${i}'.`,
    );
    const r = read('tsc', lines.join('\n'));
    expect(r.findings).toHaveLength(25);
    expect(r.more).toBe(15);
  });

  it('a hostile long line does not make it slow', () => {
    const t = Date.now();
    read('tsc', `${'a'.repeat(200_000)}(1,1): error TS1: ${'b'.repeat(200_000)}\n`);
    read('cargo test', `${'-'.repeat(100_000)}\n`.repeat(20));
    expect(Date.now() - t).toBeLessThan(2000);
  });
});
