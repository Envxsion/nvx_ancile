/**
 * ------------------------------------------------------------------
 *  Title    |  Saver: test runner output
 *  Ref      |  TX1 (spec TX1a) · TS3
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  A test run returns hundreds of passing lines to show a
 *           |  few failures. This keeps the summary line and, for each
 *           |  failing test, its name, its message and the first frames
 *           |  of its stack; passing lines become a count.
 *  How      |  One pure function per runner (vitest, jest, pytest,
 *           |  cargo test, go test), picked by the runner's own
 *           |  markers. Text that is none of them comes back null, so
 *           |  the caller leaves it as it was.
 *  Note     |  A failing test's name, its first error line and the
 *           |  file and line are the must-keep lines. The quality
 *           |  guard (test/saver/guard.test.ts) fails if one is lost.
 * ------------------------------------------------------------------
 */

import { collapseFrames } from './noise';

/** Most lines of one failure kept besides its frames. */
const BLOCK_LINES = 30;
/** Most failures shown in full; the rest are listed by name. */
const MAX_FAILURES = 25;

interface Runner {
  name: string;
  detect: RegExp;
  /** A line that opens a failure block. */
  start: RegExp;
  /** A line that ends one (a summary, a separator). */
  end: RegExp;
  /** A line that only says something passed or ran. */
  pass: RegExp;
  /** A line kept wherever it is (summary, one-line failure lists). */
  keep: RegExp;
  /** Output printed before the line that opens a failure belongs to it (go test prints the message first). */
  lead?: true;
}

const RUNNERS: Runner[] = [
  {
    name: 'vitest',
    detect: /^\s*(?:Test Files|Tests)\s{2,}.*(?:passed|failed)|^\s*(?:RUN|✓|❯|×)\s+.*\.(?:test|spec)\./m,
    start: /^\s*(?:FAIL)\s{1,}\S.*(?:>|\[)|^\s*(?:FAIL)\s+\S+\s*$/,
    end: /^\s*(?:⎯{3,}|Test Files\s|Tests\s{2}|Test Suites?:|Duration\s|Start at\s)/,
    pass: /^\s*(?:✓|√|PASS|stdout \||stderr \|)\s|^\s*(?:RUN)\s/,
    keep: /^\s*(?:Test Files|Tests|Duration|Start at)\s{2,}|^\s*(?:×|✗|✕)\s|^\s*❯\s+\S+\.(?:test|spec)\./,
  },
  {
    name: 'jest',
    detect: /^Tests:\s+.*total|^Test Suites:\s/m,
    start: /^\s*●\s+(?!Console)\S/,
    end: /^(?:Test Suites:|Tests:|Snapshots:|Time:|Ran all test suites)/,
    pass: /^\s*(?:✓|√|PASS)\s/,
    keep: /^(?:Test Suites:|Tests:|Snapshots:|Time:|Ran all test suites)|^\s*FAIL\s|^\s*(?:✕|×)\s/,
  },
  {
    name: 'pytest',
    detect:
      /^=+ test session starts =+|^=+ .*\b(?:passed|failed|error|errors)\b.* in [\d.]+s.* =+$|^collected \d+ items?/m,
    start: /^_{3,}\s.+\s_{3,}$/,
    end: /^={3,}\s/,
    pass: /^\S+\.py\s+[.FEsxX]+(?:\s+\[\s*\d+%\])?\s*$|^(?:platform|rootdir|plugins|cachedir|configfile|collected|collecting)\b/,
    keep: /^={3,}\s.*={3,}$|^(?:FAILED|ERROR)\s\S+|^SUMMARY|^short test summary/,
  },
  {
    name: 'cargo test',
    detect: /^running \d+ tests?$|^test result: (?:ok|FAILED)\./m,
    start: /^---- .* ----$/,
    end: /^(?:failures:\s*$|test result:)/,
    pass: /^test \S+ \.\.\. (?:ok|ignored)\s*$|^\s*(?:Compiling|Downloaded|Downloading|Finished|Running|Doc-tests|Blocking|Fresh)\b/,
    keep: /^running \d+ tests?$|^test result:|^test \S+ \.\.\. (?:FAILED|failed)|^failures:\s*$|^\s{4}\S+::\S+\s*$/,
  },
  {
    name: 'go test',
    detect: /^(?:=== RUN|--- (?:PASS|FAIL):|ok\s+\S+\s+[\d.]+s|FAIL\s+\S+\s+[\d.]+s)/m,
    start: /^\s*--- FAIL:|^panic: /,
    end: /^(?:ok\s|FAIL\s|PASS$|FAIL$|=== RUN|--- PASS)/,
    pass: /^\s*(?:=== (?:RUN|PAUSE|CONT|NAME)|--- (?:PASS|SKIP):)|^PASS$/,
    keep: /^(?:ok|FAIL)\s+\S+|^FAIL$|^\s*--- FAIL:/,
    lead: true,
  },
];

/** A runner's own total line: seeing one means the output is a whole run, not a fragment. */
const SUMMARY =
  /^\s*(?:Test Files|Tests)\s{2,}|^(?:Test Suites:|Tests:|test result:|ok\s|FAIL\s)|^=+ .*\b(?:passed|failed|error)/;

const plural = (n: number, one: string, many = `${one}s`) =>
  `${n.toLocaleString('en-GB')} ${n === 1 ? one : many}`;

/**
 * The lines of one failure: all its message lines up to a cap, with the stack trimmed to the first
 * frames of the person's own code.
 */
function failure(block: string[]): string[] {
  const trimmed = collapseFrames(block, 5);
  if (trimmed.length <= BLOCK_LINES) return trimmed;
  // The first lines hold the name and the message; the last holds how it ended.
  const head = trimmed.slice(0, BLOCK_LINES - 3);
  const left = trimmed.length - (BLOCK_LINES - 3) - 2;
  return [...head, `    … ${plural(left, 'line')} of this failure left out`, ...trimmed.slice(-2)];
}

export function foldTests(text: string): string | null {
  const runner = RUNNERS.find((r) => r.detect.test(text));
  if (!runner) return null;
  const lines = text.split('\n');
  const out: string[] = [];
  const blocks: string[][] = [];
  let block: string[] | null = null;
  let passed = 0;
  let other = 0;
  let sawSummary = false;
  const closeBlock = () => {
    if (block) blocks.push(block);
    block = null;
  };
  /** Lines since the last passing or running line, for runners that print a failure's message first. */
  let lead: string[] = [];
  for (const line of lines) {
    if (runner.start.test(line)) {
      closeBlock();
      block = [...lead, line].filter((l) => l.trim() !== '');
      lead = [];
      continue;
    }
    if (block) {
      if (!runner.end.test(line)) {
        block.push(line);
        continue;
      }
      closeBlock();
    }
    if (runner.keep.test(line)) {
      if (SUMMARY.test(line)) sawSummary = true;
      out.push(line);
    } else if (runner.pass.test(line)) {
      passed++;
      lead = [];
    } else if (runner.lead) lead = [...lead, line].slice(-20);
    else if (/\b(?:error|failed|failure|panic|exception|assert)/i.test(line) && other < 20) {
      other++;
      out.push(line);
    }
  }
  closeBlock();
  if (!sawSummary && blocks.length === 0) return null;
  const parts: string[] = [
    `[${runner.name} output folded: ${plural(passed, 'passing or progress line')} left out]`,
  ];
  parts.push(...out);
  if (blocks.length) {
    parts.push('', `Failures (${blocks.length.toLocaleString('en-GB')}):`);
    for (const b of blocks.slice(0, MAX_FAILURES)) parts.push(...failure(b), '');
    if (blocks.length > MAX_FAILURES)
      parts.push(
        `… ${plural(blocks.length - MAX_FAILURES, 'more failure')}, by name:`,
        ...blocks.slice(MAX_FAILURES).map((b) => `  ${(b[0] ?? '').trim()}`),
      );
  }
  const body = parts
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trimEnd();
  return body.length < text.length ? body : null;
}
