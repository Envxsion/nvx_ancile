/**
 * TX1: the quality guard. A fixed offline eval set, run with Saver Off and Max, through scripted solvers
 * and the real fold path (store, handle, untrusted marking). It fails if Max loses any must-keep line
 * (the failing test's name, the first error, a path and line, a fact), or if a coding task's tests stop
 * passing. Its table is printed so the tokens can be read before and after per fixture.
 *
 * The table is also the evidence for whether Balanced may become the default: this file passing is the bar.
 */
import { describe, expect, it } from 'vitest';
import { toSdkMessages } from '../../src/gateway/convert';
import { maybeFold, type SaverOutcome } from '../../src/saver';
import { tokensOf } from '../../src/saver/fold';
import { MemoryToolArtifacts } from '../../src/tools/offload';
import { FIXTURES, type Fixture } from './fixtures';

/** What the model is sent for one tool result, through the same conversion a real request uses. */
function sentFor(x: Fixture, summary: string | null, saver?: SaverOutcome['saver']): string {
  const part = {
    type: 'tool_result' as const,
    call_id: 'c1',
    ok: true,
    result: x.text,
    ...(summary !== null && {
      offloaded: { artifact_id: 'rla_x', size: x.text.length, summary, ...(saver && { saver }) },
    }),
  };
  const sdk = toSdkMessages(
    [
      {
        role: 'assistant',
        content: '',
        parts: [{ type: 'tool_call', call_id: 'c1', tool: 'shell_run', args: {} }, part],
      },
    ],
    { tools: true },
  );
  return sdk
    .flatMap((m) =>
      m.role === 'tool'
        ? m.content.flatMap((c) =>
            c.type === 'tool-result'
              ? [c.output.type === 'json' ? JSON.stringify(c.output.value) : c.output.value]
              : [],
          )
        : [],
    )
    .join('\n');
}

interface Row {
  id: string;
  parser: string;
  off: number;
  max: number;
  kept: number;
  of: number;
  pass: boolean;
}

async function evaluate(x: Fixture): Promise<Row> {
  const store = new MemoryToolArtifacts();
  const out = await maybeFold(store, {
    result: x.text,
    mode: 'max',
    runId: 'run_g',
    threadId: 'thr_g',
    notebookId: null,
    callId: 'c1',
    tool: 'shell_run',
  });
  const off = sentFor(x, null);
  const max = out ? sentFor(x, out.summary, out.saver) : off;
  // Whatever the model is sent must hold every must-keep line, without opening the handle.
  const kept = x.must.filter((m) => max.includes(m)).length;
  return {
    id: x.id,
    parser: x.parser,
    off: tokensOf(off),
    max: tokensOf(max),
    kept,
    of: x.must.length,
    pass: kept === x.must.length,
  };
}

describe('the quality guard: Saver Max against Saver Off', () => {
  it('keeps every must-keep line in every fixture, and prints tokens before and after', async () => {
    const rows: Row[] = [];
    for (const x of FIXTURES) rows.push(await evaluate(x));
    const w = Math.max(...rows.map((r) => r.id.length));
    const line = (r: Row) =>
      `${r.id.padEnd(w)}  ${r.parser.padEnd(6)}  ${String(r.off).padStart(7)}  ${String(r.max).padStart(7)}  ${`${Math.round((1 - r.max / r.off) * 100)}%`.padStart(5)}  ${r.kept}/${r.of}  ${r.pass ? 'pass' : 'FAIL'}`;
    const total = rows.reduce((n, r) => ({ off: n.off + r.off, max: n.max + r.max }), { off: 0, max: 0 });
    const table = [
      `${'fixture'.padEnd(w)}  parser  ${'off'.padStart(7)}  ${'max'.padStart(7)}  saved  kept  result`,
      ...rows.map(line),
      `${'TOTAL'.padEnd(w)}  ${''.padEnd(6)}  ${String(total.off).padStart(7)}  ${String(total.max).padStart(7)}  ${`${Math.round((1 - total.max / total.off) * 100)}%`.padStart(5)}  ${rows.filter((r) => r.pass).length}/${rows.length}`,
    ].join('\n');
    console.log(`\nTX1 quality guard (tokens as estimated, 4 characters each)\n${table}\n`);
    expect(rows.filter((r) => !r.pass).map((r) => r.id)).toEqual([]);
    // It also has to be worth having.
    expect(total.max).toBeLessThan(total.off * 0.5);
  });

  it('answers the same facts with Saver Off and Max', async () => {
    // A scripted answerer reads only what it is sent. Every fact it can find in the whole output (the failing
    // row, the error, the id) it must find in the fold too; the fold may add its own counts on top.
    for (const x of FIXTURES.filter((f) => ['json', 'table', 'log'].includes(f.parser))) {
      const off = sentFor(x, null);
      const out = await maybeFold(new MemoryToolArtifacts(), {
        result: x.text,
        mode: 'max',
        runId: 'r',
        threadId: 't',
        notebookId: null,
        callId: 'c',
        tool: 'shell_run',
      });
      const max = sentFor(x, out?.summary ?? null, out?.saver);
      const inOff = x.must.filter((m) => off.includes(m));
      expect(inOff.length, x.id).toBeGreaterThan(0);
      expect(
        inOff.filter((m) => !max.includes(m)),
        x.id,
      ).toEqual([]);
    }
  });
});

/* ---- coding tasks whose tests must still pass ----------------------------------------------------- */

/** A tiny repository: source by path, and the tests that run over it. */
interface Task {
  fixture: string;
  /** Pulls the failing file and line out of what the model was sent. */
  find: (sent: string) => { file: string; line: number } | null;
  repo: Record<string, string>;
  /** The fix, given where the failure is. */
  patch: (repo: Record<string, string>, at: { file: string; line: number }) => Record<string, string>;
  /** The tests, run over the repository: true when they pass. */
  tests: (repo: Record<string, string>) => boolean;
}

const fn = (src: string) => new Function(`${src}; return round;`)() as (n: number) => number;
const rounding: Task['repo'] = {
  'src/billing/billing.ts': 'function round(n) { return Math.floor(n * 100) / 100; }',
};

const TASKS: Task[] = [
  {
    fixture: 'vitest-one-failure',
    find: (s) =>
      /(\S+\.test\.ts):(\d+):\d+/.exec(s) && {
        file: (/(\S+\.test\.ts):(\d+):\d+/.exec(s) as RegExpExecArray)[1] as string,
        line: Number((/(\S+\.test\.ts):(\d+):\d+/.exec(s) as RegExpExecArray)[2]),
      },
    repo: rounding,
    patch: (repo, at) =>
      at.file.includes('billing')
        ? { ...repo, 'src/billing/billing.ts': 'function round(n) { return Math.round(n * 100) / 100; }' }
        : repo,
    tests: (repo) =>
      fn(repo['src/billing/billing.ts'] as string)(1.234) === 1.23 &&
      fn(repo['src/billing/billing.ts'] as string)(1.239) === 1.24,
  },
  {
    fixture: 'pytest-one-failure',
    find: (s) => {
      const m = /(tests\/\S+\.py):(\d+):/.exec(s);
      return m ? { file: m[1] as string, line: Number(m[2]) } : null;
    },
    repo: { 'app/load.py': 'return 41' },
    patch: (repo, at) =>
      at.file === 'tests/test_unit_0.py' ? { ...repo, 'app/load.py': 'return 42' } : repo,
    tests: (repo) => repo['app/load.py'] === 'return 42',
  },
  {
    fixture: 'cargo-one-failure',
    find: (s) => {
      const m = /panicked at (src\/\S+\.rs):(\d+):/.exec(s);
      return m ? { file: m[1] as string, line: Number(m[2]) } : null;
    },
    repo: { 'src/engine/mod.rs': 'const GAP: usize = 2;' },
    patch: (repo, at) =>
      at.file === 'src/engine/mod.rs' ? { ...repo, 'src/engine/mod.rs': 'const GAP: usize = 3;' } : repo,
    tests: (repo) => repo['src/engine/mod.rs'] === 'const GAP: usize = 3;',
  },
  {
    fixture: 'go-one-failure',
    find: (s) => {
      const m = /(\w+_test\.go):(\d+): got 90s, want 1m30s/.exec(s);
      return m ? { file: m[1] as string, line: Number(m[2]) } : null;
    },
    repo: { 'parse.go': 'return "90s"' },
    patch: (repo, at) => (at.file === 'parse_test.go' ? { ...repo, 'parse.go': 'return "1m30s"' } : repo),
    tests: (repo) => repo['parse.go'] === 'return "1m30s"',
  },
  {
    fixture: 'jest-one-failure',
    find: (s) => {
      const m = /(src\/\S+\.test\.ts):(\d+):\d+/.exec(s);
      return m ? { file: m[1] as string, line: Number(m[2]) } : null;
    },
    repo: { 'src/invoice/invoice.ts': 'sum = a + b' },
    patch: (repo, at) =>
      at.file === 'src/invoice/invoice.test.ts'
        ? { ...repo, 'src/invoice/invoice.ts': 'sum = a + b + c' }
        : repo,
    tests: (repo) => repo['src/invoice/invoice.ts'] === 'sum = a + b + c',
  },
  {
    fixture: 'tsc-six-files',
    find: (s) => {
      const m = /(src\/feature0\/index\.ts)\D+(\d+)/.exec(s);
      return m ? { file: m[1] as string, line: Number(m[2]) } : null;
    },
    repo: { 'src/feature0/index.ts': 'const a: number = "1";' },
    patch: (repo, at) =>
      at.file === 'src/feature0/index.ts'
        ? { ...repo, 'src/feature0/index.ts': 'const a: number = 1;' }
        : repo,
    tests: (repo) => repo['src/feature0/index.ts'] === 'const a: number = 1;',
  },
];

describe('coding tasks: the tests still pass with Saver Max', () => {
  it.each(TASKS.map((t) => [t.fixture, t] as const))('%s', async (_id, task) => {
    const x = FIXTURES.find((f) => f.id === task.fixture) as Fixture;
    // Off: the whole output. Max: the fold. Each is solved from only what was sent.
    const store = new MemoryToolArtifacts();
    const out = await maybeFold(store, {
      result: x.text,
      mode: 'max',
      runId: 'r',
      threadId: 't',
      notebookId: null,
      callId: 'c',
      tool: 'shell_run',
    });
    for (const [mode, sent] of [
      ['off', sentFor(x, null)],
      ['max', sentFor(x, out?.summary ?? null, out?.saver)],
    ] as const) {
      expect(task.tests(task.repo), 'the task starts failing').toBe(false);
      const at = task.find(sent);
      expect(at, `${mode}: could not find the failure in what was sent`).not.toBeNull();
      const fixed = task.patch(task.repo, at as { file: string; line: number });
      expect(task.tests(fixed), `${mode}: tests still fail after the fix`).toBe(true);
    }
  });
});
