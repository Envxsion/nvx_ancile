/**
 * Recorded command output for the TS3 parsers, in the shape each tool prints (written out by hand from
 * the tools' public formats). Colour codes are planted where the tool prints them on a terminal.
 */

const E = '\u001b';
export const red = (s: string) => `${E}[31m${s}${E}[39m`;
export const bold = (s: string) => `${E}[1m${s}${E}[22m`;
export const green = (s: string) => `${E}[32m${s}${E}[39m`;

/** A planted secret in the shape the redactor knows. */
export const SECRET = 'sk-ant-api03-AbCdEfGhIjKlMnOpQrStUv';

export const VITEST_FAIL = `
${bold(' RUN ')} v2.1.4 /repo

 ${green('✓')} test/ok.test.ts (3 tests) 4ms
 ${red('❯')} test/math.test.ts (2 tests | 1 failed) 7ms
   ${red('×')} math > adds numbers
     → expected 3 to be 4 // Object.is equality
   ${green('✓')} math > subtracts

⎯⎯⎯⎯⎯⎯⎯ Failed Tests 1 ⎯⎯⎯⎯⎯⎯⎯

${red(' FAIL ')} test/math.test.ts > math > adds numbers
AssertionError: expected 3 to be 4 // Object.is equality

- Expected
+ Received

- 4
+ 3

 ❯ test/math.test.ts:12:21
     10| it('adds numbers', () => {
     11|   const x = add(1, 2);
     12|   expect(x).toBe(4);
       |                     ^

⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯

 Test Files  1 failed | 1 passed (2)
      Tests  1 failed | 4 passed (5)
   Start at  10:00:00
   Duration  1.2s
`;

export const VITEST_OK = `
 RUN  v2.1.4 /repo

 ✓ test/a.test.ts (40 tests) 12ms
 ✓ test/b.test.ts (2 tests) 3ms

 Test Files  2 passed (2)
      Tests  42 passed (42)
   Duration  900ms
`;

export const JEST_FAIL = `
FAIL src/sum.test.ts
  ● sum › adds two numbers

    expect(received).toBe(expected) // Object.is equality

    Expected: 5
    Received: 4

      3 | test('adds two numbers', () => {
    > 4 |   expect(sum(2, 2)).toBe(5);
        |                     ^
      5 | });

      at Object.<anonymous> (src/sum.test.ts:4:21)
      at node_modules/jest-circus/build/run.js:100:5

Test Suites: 1 failed, 1 total
Tests:       1 failed, 3 passed, 4 total
Snapshots:   0 total
Time:        0.9 s
`;

export const PYTEST_FAIL = `============================= test session starts ==============================
platform linux -- Python 3.12.1, pytest-8.2.0
collected 3 items

tests/test_calc.py .F.                                                   [100%]

=================================== FAILURES ===================================
______________________________ test_divide_by_zero _____________________________

    def test_divide_by_zero():
>       assert divide(1, 0) == "エラー"
E       AssertionError: assert None == 'エラー'
E        +  where None = divide(1, 0)

tests/test_calc.py:14: AssertionError
=========================== short test summary info ============================
FAILED tests/test_calc.py::test_divide_by_zero - AssertionError: assert None == 'エラー'
========================= 1 failed, 2 passed in 0.12s ==========================
`;

export const CARGO_TEST_FAIL = `   Compiling demo v0.1.0 (/repo)
    Finished \`test\` profile [unoptimized + debuginfo] target(s) in 1.10s
     Running unittests src/lib.rs (target/debug/deps/demo-abc)

running 2 tests
test tests::adds ... ok
test tests::subtracts ... FAILED

failures:

---- tests::subtracts stdout ----

thread 'tests::subtracts' panicked at src/lib.rs:20:9:
assertion \`left == right\` failed
  left: 1
 right: 2
note: run with \`RUST_BACKTRACE=1\` environment variable to display a backtrace


failures:
    tests::subtracts

test result: FAILED. 1 passed; 1 failed; 0 ignored; 0 measured; 0 filtered out; finished in 0.00s

error: test failed, to rerun pass \`--lib\`
`;

export const GO_TEST_FAIL = `=== RUN   TestAdd
--- PASS: TestAdd (0.00s)
=== RUN   TestSub
    calc_test.go:17: sub(5, 3) = 3; want 2
--- FAIL: TestSub (0.00s)
FAIL
FAIL	example.com/calc	0.004s
FAIL
`;

export const TSC_ERRORS = `src/app.ts(12,5): error TS2322: Type 'string' is not assignable to type 'number'.
src/app.ts(30,1): error TS2304: Cannot find name 'foo'.
src/util/deep.ts(4,10): error TS2551: La propriété 'longeur' n'existe pas sur le type 'string'. Vouliez-vous utiliser 'longueur' ?

Found 3 errors in 2 files.

Errors  Files
     2  src/app.ts:12
     1  src/util/deep.ts:4
`;

export const TSC_PRETTY = `${bold('src/a.ts')}:${red('3')}:${red('7')} - ${red('error')} TS2322: Type 'boolean' is not assignable to type 'string'.

3 const x: string = true;
        ~
`;

export const RUSTC_ERRORS = `   Compiling demo v0.1.0 (/repo)
error[E0308]: mismatched types
 --> src/main.rs:4:18
  |
4 |     let x: i32 = "a";
  |            ---   ^^^ expected \`i32\`, found \`&str\`
  |            |
  |            expected due to this

warning: unused variable: \`y\`
 --> src/main.rs:6:9
  |
6 |     let y = 2;
  |         ^ help: if this is intentional, prefix it with an underscore: \`_y\`

error: could not compile \`demo\` (bin "demo") due to 1 previous error; 1 warning emitted
`;

export const GO_BUILD_ERR = `# example.com/calc
./main.go:5:2: undefined: fmt
./main.go:9:14: cannot use "a" (untyped string constant) as int value in assignment
`;

export const ESLINT_STYLISH = `/repo/src/a.js
  3:7   error    'x' is assigned a value but never used  no-unused-vars
  9:1   warning  Unexpected console statement             no-console

/repo/src/b.js
  1:1  error  Parsing error: Unexpected token

✖ 3 problems (2 errors, 1 warning)
`;

export const BIOME_OUT = `src/a.ts:3:7 lint/suspicious/noExplicitAny ━━━━━━━━━━━━━━━━━━━━━━━

  × Unexpected any. Specify a different type.

  1 │ // note
  2 │
> 3 │ let x: any = 1;
    │        ^^^

Checked 4 files in 12ms. Found 1 error.
`;

export const RUFF_OUT = `src/a.py:3:1: F401 \`os\` imported but unused
src/a.py:10:81: E501 Line too long (90 > 88)
Found 2 errors.
`;

export const MYPY_OUT = `app/models.py:12: error: Incompatible types in assignment (expression has type "str", variable has type "int")  [assignment]
Found 1 error in 1 file (checked 4 source files)
`;

export const NPM_ERR = `npm error code E404
npm error 404 Not Found - GET https://registry.npmjs.org/not-a-real-package-xyz - Not found
npm error 404
npm error 404  'not-a-real-package-xyz@*' is not in this registry.
npm error A complete log of this run can be found in: /home/u/.npm/_logs/2026-11-07-debug-0.log
`;

export const PNPM_ERR = ` ERR_PNPM_NO_MATCHING_VERSION  No matching version found for left-pad@99.0.0

This error happened while installing the direct dependency of /repo
`;

export const PNPM_OK = `Lockfile is up to date, resolution step is skipped
Packages: +12
++++++++++++
Progress: resolved 12, reused 12, downloaded 0, added 12, done

Done in 1.8s
`;

export const PIP_ERR = `Collecting not-a-pkg
ERROR: Could not find a version that satisfies the requirement not-a-pkg (from versions: none)
ERROR: No matching distribution found for not-a-pkg
`;

export const UV_ERR = `error: No solution found when resolving dependencies:
`;

export const CARGO_ERR = `error: no matching package named \`nope-crate\` found
location searched: crates.io index
`;

export const PLAIN = `hello
world
`;

/** A long run of passing lines, then one failure, with a secret printed in the middle. */
export function longVitestWithSecret(): string {
  const lines = ['', ' RUN  v2.1.4 /repo', ''];
  for (let i = 0; i < 300; i++) lines.push(` ✓ test/t${i}.test.ts (1 test) 1ms`);
  lines.push(`API_KEY=${SECRET}`);
  lines.push('', ' FAIL  test/bad.test.ts > bad > it fails', 'Error: boom', ' ❯ test/bad.test.ts:7:3', '');
  lines.push(' Test Files  1 failed | 300 passed (301)', '      Tests  1 failed | 300 passed (301)');
  return lines.join('\n');
}
