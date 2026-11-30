/**
 * ------------------------------------------------------------------
 *  Title    |  Command output, read by fixed rules
 *  Ref      |  docs/terminal.md (Output agents can use) · TS3
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Turn what a command printed into what an agent needs:
 *           |  whether it worked, the errors with file and line, the
 *           |  failing tests with their assertion, and one sentence of
 *           |  summary. No model reads the output to do this.
 *  How      |  readOutput(command, text, exitCode) picks a format from
 *           |  the output's own markers first (a test runner, a
 *           |  compiler, a linter, a package manager) and from the
 *           |  command's name second, then one parser per format fills
 *           |  the report. The text must already be free of colour
 *           |  codes and secrets (run.ts does both). Messages are kept
 *           |  exactly as the tool printed them, in whatever language;
 *           |  only structure (file:line:column, codes, counts) is
 *           |  matched.
 *  Note     |  Formats: vitest, jest, pytest, cargo test, go test, tsc,
 *           |  rustc (cargo build, check, clippy), go build, eslint,
 *           |  biome, ruff and other file:line linters, npm, pnpm, pip,
 *           |  uv and cargo. Anything else is `plain`. Every regex is
 *           |  anchored to a line and bounded, and at most MAX_LINES
 *           |  lines are read, so a hostile output cannot make this
 *           |  slow. Written from the tools' public output formats.
 * ------------------------------------------------------------------
 */

import {
  COMMAND_FINDINGS_MAX,
  type CommandFinding,
  type CommandFormat,
  type CommandReport,
  type TestFailure,
} from '@nvx/contracts';

/** Lines read for a report; a longer output is read from its start and its end. */
export const MAX_LINES = 20_000;

type Counts = CommandReport['counts'];

interface Parsed {
  counts?: Partial<Counts>;
  failures?: TestFailure[];
  findings?: CommandFinding[];
  /** A sentence of the tool's own, used when it says more than the counts do. */
  note?: string;
}

const NONE: Counts = { passed: null, failed: null, skipped: null, errors: null, warnings: null };
const int = (s: string | undefined): number | null => (s === undefined || s === '' ? null : Number(s));
const clip = (s: string, n = 300) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const plural = (n: number, one: string, many = `${one}s`) =>
  `${n.toLocaleString('en-GB')} ${n === 1 ? one : many}`;

/** A path as a tool printed it: no leading ./, forward slashes, no trailing colon. */
const tidyPath = (p: string) => p.replace(/\\/g, '/').replace(/^\.\//, '');

/* ---- detection ------------------------------------------------------------------------------- */

const BY_CONTENT: [CommandFormat, RegExp][] = [
  ['vitest', /^\s*Test Files\s+\d|^\s*(?:RUN|DEV)\s+v\d+\.\d+/m],
  ['jest', /^Tests:\s+\d.*total|^Test Suites:\s+\d/m],
  [
    'pytest',
    /^={3,} (?:test session starts|.*(?:passed|failed|error|no tests ran).* in [\d.]+s)|^(?:FAILED|ERROR) \S+::\S+|^collected \d+ items?/m,
  ],
  ['cargo-test', /^test result: (?:ok|FAILED)\.|^running \d+ tests?$/m],
  [
    'go-test',
    /^(?:--- (?:FAIL|PASS): |ok\s+\S+\s+[\d.]+s|FAIL\s+\S+\s+[\d.]+s|FAIL\s+\S+\s+\[build failed\])/m,
  ],
  ['tsc', /\berror TS\d+: /],
  ['rustc', /^(?:error|warning)(?:\[[A-Z]\d+\])?: .+\n\s*--> \S+:\d+:\d+/m],
  ['biome', /^\S+:\d+:\d+ \S+ [━─-]{3,}/m],
  ['eslint', /^\s+\d+:\d+\s+(?:error|warning)\s+.+$/m],
  ['go-build', /^# \S+\n(?:.*\n)*?\s*\.?\/?\S+\.go:\d+:\d+: /m],
  ['pnpm', /ERR_PNPM_|^\s*Progress: resolved|^Lockfile is up to date|^Done in [\d.]+m?s$/m],
  ['npm', /^npm (?:ERR!|error|warn) /m],
];

const BY_COMMAND: [CommandFormat, RegExp][] = [
  ['vitest', /\bvitest\b/],
  ['jest', /\bjest\b/],
  ['pytest', /\bpy\.?test\b/],
  ['cargo-test', /\bcargo\s+(?:\S+\s+)*test\b/],
  ['go-test', /\bgo\s+test\b/],
  ['tsc', /\b(?:vue-)?tsc\b/],
  ['rustc', /\b(?:cargo\s+(?:\S+\s+)*(?:build|check|clippy|run)|rustc)\b/],
  ['go-build', /\bgo\s+(?:build|vet|run|install)\b/],
  ['eslint', /\beslint\b/],
  ['biome', /\bbiome\b/],
  ['ruff', /\bruff\b/],
  ['lint', /\b(?:flake8|pycodestyle|pylint|mypy|pyright|golangci-lint|clang|gcc|g\+\+|shellcheck)\b/],
  ['pnpm', /\bpnpm\b/],
  ['npm', /\bnpm\b|\bnpx\b|\byarn\b/],
  ['pip', /\bpip3?\b/],
  ['uv', /\buv\b/],
  ['cargo', /\bcargo\b/],
];

export function detectFormat(command: string, text: string): CommandFormat {
  for (const [f, re] of BY_CONTENT) if (re.test(text)) return f;
  for (const [f, re] of BY_COMMAND) if (re.test(command)) return f;
  return 'plain';
}

/* ---- the parsers ----------------------------------------------------------------------------- */

const finding = (
  severity: CommandFinding['severity'],
  file: string | null,
  line: number | null,
  column: number | null,
  code: string | null,
  message: string,
): CommandFinding => ({
  severity,
  file: file === null ? null : tidyPath(file),
  line: line && line > 0 ? line : null,
  column: column && column > 0 ? column : null,
  code,
  message: clip(message.trim()),
});

const failure = (
  name: string,
  file: string | null,
  line: number | null,
  assertion: string | null,
): TestFailure => ({
  name: clip(name.trim(), 200),
  file: file === null ? null : tidyPath(file),
  line: line && line > 0 ? line : null,
  assertion: assertion === null ? null : clip(assertion.trim()),
});

/** Merge failures of the same name: the list and the detail blocks both name a test; keep the fuller one. */
function mergeFailures(list: TestFailure[]): TestFailure[] {
  const out: TestFailure[] = [];
  for (const f of list) {
    const i = out.findIndex(
      (o) => o.name === f.name && (o.file === f.file || o.file === null || f.file === null),
    );
    const old = out[i];
    if (i < 0 || !old) out.push(f);
    else
      out[i] = {
        name: old.name,
        file: old.file ?? f.file,
        line: old.line ?? f.line,
        assertion: old.assertion ?? f.assertion,
      };
  }
  return out;
}

const ERROR_LINE =
  /^\s*(?:[A-Za-z_.]*(?:Error|Exception)|AssertionError|Assertion failed|expected|Expected|panic)\b.*/;

function vitest(lines: string[]): Parsed {
  const out: TestFailure[] = [];
  const counts: Partial<Counts> = {};
  let cur: { name: string; file: string | null; assertion: string | null; line: number | null } | null = null;
  const close = () => {
    if (cur) out.push(failure(cur.name, cur.file, cur.line, cur.assertion));
    cur = null;
  };
  for (const raw of lines) {
    const l = raw.trimEnd();
    const head = /^\s*FAIL\s+(?:\|[^|]*\|\s+)?(\S+?\.(?:[cm]?[jt]sx?|vue|svelte))(?:\s+>\s+(.+))?\s*$/.exec(
      l,
    );
    if (head) {
      close();
      cur = { name: head[2] ?? head[1] ?? '', file: head[1] ?? null, assertion: null, line: null };
      continue;
    }
    if (/^\s*[⎯-]{3,}/.test(l)) {
      close();
      continue;
    }
    if (cur) {
      if (!cur.assertion && ERROR_LINE.test(l)) cur.assertion = l.trim();
      const loc = /^\s*❯\s+(\S+?\.(?:[cm]?[jt]sx?|vue|svelte)):(\d+):\d+/.exec(l);
      if (loc && cur.line === null && (loc[1] === cur.file || !cur.file || cur.file.endsWith(loc[1] ?? '')))
        cur.line = Number(loc[2]);
    }
    const t = /^\s*Tests\s+(.*)$/.exec(l);
    if (t) {
      counts.failed = int(/(\d+) failed/.exec(t[1] ?? '')?.[1]) ?? 0;
      counts.passed = int(/(\d+) passed/.exec(t[1] ?? '')?.[1]) ?? 0;
      counts.skipped = int(/(\d+) (?:skipped|todo)/.exec(t[1] ?? '')?.[1]) ?? 0;
    }
  }
  close();
  return { counts, failures: mergeFailures(out) };
}

function jest(lines: string[]): Parsed {
  const out: TestFailure[] = [];
  const counts: Partial<Counts> = {};
  let file: string | null = null;
  let cur: { name: string; assertion: string | null; line: number | null; lineSeen: boolean } | null = null;
  const close = () => {
    if (cur) out.push(failure(cur.name, file, cur.line, cur.assertion));
    cur = null;
  };
  for (const raw of lines) {
    const l = raw.trimEnd();
    const f = /^\s*FAIL\s+(?:\S+\s+)?(\S+\.(?:[cm]?[jt]sx?|vue))\s*$/.exec(l);
    if (f) {
      close();
      file = f[1] ?? null;
      continue;
    }
    const b = /^\s*●\s+(?!Console)(.+)$/.exec(l);
    if (b) {
      close();
      cur = { name: (b[1] ?? '').replace(/\s*›\s*/g, ' > '), assertion: null, line: null, lineSeen: false };
      continue;
    }
    if (/^(?:Test Suites|Tests|Snapshots|Time):/.test(l)) {
      close();
      if (l.startsWith('Tests:')) {
        counts.failed = int(/(\d+) failed/.exec(l)?.[1]) ?? 0;
        counts.passed = int(/(\d+) passed/.exec(l)?.[1]) ?? 0;
        counts.skipped = int(/(\d+) skipped/.exec(l)?.[1]) ?? 0;
      }
      continue;
    }
    if (cur) {
      if (!cur.assertion && (/^\s*expect\(/.test(l) || ERROR_LINE.test(l))) cur.assertion = l.trim();
      const at = /\bat\b.*?\(?([^\s()]+\.(?:[cm]?[jt]sx?|vue)):(\d+):\d+\)?\s*$/.exec(l);
      if (at && !cur.lineSeen && !/node_modules/.test(l)) {
        cur.line = Number(at[2]);
        cur.lineSeen = true;
      }
    }
  }
  close();
  return { counts, failures: mergeFailures(out) };
}

function pytest(lines: string[]): Parsed {
  const blocks: TestFailure[] = [];
  const short: TestFailure[] = [];
  const counts: Partial<Counts> = {};
  let cur: { name: string; assertion: string | null; file: string | null; line: number | null } | null = null;
  const close = () => {
    if (cur) blocks.push(failure(cur.name, cur.file, cur.line, cur.assertion));
    cur = null;
  };
  for (const raw of lines) {
    const l = raw.trimEnd();
    const head = /^_{3,}\s+(.+?)\s+_{3,}$/.exec(l);
    if (head) {
      close();
      cur = { name: head[1] ?? '', assertion: null, file: null, line: null };
      continue;
    }
    if (/^={3,}/.test(l)) {
      close();
      const sum = /^={3,}\s*(.*?)\s*={3,}$/.exec(l)?.[1] ?? '';
      if (/\bin [\d.]+s\b/.test(sum) || /no tests ran/.test(sum)) {
        counts.failed =
          (int(/(\d+) failed/.exec(sum)?.[1]) ?? 0) + (int(/(\d+) errors?\b/.exec(sum)?.[1]) ?? 0);
        counts.passed = int(/(\d+) passed/.exec(sum)?.[1]) ?? 0;
        counts.skipped = int(/(\d+) skipped/.exec(sum)?.[1]) ?? 0;
      }
      continue;
    }
    if (cur) {
      const e = /^E\s{2,}(.*)$/.exec(l);
      if (e && !cur.assertion && (e[1] ?? '').trim()) cur.assertion = e[1] ?? null;
      const loc = /^(\S+\.py):(\d+): (?:\S+)/.exec(l);
      if (loc && cur.line === null) {
        cur.file = loc[1] ?? null;
        cur.line = Number(loc[2]);
      }
    }
    const sh = /^(FAILED|ERROR) (\S+?\.py)::(\S+)(?: - (.*))?$/.exec(l);
    if (sh) short.push(failure(`${sh[2]}::${sh[3]}`, sh[2] ?? null, null, sh[4] ?? null));
  }
  close();
  // The short list names the file (a block names only the test): join them by the test's own name.
  const key = (n: string) => (n.split('::').pop() ?? n).replace(/\[.*$/, '').split('.').pop() ?? n;
  const shorts = new Map(short.map((f) => [key(f.name), f]));
  const joined = blocks.map((b) => {
    const sh = shorts.get(key(b.name));
    shorts.delete(key(b.name));
    return sh ? failure(sh.name, b.file ?? sh.file, b.line, b.assertion ?? sh.assertion) : b;
  });
  return { counts, failures: mergeFailures([...joined, ...shorts.values()]) };
}

function cargoTest(lines: string[]): Parsed {
  const out: TestFailure[] = [];
  const counts: Partial<Counts> = { passed: 0, failed: 0, skipped: 0 };
  let seen = false;
  let cur: { name: string; file: string | null; line: number | null; msg: string[] } | null = null;
  const close = () => {
    if (cur)
      out.push(failure(cur.name, cur.file, cur.line, cur.msg.filter(Boolean).slice(0, 3).join(' ') || null));
    cur = null;
  };
  for (let i = 0; i < lines.length; i++) {
    const l = (lines[i] ?? '').trimEnd();
    const head = /^---- (\S+) stdout ----$/.exec(l);
    if (head) {
      close();
      cur = { name: head[1] ?? '', file: null, line: null, msg: [] };
      continue;
    }
    const res = /^test result: (?:ok|FAILED)\. (\d+) passed; (\d+) failed; (\d+) ignored/.exec(l);
    if (res) {
      close();
      seen = true;
      counts.passed = (counts.passed ?? 0) + Number(res[1]);
      counts.failed = (counts.failed ?? 0) + Number(res[2]);
      counts.skipped = (counts.skipped ?? 0) + Number(res[3]);
      continue;
    }
    if (cur) {
      const p = /panicked at (?:'(.*)', )?(\S+?\.rs):(\d+):\d+:?$/.exec(l);
      if (p) {
        cur.file = p[2] ?? null;
        cur.line = Number(p[3]);
        if (p[1]) cur.msg.push(p[1]);
        // The newer format prints the message on the lines after.
        for (let j = i + 1; j < lines.length && cur.msg.length < 3; j++) {
          const m = (lines[j] ?? '').trim();
          if (m === '' || /^note: /.test(m) || /^---- /.test(m) || /^failures:/.test(m)) break;
          cur.msg.push(m);
        }
      }
    }
    const f = /^test (\S+) \.\.\. FAILED$/.exec(l);
    if (f && !out.some((x) => x.name === f[1])) out.push(failure(f[1] ?? '', null, null, null));
  }
  close();
  return { counts: seen ? counts : {}, failures: mergeFailures(out) };
}

function goTest(lines: string[]): Parsed {
  const out: TestFailure[] = [];
  const counts: Partial<Counts> = { passed: 0, failed: 0, skipped: 0 };
  let cur: { name: string; file: string | null; line: number | null; msg: string | null } | null = null;
  const close = () => {
    if (cur) out.push(failure(cur.name, cur.file, cur.line, cur.msg));
    cur = null;
  };
  let sawTest = false;
  // go prints a test's log lines before its `--- FAIL` line (and subtests' after it).
  let lead: { file: string; line: number; msg: string } | null = null;
  for (const raw of lines) {
    const l = raw.trimEnd();
    if (/^\s*=== (?:RUN|PAUSE|CONT)/.test(l)) lead = null;
    const here = /^\s+(\S+\.go):(\d+):\s*(.*)$/.exec(l);
    if (here && !cur) lead = { file: here[1] ?? '', line: Number(here[2]), msg: here[3] ?? '' };
    const f = /^\s*--- FAIL: (\S+)/.exec(l);
    if (f) {
      close();
      sawTest = true;
      counts.failed = (counts.failed ?? 0) + 1;
      cur = { name: f[1] ?? '', file: lead?.file ?? null, line: lead?.line ?? null, msg: lead?.msg ?? null };
      lead = null;
      continue;
    }
    if (/^\s*--- PASS: /.test(l)) {
      sawTest = true;
      counts.passed = (counts.passed ?? 0) + 1;
      continue;
    }
    if (/^\s*--- SKIP: /.test(l)) {
      counts.skipped = (counts.skipped ?? 0) + 1;
      continue;
    }
    if (cur && cur.file === null) {
      const loc = /^\s+(\S+\.go):(\d+):\s*(.*)$/.exec(l);
      if (loc) {
        cur.file = loc[1] ?? null;
        cur.line = Number(loc[2]);
        cur.msg = loc[3] ?? null;
      }
    }
    if (/^(?:FAIL|ok)\s+\S+/.test(l) || l === 'FAIL') close();
    if (/^panic: /.test(l) && !cur) out.push(failure('panic', null, null, l.slice(7)));
  }
  close();
  // Without -v there are no PASS lines: count packages instead.
  if (!sawTest) {
    const ok = lines.filter((l) => /^ok\s+\S+/.test(l)).length;
    const bad = lines.filter((l) => /^FAIL\s+\S+/.test(l)).length;
    return {
      counts: { passed: ok, failed: bad },
      failures: mergeFailures(out),
      note: `${plural(ok, 'package')} ok, ${plural(bad, 'package')} failed`,
    };
  }
  return { counts, failures: mergeFailures(out) };
}

function tsc(lines: string[]): Parsed {
  const out: CommandFinding[] = [];
  let found: number | null = null;
  for (const raw of lines) {
    const l = raw.trimEnd();
    const a = /^(\S.*?)\((\d+),(\d+)\): (error|warning) (TS\d+): (.*)$/.exec(l);
    const b = /^(\S.*?):(\d+):(\d+) - (error|warning) (TS\d+): (.*)$/.exec(l);
    const m = a ?? b;
    if (m)
      out.push(
        finding(
          m[4] === 'warning' ? 'warning' : 'error',
          m[1] ?? null,
          Number(m[2]),
          Number(m[3]),
          m[5] ?? null,
          m[6] ?? '',
        ),
      );
    const f = /^Found (\d+) errors?/.exec(l);
    if (f) found = Number(f[1]);
  }
  const errors = found ?? out.filter((f) => f.severity === 'error').length;
  return { counts: { errors, warnings: out.filter((f) => f.severity === 'warning').length }, findings: out };
}

function rustc(lines: string[]): Parsed {
  const out: CommandFinding[] = [];
  let pending: { sev: 'error' | 'warning'; code: string | null; msg: string } | null = null;
  for (const raw of lines) {
    const l = raw.trimEnd();
    const h = /^(error|warning)(?:\[([A-Z]\d+)\])?: (.*)$/.exec(l);
    if (h) {
      const msg = h[3] ?? '';
      pending = /^(?:aborting due to|could not compile|\d+ warnings? emitted|build failed)/.test(msg)
        ? null
        : { sev: h[1] as 'error' | 'warning', code: h[2] ?? null, msg };
      continue;
    }
    const at = /^\s*--> (\S+?):(\d+):(\d+)$/.exec(l);
    if (at && pending) {
      out.push(finding(pending.sev, at[1] ?? null, Number(at[2]), Number(at[3]), pending.code, pending.msg));
      pending = null;
    }
  }
  return {
    counts: {
      errors: out.filter((f) => f.severity === 'error').length,
      warnings: out.filter((f) => f.severity === 'warning').length,
    },
    findings: out,
  };
}

/** `file:line[:col]: [severity] message`, which Go, mypy, flake8, ruff (concise), gcc and many more print. */
function fileLine(lines: string[]): Parsed {
  const out: CommandFinding[] = [];
  for (const raw of lines) {
    const l = raw.trimEnd();
    const m =
      /^(?:\.\/)?((?:[A-Za-z]:)?[^\s:()'"<>|]+?\.[A-Za-z0-9+]{1,6}):(\d+)(?::(\d+))?:? (?:(error|warning|note|fatal error)[:,]? )?(.*)$/.exec(
        l,
      );
    if (!m || m[4] === 'note') continue;
    const rest = m[5] ?? '';
    // ruff and flake8 lead with a code: "E501 Line too long"; mypy ends with "[code]".
    const lead = /^([A-Z]{1,4}\d{2,5})\s+(.*)$/.exec(rest);
    const tail = /^(.*?)\s+\[([\w-]+)\]$/.exec(rest);
    out.push(
      finding(
        m[4] === 'warning' ? 'warning' : 'error',
        m[1] ?? null,
        Number(m[2]),
        m[3] ? Number(m[3]) : null,
        lead?.[1] ?? tail?.[2] ?? null,
        lead?.[2] ?? tail?.[1] ?? rest,
      ),
    );
  }
  return {
    counts: {
      errors: out.filter((f) => f.severity === 'error').length,
      warnings: out.filter((f) => f.severity === 'warning').length,
    },
    findings: out,
  };
}

function eslint(lines: string[]): Parsed {
  const out: CommandFinding[] = [];
  let file: string | null = null;
  let summary: Partial<Counts> = {};
  for (const raw of lines) {
    const l = raw.trimEnd();
    if (l !== '' && !/^\s/.test(l) && !/^✖|^\d+ problems?/.test(l) && /[\\/.]/.test(l) && !l.includes('  ')) {
      file = l;
      continue;
    }
    const m = /^\s+(\d+):(\d+)\s+(error|warning)\s+(.*?)(?:\s{2,}(\S+))?$/.exec(l);
    if (m)
      out.push(
        finding(m[3] as 'error' | 'warning', file, Number(m[1]), Number(m[2]), m[5] ?? null, m[4] ?? ''),
      );
    const s = /^✖\s*\d+ problems? \((\d+) errors?, (\d+) warnings?\)/.exec(l);
    if (s) summary = { errors: Number(s[1]), warnings: Number(s[2]) };
  }
  return {
    counts:
      summary.errors === undefined
        ? {
            errors: out.filter((f) => f.severity === 'error').length,
            warnings: out.filter((f) => f.severity === 'warning').length,
          }
        : summary,
    findings: out,
  };
}

function biome(lines: string[]): Parsed {
  const out: CommandFinding[] = [];
  let found: number | null = null;
  for (let i = 0; i < lines.length; i++) {
    const l = (lines[i] ?? '').trimEnd();
    const h = /^(\S+?):(\d+):(\d+) (\S+) [━─-]{3,}/.exec(l);
    if (h) {
      let msg = '';
      let sev: 'error' | 'warning' = 'error';
      for (let j = i + 1; j < Math.min(lines.length, i + 8); j++) {
        const m = /^\s*([×!ℹ])\s+(.*)$/.exec(lines[j] ?? '');
        if (m) {
          msg = m[2] ?? '';
          sev = m[1] === '!' ? 'warning' : 'error';
          break;
        }
      }
      out.push(finding(sev, h[1] ?? null, Number(h[2]), Number(h[3]), h[4] ?? null, msg || (h[4] ?? '')));
    }
    const f = /Found (\d+) errors?/.exec(l);
    if (f) found = Number(f[1]);
  }
  return {
    counts: {
      errors: found ?? out.filter((f) => f.severity === 'error').length,
      warnings: out.filter((f) => f.severity === 'warning').length,
    },
    findings: out,
  };
}

type PmRule = [RegExp, 'code' | 'error' | 'warning' | 'ok'];

/** The lines each package manager prints for an error, a warning and success. */
const PM_RULES: Partial<Record<CommandFormat, PmRule[]>> = {
  npm: [
    [/^npm (?:ERR!|error) code (\S+)/, 'code'],
    [/^npm (?:ERR!|error) (?!code\b|A complete log|\s*$)(.+)$/, 'error'],
    [/^npm warn (.+)$/i, 'warning'],
    [/^(added \d+ packages?.*|up to date.*)$/, 'ok'],
  ],
  pnpm: [
    [/^\s*(ERR_PNPM_\w+)\s+(.*)$/, 'error'],
    [/^\s*(?:WARN|\u26a0)\s+(.*)$/, 'warning'],
    [/^(Done in [\d.]+m?s|Packages: [+-]\d+.*|Lockfile is up to date.*)$/, 'ok'],
  ],
  pip: [
    [/^ERROR: (.*)$/, 'error'],
    [/^WARNING: (.*)$/, 'warning'],
    [/^(Successfully installed .*|Requirement already satisfied.*)$/, 'ok'],
  ],
  uv: [
    [/^(?:error|\u00d7)[:\s]+(.*)$/, 'error'],
    [/^warning: (.*)$/, 'warning'],
    [/^((?:Installed|Resolved|Audited|Prepared|Uninstalled) \d+ packages? .*)$/, 'ok'],
  ],
  cargo: [
    [/^error(?:\[(\w+)\])?: (.*)$/, 'error'],
    [/^warning: (.*)$/, 'warning'],
    [/^\s*(Finished .*|Installed .*|Added .*|Updating .*)$/, 'ok'],
  ],
};

/** Package managers: the tool's own error lines, with its code when it prints one, and the lines that say it worked. */
function packageManager(format: CommandFormat, lines: string[]): Parsed {
  const out: CommandFinding[] = [];
  let ok: string | null = null;
  let code: string | null = null;
  // pnpm can run npm's scripts, and the other way round: both tools' lines are read for either.
  const rules =
    format === 'npm' || format === 'pnpm'
      ? [...(PM_RULES.npm ?? []), ...(PM_RULES.pnpm ?? [])]
      : (PM_RULES[format] ?? []);
  for (const raw of lines) {
    const l = raw.trimEnd();
    for (const [re, kind] of rules) {
      const m = re.exec(l);
      if (!m) continue;
      // Two capture groups: a code, then the words (pnpm, cargo). One: the words.
      const words = m[2] ?? m[1] ?? '';
      const own = m[2] !== undefined ? (m[1] ?? null) : null;
      if (kind === 'code') code = m[1] ?? null;
      else if (kind === 'error') out.push(finding('error', null, null, null, own ?? code, words));
      else if (kind === 'warning') out.push(finding('warning', null, null, null, null, words));
      else ok ??= clip(words.trim(), 160);
      break;
    }
  }
  const errors = out.filter((f) => f.severity === 'error').length;
  return { counts: { errors, warnings: out.length - errors }, findings: out, ...(ok && { note: ok }) };
}

/* ---- the report ------------------------------------------------------------------------------ */

function summarise(format: CommandFormat, p: Parsed, exit: number | null): string {
  const c = { ...NONE, ...p.counts };
  const tests = ['vitest', 'jest', 'pytest', 'cargo-test', 'go-test'].includes(format);
  if (tests) {
    const failed = c.failed ?? p.failures?.length ?? 0;
    const parts = [
      failed ? `${failed.toLocaleString('en-GB')} failed` : null,
      c.passed !== null ? `${c.passed.toLocaleString('en-GB')} passed` : null,
      c.skipped ? `${c.skipped.toLocaleString('en-GB')} skipped` : null,
    ].filter(Boolean);
    if (parts.length === 0 && p.note) return `${p.note} (${format}).`;
    if (parts.length === 0)
      return exit === 0
        ? `The ${format} run ended without failures.`
        : `The ${format} run failed (exit code ${exit ?? 'unknown'}); no test counts were printed.`;
    return failed === 0 && exit === 0 && c.passed !== null
      ? `All ${c.passed.toLocaleString('en-GB')} tests passed (${format}).`
      : `${parts.join(', ')} (${format}).`;
  }
  if (['tsc', 'rustc', 'go-build', 'eslint', 'biome', 'ruff', 'lint'].includes(format)) {
    const files = new Set((p.findings ?? []).map((f) => f.file).filter(Boolean)).size;
    const e = c.errors ?? 0;
    const w = c.warnings ?? 0;
    if (e === 0 && w === 0)
      return exit === 0 || exit === null
        ? `No errors (${format}).`
        : `Exited with code ${exit} and no errors in a format ${format} prints (read the end of the output).`;
    const bits = [e ? plural(e, 'error') : null, w ? plural(w, 'warning') : null]
      .filter(Boolean)
      .join(' and ');
    return `${bits}${files ? ` in ${plural(files, 'file')}` : ''} (${format}).`;
  }
  if (['npm', 'pnpm', 'pip', 'uv', 'cargo'].includes(format)) {
    const first = (p.findings ?? []).find((f) => f.severity === 'error');
    if (first) return `${format} failed: ${first.code ? `${first.code}: ` : ''}${first.message}`;
    if (exit !== null && exit !== 0) return `${format} exited with code ${exit}.`;
    return p.note ? `${format}: ${p.note}` : `${format} finished.`;
  }
  return exit === 0
    ? 'The command finished.'
    : exit === null
      ? 'The command has not finished.'
      : `The command exited with code ${exit}.`;
}

export function readOutput(command: string, text: string, exitCode: number | null): CommandReport {
  let lines = text.split('\n');
  if (lines.length > MAX_LINES) lines = [...lines.slice(0, MAX_LINES / 2), ...lines.slice(-MAX_LINES / 2)];
  let format = detectFormat(command, text.length > 2_000_000 ? text.slice(0, 1_000_000) : text);
  let parsed: Parsed;
  switch (format) {
    case 'vitest':
      parsed = vitest(lines);
      break;
    case 'jest':
      parsed = jest(lines);
      break;
    case 'pytest':
      parsed = pytest(lines);
      break;
    case 'cargo-test':
      parsed = cargoTest(lines);
      // cargo test also prints compile errors before any test runs.
      if (!parsed.failures?.length && /^error(?:\[\w+\])?: /m.test(text)) {
        format = 'rustc';
        parsed = rustc(lines);
      }
      break;
    case 'go-test':
      parsed = goTest(lines);
      break;
    case 'tsc':
      parsed = tsc(lines);
      break;
    case 'rustc':
      parsed = rustc(lines);
      break;
    case 'eslint':
      parsed = eslint(lines);
      break;
    case 'biome':
      parsed = biome(lines);
      break;
    case 'go-build':
    case 'ruff':
    case 'lint':
      parsed = fileLine(lines);
      break;
    case 'npm':
    case 'pnpm':
    case 'pip':
    case 'uv':
    case 'cargo':
      parsed = packageManager(format, lines);
      break;
    default:
      parsed = {};
  }
  // A compiler error that arrives while a test command runs (vitest cannot load a file, go test build failed).
  if (['go-test'].includes(format) && !parsed.failures?.length && /\.go:\d+:\d+: /.test(text)) {
    const b = fileLine(lines);
    if (b.findings?.length)
      parsed = {
        ...parsed,
        findings: b.findings,
        counts: { ...parsed.counts, errors: b.counts?.errors ?? null },
      };
  }
  const failures = parsed.failures ?? [];
  const findings = parsed.findings ?? [];
  // Errors first, then warnings, so the cap never hides an error behind a warning.
  const ordered = [
    ...findings.filter((f) => f.severity === 'error'),
    ...findings.filter((f) => f.severity === 'warning'),
  ];
  const listed = ordered.slice(0, COMMAND_FINDINGS_MAX);
  const listedFailures = failures.slice(0, COMMAND_FINDINGS_MAX);
  return {
    format,
    summary: summarise(format, parsed, exitCode),
    counts: { ...NONE, ...parsed.counts },
    failures: listedFailures,
    findings: listed,
    more: failures.length - listedFailures.length + (ordered.length - listed.length),
  };
}
