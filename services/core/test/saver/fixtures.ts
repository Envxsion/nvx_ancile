/**
 * ------------------------------------------------------------------
 *  Title    |  Saver fixtures: real-shaped tool output
 *  Ref      |  TX1 (spec TX1a)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Output shaped like what vitest, jest, pytest, cargo, go,
 *           |  tsc, eslint, gcc, clang, logs, JSON and tables really
 *           |  print, with the failing test or first error buried in a
 *           |  long run. Each fixture lists the lines a fold must keep.
 *  How      |  Builders produce the text; `must` is what the quality
 *           |  guard checks survives Max. Nothing here is random: the
 *           |  same fixture is the same bytes every run.
 * ------------------------------------------------------------------
 */

export type Parser = 'tests' | 'build' | 'trace' | 'log' | 'json' | 'table' | 'noise';

export interface Fixture {
  id: string;
  parser: Parser;
  text: string;
  /** Lines that must still be in the folded text: the failing test, the first error, a path, a fact. */
  must: string[];
}

const range = (n: number) => Array.from({ length: n }, (_, i) => i);
const lines = (n: number, f: (i: number) => string) => range(n).map(f).join('\n');
const SEP = '⎯'.repeat(40);

/* ---- test runners ---------------------------------------------------------------- */

function vitest(o: {
  files: number;
  fails: { name: string; file: string; line: number; msg: string }[];
  lib?: boolean;
}): Fixture {
  const out: string[] = [' RUN  v3.2.4 C:/work/app', ''];
  for (const i of range(o.files))
    out.push(` ✓ src/mod${i}/mod${i}.test.ts (${10 + (i % 7)} tests) ${3 + (i % 5)}ms`);
  for (const f of o.fails) {
    out.push(
      ` ❯ ${f.file} (9 tests | 1 failed) 14ms`,
      `   ✓ ${f.name.split(' > ')[0]} > handles empty input 1ms`,
      `   × ${f.name} 3ms`,
    );
  }
  out.push('', `${SEP} Failed Tests ${o.fails.length} ${SEP}`, '');
  o.fails.forEach((f, k) => {
    out.push(
      ` FAIL  ${f.file} > ${f.name}`,
      f.msg,
      '',
      '- Expected',
      '+ Received',
      '',
      ' ❯ ' + `${f.file}:${f.line}:25`,
      `     ${f.line - 2}|   it('${f.name.split(' > ').at(-1)}', () => {`,
      `     ${f.line - 1}|     const r = compute(${k});`,
      `     ${f.line}|     expect(r).toBe(${k + 1});`,
      '       |               ^',
    );
    if (o.lib !== false)
      for (const j of range(12))
        out.push(` ❯ node_modules/vitest/dist/chunk-runtime-${j}.js:${100 + j}:${5 + j}`);
    out.push('', `${SEP}[${k + 1}/${o.fails.length}]${SEP}`, '');
  });
  const total = o.files * 12;
  out.push(
    ` Test Files  ${o.fails.length} failed | ${o.files - o.fails.length} passed (${o.files})`,
    `      Tests  ${o.fails.length} failed | ${total - o.fails.length} passed (${total})`,
    '   Start at  10:00:00',
    '   Duration  4.21s (transform 812ms, setup 0ms, collect 2.1s, tests 1.4s)',
  );
  const first = o.fails[0];
  return {
    id: 'vitest',
    parser: 'tests',
    text: out.join('\n'),
    must: first
      ? [
          `FAIL  ${first.file} > ${first.name}`,
          first.msg,
          `${first.file}:${first.line}`,
          `${o.fails.length} failed |`,
        ]
      : [`${total} passed (${total})`],
  };
}

function jest(o: {
  suites: number;
  fails: { suite: string; name: string; file: string; line: number; msg: string }[];
}): Fixture {
  const out: string[] = [];
  for (const i of range(o.suites))
    out.push(
      `PASS src/area${i}/area${i}.test.ts`,
      `  Area ${i}`,
      `    ✓ does the first thing (${2 + i}ms)`,
      `    ✓ does the second thing (1ms)`,
    );
  for (const f of o.fails) {
    out.push(`FAIL ${f.file}`, `  ${f.suite}`, `    ✕ ${f.name} (6 ms)`, '');
  }
  for (const f of o.fails)
    out.push(
      `  ● ${f.suite} › ${f.name}`,
      '',
      f.msg,
      '',
      '    Expected: 3',
      '    Received: 2',
      '',
      `      ${f.line - 1} |   const total = sum(items);`,
      `    > ${f.line} |   expect(total).toBe(3);`,
      '        |                ^',
      '',
      `      at Object.<anonymous> (${f.file}:${f.line}:20)`,
      ...range(10).map(
        (j) => `      at Promise.then.completed (node_modules/jest-circus/build/utils.js:${200 + j}:28)`,
      ),
      '',
    );
  out.push(
    `Test Suites: ${o.fails.length} failed, ${o.suites} passed, ${o.suites + o.fails.length} total`,
    `Tests:       ${o.fails.length} failed, ${o.suites * 2} passed, ${o.suites * 2 + o.fails.length} total`,
    'Snapshots:   0 total',
    'Time:        5.318 s',
    'Ran all test suites.',
  );
  const f0 = o.fails[0] as (typeof o.fails)[number];
  return {
    id: 'jest',
    parser: 'tests',
    text: out.join('\n'),
    must: [
      `● ${f0.suite} › ${f0.name}`,
      f0.msg,
      `${f0.file}:${f0.line}`,
      `Tests:       ${o.fails.length} failed`,
    ],
  };
}

function pytest(o: {
  files: number;
  fails: { name: string; file: string; line: number; err: string }[];
}): Fixture {
  const out: string[] = [
    '============================= test session starts =============================',
    'platform linux -- Python 3.12.3, pytest-8.3.2, pluggy-1.5.0',
    'rootdir: /work/app',
    `collected ${o.files * 20} items`,
    '',
  ];
  for (const i of range(o.files))
    out.push(
      `tests/test_unit_${i}.py ${'.'.repeat(18)}${i === 0 && o.fails.length ? 'F' : '.'}${'.'}  [${Math.round(((i + 1) / o.files) * 100)}%]`,
    );
  out.push('', '=================================== FAILURES ===================================');
  for (const f of o.fails)
    out.push(
      `_______________________ ${f.name} _______________________`,
      '',
      '    def test_it():',
      `        value = load(${f.line})`,
      `>       assert value == 42`,
      `E       ${f.err}`,
      `E       where 41 = load(${f.line})`,
      '',
      `${f.file}:${f.line}: AssertionError`,
      '',
    );
  out.push('=========================== short test summary info ============================');
  for (const f of o.fails) out.push(`FAILED ${f.file}::${f.name} - ${f.err}`);
  out.push(
    `======================== ${o.fails.length} failed, ${o.files * 20 - o.fails.length} passed in 3.41s ========================`,
  );
  const f0 = o.fails[0] as (typeof o.fails)[number];
  return {
    id: 'pytest',
    parser: 'tests',
    text: out.join('\n'),
    must: [`FAILED ${f0.file}::${f0.name}`, f0.err, `${f0.file}:${f0.line}`, `${o.fails.length} failed, `],
  };
}

function cargo(o: {
  tests: number;
  fails: { name: string; file: string; line: number; msg: string }[];
}): Fixture {
  const out: string[] = [
    '   Compiling app v0.4.0 (/work/app)',
    '    Finished `test` profile [unoptimized + debuginfo] target(s) in 4.12s',
    '     Running unittests src/lib.rs (target/debug/deps/app-3f2a9c1d)',
    '',
    `running ${o.tests} tests`,
  ];
  for (const i of range(o.tests)) out.push(`test module_${i % 9}::case_${i} ... ok`);
  for (const f of o.fails) out.push(`test ${f.name} ... FAILED`);
  out.push('', 'failures:', '');
  for (const f of o.fails)
    out.push(
      `---- ${f.name} stdout ----`,
      `thread '${f.name}' panicked at ${f.file}:${f.line}:9:`,
      f.msg,
      'note: run with `RUST_BACKTRACE=1` environment variable to display a backtrace',
      '',
    );
  out.push(
    'failures:',
    ...o.fails.map((f) => `    ${f.name}`),
    '',
    `test result: FAILED. ${o.tests} passed; ${o.fails.length} failed; 0 ignored; 0 measured; 0 filtered out; finished in 0.31s`,
  );
  const f0 = o.fails[0] as (typeof o.fails)[number];
  return {
    id: 'cargo',
    parser: 'tests',
    text: out.join('\n'),
    must: [`test ${f0.name} ... FAILED`, f0.msg, `${f0.file}:${f0.line}`, 'test result: FAILED.'],
  };
}

function gotest(o: {
  pkgs: number;
  fails: { name: string; file: string; line: number; msg: string }[];
}): Fixture {
  const out: string[] = [];
  for (const i of range(o.pkgs))
    out.push(
      `=== RUN   TestOk${i}`,
      `--- PASS: TestOk${i} (0.00s)`,
      'PASS',
      `ok  \texample.com/app/pkg${i}\t0.0${i % 9}s`,
    );
  for (const f of o.fails)
    out.push(
      `=== RUN   ${f.name}`,
      `    ${f.file}:${f.line}: ${f.msg}`,
      `--- FAIL: ${f.name} (0.01s)`,
      'FAIL',
      `FAIL\texample.com/app/failing\t0.02s`,
    );
  out.push('FAIL');
  const f0 = o.fails[0] as (typeof o.fails)[number];
  return {
    id: 'go',
    parser: 'tests',
    text: out.join('\n'),
    must: [`--- FAIL: ${f0.name}`, f0.msg, `${f0.file}:${f0.line}`, 'FAIL\texample.com/app/failing'],
  };
}

/* ---- build and type errors -------------------------------------------------------- */

function tsc(o: { files: number; per: number }): Fixture {
  const out: string[] = [];
  for (const f of range(o.files))
    for (const k of range(o.per)) {
      const kind = k % 3;
      out.push(
        kind === 0
          ? `src/feature${f}/index.ts(${10 + k * 4},${5 + k}): error TS2322: Type 'string' is not assignable to type 'number'.`
          : kind === 1
            ? `src/feature${f}/index.ts(${10 + k * 4},${5 + k}): error TS2339: Property 'name${k}' does not exist on type 'Row'.`
            : `src/feature${f}/index.ts(${10 + k * 4},${5 + k}): error TS7006: Parameter 'x${k}' implicitly has an 'any' type.`,
      );
    }
  out.push('', `Found ${o.files * o.per} errors in ${o.files} files.`);
  return {
    id: 'tsc',
    parser: 'build',
    text: out.join('\n'),
    must: [
      'src/feature0/index.ts',
      "error TS2322: Type 'string' is not assignable to type 'number'.",
      '10',
      `Found ${o.files * o.per} errors in ${o.files} files.`,
    ],
  };
}

function eslint(o: { files: number; per: number }): Fixture {
  const out: string[] = [];
  for (const f of range(o.files)) {
    out.push(`/work/app/src/pages/page${f}.tsx`);
    for (const k of range(o.per))
      out.push(
        `  ${20 + k * 3}:${7 + k}  ${k % 4 === 0 ? 'error' : 'warning'}  ${k % 2 ? "'useThing' is defined but never used" : 'Unexpected console statement'}  ${k % 2 ? 'no-unused-vars' : 'no-console'}`,
      );
    out.push('');
  }
  out.push(
    `✖ ${o.files * o.per} problems (${Math.ceil(o.per / 4) * o.files} errors, ${o.files * o.per - Math.ceil(o.per / 4) * o.files} warnings)`,
  );
  return {
    id: 'eslint',
    parser: 'build',
    text: out.join('\n'),
    must: [
      '/work/app/src/pages/page0.tsx',
      "'useThing' is defined but never used",
      `✖ ${o.files * o.per} problems`,
    ],
  };
}

function rustc(o: { n: number }): Fixture {
  const out: string[] = ['   Compiling app v0.4.0 (/work/app)'];
  for (const i of range(o.n))
    out.push(
      i % 2
        ? 'error[E0382]: borrow of moved value: `buf`'
        : 'error[E0425]: cannot find value `total` in this scope',
      ` --> src/engine/mod${i % 4}.rs:${30 + i}:${9 + i}`,
      '  |',
      `${30 + i} |     let n = ${i % 2 ? 'buf.len()' : 'total + 1'};`,
      '  |                 ^^^ not found in this scope',
      '',
    );
  out.push(`error: could not compile \`app\` (lib) due to ${o.n} previous errors`);
  return {
    id: 'rustc',
    parser: 'build',
    text: out.join('\n'),
    must: [
      'src/engine/mod0.rs',
      'error[E0425]: cannot find value `total` in this scope',
      `could not compile \`app\``,
    ],
  };
}

function gcc(o: { n: number; clang?: boolean }): Fixture {
  const out: string[] = [];
  for (const i of range(o.n)) {
    out.push(
      `src/net/conn${i % 3}.c:${40 + i}:${12 + (i % 5)}: error: ${i % 2 ? "'sock_t' undeclared (first use in this function)" : "implicit declaration of function 'dial_peer'"}`,
      `   ${40 + i} |     sock_t s = dial_peer(addr);`,
      '      |     ^~~~~~',
    );
    if (o.clang) out.push('1 error generated.');
  }
  out.push('make: *** [Makefile:88: build/conn.o] Error 1');
  return {
    id: o.clang ? 'clang' : 'gcc',
    parser: 'build',
    text: out.join('\n'),
    must: [
      'src/net/conn0.c',
      "implicit declaration of function 'dial_peer'",
      'make: *** [Makefile:88: build/conn.o] Error 1',
    ],
  };
}

/* ---- stack traces ---------------------------------------------------------------------- */

function nodeTrace(o: { lib: number; own: number; msg: string }): Fixture {
  const out = [
    `Error: ${o.msg}`,
    ...range(o.own).map((i) => `    at handler${i} (/work/app/src/api/handler${i}.ts:${20 + i}:11)`),
    ...range(o.lib).map(
      (i) =>
        `    at Layer.handle [as handle_request] (/work/app/node_modules/express/lib/router/layer.js:${95 + i}:5)`,
    ),
    '    at node:internal/process/task_queues:95:5',
  ];
  return {
    id: 'node-trace',
    parser: 'trace',
    text: out.join('\n'),
    must: [`Error: ${o.msg}`, 'at handler0 (/work/app/src/api/handler0.ts:20:11)'],
  };
}

function pyTrace(o: { lib: number; msg: string }): Fixture {
  const out = [
    'Traceback (most recent call last):',
    '  File "/work/app/main.py", line 12, in <module>',
    '    run()',
  ];
  for (const i of range(o.lib))
    out.push(
      `  File "/usr/lib/python3.12/site-packages/lib${i}/core.py", line ${50 + i}, in step`,
      '    return self._next(x)',
    );
  out.push(`ValueError: ${o.msg}`);
  return {
    id: 'py-trace',
    parser: 'trace',
    text: out.join('\n'),
    must: ['File "/work/app/main.py", line 12', `ValueError: ${o.msg}`],
  };
}

/* ---- logs ------------------------------------------------------------------------------- */

function logs(o: { n: number; level: 'iso' | 'clock'; error: string }): Fixture {
  const out: string[] = [];
  for (const i of range(o.n)) {
    const ts =
      o.level === 'iso'
        ? `2026-11-02T10:${String(Math.floor(i / 60) % 60).padStart(2, '0')}:${String(i % 60).padStart(2, '0')}.${100 + (i % 800)}Z`
        : `[10:${String(Math.floor(i / 60) % 60).padStart(2, '0')}:${String(i % 60).padStart(2, '0')}]`;
    if (i === Math.floor(o.n / 2)) out.push(`${ts} ERROR ${o.error}`);
    else
      out.push(
        i % 5 === 0
          ? `${ts} INFO health check ok in ${3 + (i % 4)}ms`
          : `${ts} DEBUG polled queue "jobs" depth=${i % 9}`,
      );
  }
  return { id: `log-${o.level}`, parser: 'log', text: out.join('\n'), must: [`ERROR ${o.error}`] };
}

/* ---- JSON and tables --------------------------------------------------------------------- */

function jsonRows(o: { n: number; failIndex: number | null }): Fixture {
  const rows = range(o.n).map((i) => ({
    id: `ord_${1000 + i}`,
    customer: `cust_${i % 40}`,
    total: 10 + i,
    currency: 'GBP',
    status: i === o.failIndex ? 'failed' : 'paid',
    error: i === o.failIndex ? 'card declined (insufficient funds)' : null,
  }));
  const text = JSON.stringify({ page: 1, total: o.n, data: rows }, null, 2);
  return {
    id: 'json-rows',
    parser: 'json',
    text,
    must: [
      `${o.n} items`,
      ...(o.failIndex !== null
        ? ['card declined (insufficient funds)', `ord_${1000 + o.failIndex}`]
        : ['ord_1000']),
    ],
  };
}

function jsonNested(o: { n: number }): Fixture {
  const text = JSON.stringify(
    {
      ok: true,
      repo: 'acme/app',
      branches: range(o.n).map((i) => ({
        name: `feature/${i}`,
        sha: `a${i}b2c3d4`.padEnd(40, '0'),
        protected: false,
      })),
      default_branch: 'main',
    },
    null,
    2,
  );
  return { id: 'json-nested', parser: 'json', text, must: ['acme/app', `${o.n} items`, 'default_branch'] };
}

function table(o: { n: number; sep: '|' | ',' | '\t'; bad: number | null }): Fixture {
  const row = (cells: string[]) => (o.sep === '|' ? `| ${cells.join(' | ')} |` : cells.join(o.sep));
  const head = row(['id', 'name', 'region', 'status']);
  const body = range(o.n).map((i) =>
    row([
      String(i + 1),
      `host-${i}`,
      i % 2 ? 'eu-west' : 'us-east',
      i === o.bad ? 'ERROR unreachable' : 'running',
    ]),
  );
  const text = [head, ...(o.sep === '|' ? ['| --- | --- | --- | --- |'] : []), ...body].join('\n');
  return {
    id: `table-${o.sep === '\t' ? 'tsv' : o.sep === ',' ? 'csv' : 'md'}`,
    parser: 'table',
    text,
    must: [head, `${o.n} rows`, ...(o.bad !== null ? [`host-${o.bad}`, 'ERROR unreachable'] : [])],
  };
}

/* ---- terminal noise ------------------------------------------------------------------------- */

function noisy(o: { steps: number; blob?: boolean }): Fixture {
  const out: string[] = [];
  for (const i of range(o.steps)) out.push(`\u001b[32m✔\u001b[0m step ${i} \u001b[2mcached\u001b[22m`);
  for (const p of range(30))
    out.push(`Downloading deps [${'='.repeat(p)}${' '.repeat(30 - p)}] ${Math.round((p / 30) * 100)}%`);
  out.push('\u001b[31mERROR\u001b[0m build failed: missing field `edition` in Cargo.toml');
  if (o.blob) out.push(`avatar: ${'QUJDRA'.repeat(400)}`);
  return {
    id: o.blob ? 'noise-blob' : 'noise-ansi',
    parser: 'noise',
    text: out.join('\n'),
    must: ['ERROR build failed: missing field `edition` in Cargo.toml'],
  };
}

const f = (x: Fixture, id: string): Fixture => ({ ...x, id });

/** At least 8 real-shaped fixtures per parser. */
export const FIXTURES: Fixture[] = [
  // test runners (12)
  f(
    vitest({
      files: 60,
      fails: [
        {
          name: 'billing > rounds half up to the cent',
          file: 'src/billing/billing.test.ts',
          line: 42,
          msg: 'AssertionError: expected 1.005 to be 1.01 // Object.is equality',
        },
      ],
    }),
    'vitest-one-failure',
  ),
  f(
    vitest({
      files: 90,
      fails: [
        {
          name: 'auth > rejects an expired token',
          file: 'src/auth/auth.test.ts',
          line: 88,
          msg: 'AssertionError: expected 200 to be 401',
        },
        {
          name: 'cart > keeps quantity on reload',
          file: 'src/cart/cart.test.ts',
          line: 17,
          msg: "TypeError: Cannot read properties of undefined (reading 'qty')",
        },
        {
          name: 'router > falls back to /404',
          file: 'src/router/router.test.ts',
          line: 131,
          msg: 'AssertionError: expected "/home" to be "/404"',
        },
      ],
    }),
    'vitest-three-failures',
  ),
  f(vitest({ files: 120, fails: [] }), 'vitest-all-pass'),
  f(
    vitest({
      files: 40,
      lib: false,
      fails: [
        {
          name: 'parser > reads a trailing comma',
          file: 'src/parser/parser.test.ts',
          line: 9,
          msg: 'SyntaxError: Unexpected token } in JSON at position 31',
        },
      ],
    }),
    'vitest-no-library-frames',
  ),
  f(
    jest({
      suites: 70,
      fails: [
        {
          suite: 'Invoice',
          name: 'adds up line items',
          file: 'src/invoice/invoice.test.ts',
          line: 55,
          msg: 'expect(received).toBe(expected) // Object.is equality',
        },
      ],
    }),
    'jest-one-failure',
  ),
  f(
    jest({
      suites: 100,
      fails: [
        {
          suite: 'Queue',
          name: 'drains in order',
          file: 'src/queue/queue.test.ts',
          line: 23,
          msg: 'expect(received).toEqual(expected) // deep equality',
        },
        {
          suite: 'Cache',
          name: 'evicts the oldest entry',
          file: 'src/cache/cache.test.ts',
          line: 71,
          msg: 'expect(received).toBeUndefined()',
        },
      ],
    }),
    'jest-two-failures',
  ),
  f(
    pytest({
      files: 50,
      fails: [
        { name: 'test_loads_the_answer', file: 'tests/test_unit_0.py', line: 31, err: 'assert 41 == 42' },
      ],
    }),
    'pytest-one-failure',
  ),
  f(
    pytest({
      files: 80,
      fails: [
        { name: 'test_loads_the_answer', file: 'tests/test_unit_0.py', line: 31, err: 'assert 41 == 42' },
        {
          name: 'test_rejects_bad_input',
          file: 'tests/test_unit_3.py',
          line: 77,
          err: "Failed: DID NOT RAISE <class 'ValueError'>",
        },
        {
          name: 'test_writes_the_file',
          file: 'tests/test_unit_9.py',
          line: 12,
          err: "FileNotFoundError: [Errno 2] No such file or directory: 'out/report.txt'",
        },
        { name: 'test_retries_twice', file: 'tests/test_unit_11.py', line: 140, err: 'assert 3 == 2' },
      ],
    }),
    'pytest-four-failures',
  ),
  f(
    cargo({
      tests: 160,
      fails: [
        {
          name: 'engine::tests::splits_on_gap',
          file: 'src/engine/mod.rs',
          line: 212,
          msg: 'assertion `left == right` failed: expected 3 chunks, got 2',
        },
      ],
    }),
    'cargo-one-failure',
  ),
  f(
    cargo({
      tests: 220,
      fails: [
        {
          name: 'store::tests::reopens_cleanly',
          file: 'src/store.rs',
          line: 88,
          msg: 'called `Result::unwrap()` on an `Err` value: Corrupt("wal")',
        },
        {
          name: 'store::tests::compacts_old_segments',
          file: 'src/store.rs',
          line: 140,
          msg: 'assertion failed: seg.len() < 4',
        },
      ],
    }),
    'cargo-two-failures',
  ),
  f(
    gotest({
      pkgs: 80,
      fails: [{ name: 'TestParseDuration', file: 'parse_test.go', line: 34, msg: 'got 90s, want 1m30s' }],
    }),
    'go-one-failure',
  ),
  f(
    gotest({
      pkgs: 120,
      fails: [
        { name: 'TestRetryBackoff', file: 'retry_test.go', line: 61, msg: 'delay 4s exceeds the cap of 2s' },
        { name: 'TestRetryStops', file: 'retry_test.go', line: 90, msg: 'expected 3 attempts, made 5' },
      ],
    }),
    'go-two-failures',
  ),
  // build errors (9)
  f(tsc({ files: 6, per: 12 }), 'tsc-six-files'),
  f(tsc({ files: 2, per: 30 }), 'tsc-two-files'),
  f(tsc({ files: 14, per: 9 }), 'tsc-fourteen-files'),
  f(eslint({ files: 8, per: 10 }), 'eslint-eight-files'),
  f(eslint({ files: 3, per: 24 }), 'eslint-three-files'),
  f(rustc({ n: 14 }), 'rustc-fourteen'),
  f(rustc({ n: 40 }), 'rustc-forty'),
  f(gcc({ n: 20 }), 'gcc-twenty'),
  f(gcc({ n: 25, clang: true }), 'clang-twenty-five'),
  // stack traces (8)
  f(nodeTrace({ lib: 40, own: 4, msg: 'connect ECONNREFUSED 127.0.0.1:5432' }), 'node-trace-1'),
  f(nodeTrace({ lib: 80, own: 2, msg: "Cannot read properties of null (reading 'id')" }), 'node-trace-2'),
  f(nodeTrace({ lib: 25, own: 9, msg: 'Unexpected end of JSON input' }), 'node-trace-3'),
  f(nodeTrace({ lib: 120, own: 1, msg: 'Maximum call stack size exceeded' }), 'node-trace-4'),
  f(pyTrace({ lib: 30, msg: "invalid literal for int() with base 10: '12a'" }), 'py-trace-1'),
  f(pyTrace({ lib: 60, msg: 'dictionary changed size during iteration' }), 'py-trace-2'),
  f(pyTrace({ lib: 18, msg: 'x must be positive' }), 'py-trace-3'),
  f(pyTrace({ lib: 45, msg: 'cannot unpack non-iterable NoneType object' }), 'py-trace-4'),
  // logs (8)
  f(logs({ n: 400, level: 'iso', error: 'upstream timeout after 30000ms (db-replica-2)' }), 'log-iso-400'),
  f(logs({ n: 900, level: 'iso', error: 'lease lost for shard 14' }), 'log-iso-900'),
  f(logs({ n: 250, level: 'clock', error: 'cannot bind port 7701: address in use' }), 'log-clock-250'),
  f(logs({ n: 600, level: 'clock', error: 'disk full on /var/lib/data' }), 'log-clock-600'),
  f(logs({ n: 300, level: 'iso', error: 'certificate expired for api.example.com' }), 'log-iso-300'),
  f(logs({ n: 1200, level: 'iso', error: 'worker 3 crashed (signal 9)' }), 'log-iso-1200'),
  f(logs({ n: 180, level: 'clock', error: 'migration 0042 failed: duplicate column' }), 'log-clock-180'),
  f(logs({ n: 500, level: 'clock', error: 'quota exceeded for tenant acme' }), 'log-clock-500'),
  // JSON (8)
  f(jsonRows({ n: 120, failIndex: 77 }), 'json-orders-failed-row'),
  f(jsonRows({ n: 200, failIndex: null }), 'json-orders-200'),
  f(jsonRows({ n: 60, failIndex: 3 }), 'json-orders-early-failure'),
  f(jsonRows({ n: 500, failIndex: 499 }), 'json-orders-last-failure'),
  f(jsonNested({ n: 80 }), 'json-branches-80'),
  f(jsonNested({ n: 150 }), 'json-branches-150'),
  f(jsonNested({ n: 40 }), 'json-branches-40'),
  f(jsonRows({ n: 90, failIndex: 45 }), 'json-orders-middle'),
  // tables (8)
  f(table({ n: 80, sep: '|', bad: 61 }), 'table-md-error-row'),
  f(table({ n: 150, sep: '|', bad: null }), 'table-md-150'),
  f(table({ n: 100, sep: ',', bad: 33 }), 'table-csv-error-row'),
  f(table({ n: 300, sep: ',', bad: null }), 'table-csv-300'),
  f(table({ n: 90, sep: '\t', bad: 10 }), 'table-tsv-error-row'),
  f(table({ n: 200, sep: '\t', bad: null }), 'table-tsv-200'),
  f(table({ n: 60, sep: '|', bad: 59 }), 'table-md-last-error'),
  f(table({ n: 120, sep: ',', bad: 0 }), 'table-csv-first-error'),
  // noise (8)
  f(noisy({ steps: 40 }), 'noise-ansi-40'),
  f(noisy({ steps: 120 }), 'noise-ansi-120'),
  f(noisy({ steps: 20, blob: true }), 'noise-blob-20'),
  f(noisy({ steps: 60, blob: true }), 'noise-blob-60'),
  f(
    {
      ...noisy({ steps: 30 }),
      id: 'noise-redraw',
      text: `${lines(60, (i) => `fetching crates ${i * 2}%\rfetching crates ${i * 2 + 1}%\rfetching crates done`)}\n\u001b[31mERROR\u001b[0m build failed: missing field \`edition\` in Cargo.toml`,
    },
    'noise-redraw',
  ),
  f(
    {
      ...noisy({ steps: 30 }),
      id: 'noise-bars',
      text: `${lines(80, (i) => `  ${String(Math.min(100, i * 2)).padStart(3)}%|${'█'.repeat(Math.min(20, i))}${' '.repeat(Math.max(0, 20 - i))}| ${i}/80 [00:0${i % 9}<00:01]`)}\n\u001b[31mERROR\u001b[0m build failed: missing field \`edition\` in Cargo.toml`,
    },
    'noise-bars',
  ),
  f(noisy({ steps: 200 }), 'noise-ansi-200'),
  f(noisy({ steps: 10, blob: true }), 'noise-blob-10'),
];

/** Text that looks like none of the above: a fold must leave it exactly as it was. */
export const UNRECOGNISED: string[] = [
  lines(120, (i) => `The committee met on day ${i} and reviewed item ${i} of the agenda without objection.`),
  'a short note that is plainly prose and nothing else.',
  `function add(a, b) {\n  return a + b;\n}\n`.repeat(40),
  lines(200, (i) => `${i}\t${'x'.repeat(i % 17)}`),
  JSON.stringify({ a: 1, b: [1, 2, 3], c: { d: 'e' } }, null, 2).repeat(1),
  '# Title\n\n' +
    lines(80, (i) => `Paragraph ${i} with several different words in it, none of them a log level.`),
  lines(90, (i) => `Line ${i}: ${['alpha', 'beta', 'gamma', 'delta'][i % 4]} ${i * 7}`),
];
