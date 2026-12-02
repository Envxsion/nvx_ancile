/**
 * ------------------------------------------------------------------
 *  Title    |  Saver: build and type errors
 *  Ref      |  TX1 (spec TX1a) · TS3
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  A compiler or linter prints the same few mistakes
 *           |  hundreds of times. This groups the diagnostics by file,
 *           |  keeps each distinct one once with a count, and keeps the
 *           |  tool's own total line.
 *  How      |  One reader per format: tsc, eslint (stylish) and biome,
 *           |  cargo, gcc and clang. All produce the same diagnostic
 *           |  record, so grouping, counting and printing are shared.
 *           |  The first error in the output is always printed first,
 *           |  with its file, line and message in full.
 *  Note     |  Pure and deterministic. Text no reader recognises, or
 *           |  with fewer than 6 diagnostics, comes back null.
 * ------------------------------------------------------------------
 */

interface Diag {
  file: string;
  line: number;
  col: number;
  severity: string;
  code: string;
  message: string;
  /** The lines under it (context, a caret, a hint), kept for its first occurrence only. */
  extra: string[];
  /** The header line as the tool wrote it, when its own form is the clearest (cargo). */
  raw?: string;
}

const MIN_DIAGS = 6;
/** Lines of context kept under the first occurrence of each kind. */
const EXTRA = 6;

/** tsc: `src/a.ts(12,5): error TS2322: Type …` or the pretty `src/a.ts:12:5 - error TS2322: …`. */
const TSC =
  /^(?<file>[^\s(][^(]*?)(?:\((?<l1>\d+),(?<c1>\d+)\)|:(?<l2>\d+):(?<c2>\d+) -)\s*:?\s*(?<sev>error|warning)\s+(?<code>TS\d+):\s*(?<msg>.*)$/;
/**
 * gcc, clang, rustc's short form and biome's plain form: `file:12:5: error: message [code]`. A Windows file
 * (`C:\proj\a.c:12:5: ...`) has a colon of its own after the drive, which is part of the file, not the place.
 */
const GCC =
  /^(?<file>(?:[A-Za-z]:)?[^\s:][^:]*?):(?<l>\d+):(?<c>\d+):\s*(?<sev>error|warning|fatal error)(?:\[(?<code>[\w-]+)\])?:\s*(?<msg>.*)$/;
/** cargo: `error[E0425]: cannot find value` then ` --> src/main.rs:3:5`. */
const CARGO = /^(?<sev>error|warning)(?:\[(?<code>[A-Z]\d+)\])?:\s*(?<msg>.+)$/;
const CARGO_AT = /^\s*-->\s*(?<file>.+?):(?<l>\d+):(?<c>\d+)\s*$/;
/** eslint stylish: a file line, then `  12:5  error  message  rule`. */
const ESL_ROW =
  /^\s+(?<l>\d+):(?<c>\d+)\s+(?<sev>error|warning)\s+(?<msg>.*?)(?:\s{2,}(?<code>[\w@/-]+))?\s*$/;
const ESL_FILE = /^(?<file>(?:[A-Za-z]:)?[^\s:][^:]*\.\w+)$/;

function readDiags(lines: string[]): { diags: Diag[]; tail: string[] } {
  const diags: Diag[] = [];
  const tail: string[] = [];
  let last: Diag | null = null;
  let eslFile: string | null = null;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] as string;
    let m = TSC.exec(line);
    if (m?.groups) {
      const g = m.groups;
      last = {
        file: (g.file ?? '').trim(),
        line: Number(g.l1 ?? g.l2),
        col: Number(g.c1 ?? g.c2),
        severity: g.sev ?? 'error',
        code: g.code ?? '',
        message: g.msg ?? '',
        extra: [],
      };
      diags.push(last);
      continue;
    }
    m = GCC.exec(line);
    if (m?.groups) {
      const g = m.groups;
      last = {
        file: g.file ?? '',
        line: Number(g.l),
        col: Number(g.c),
        severity: g.sev === 'fatal error' ? 'error' : (g.sev ?? 'error'),
        code: g.code ?? '',
        message: g.msg ?? '',
        extra: [],
      };
      diags.push(last);
      continue;
    }
    m = CARGO.exec(line);
    if (m?.groups && /^\s*-->/.test(lines[i + 1] ?? '')) {
      const at = CARGO_AT.exec(lines[i + 1] as string)?.groups;
      if (at) {
        last = {
          file: at.file ?? '',
          line: Number(at.l),
          col: Number(at.c),
          severity: m.groups.sev ?? 'error',
          code: m.groups.code ?? '',
          message: m.groups.msg ?? '',
          extra: [],
          raw: line,
        };
        diags.push(last);
        i++;
        continue;
      }
    }
    m = ESL_ROW.exec(line);
    if (m?.groups && eslFile) {
      const g = m.groups;
      last = {
        file: eslFile,
        line: Number(g.l),
        col: Number(g.c),
        severity: g.sev ?? 'error',
        code: g.code ?? '',
        message: (g.msg ?? '').trim(),
        extra: [],
      };
      diags.push(last);
      continue;
    }
    const f = ESL_FILE.exec(line);
    if (f?.groups && /^\s+\d+:\d+\s+(?:error|warning)/.test(lines[i + 1] ?? '')) {
      eslFile = f.groups.file ?? null;
      last = null;
      continue;
    }
    // A line under a diagnostic belongs to it: indented, a source line, a caret, a hint.
    if (
      last &&
      (/^\s/.test(line) || /^\s*\d+\s*\|/.test(line) || /^\s*[|=^~]/.test(line)) &&
      line.trim() !== ''
    ) {
      if (last.extra.length < EXTRA) last.extra.push(line);
      continue;
    }
    if (line.trim() === '') continue;
    last = null;
    // Everything else is the tool's own words: totals, "could not compile", a failed command.
    tail.push(line);
  }
  return { diags, tail };
}

/** The kind of a diagnostic: the same words, so two that differ in a name stay two. */
const kindOf = (d: Diag) => `${d.severity}|${d.code}|${d.message}`;

export function foldBuild(text: string): string | null {
  const { diags, tail } = readDiags(text.split('\n'));
  if (diags.length < MIN_DIAGS) return null;
  const first = diags[0] as Diag;
  const byFile = new Map<string, Diag[]>();
  for (const d of diags) byFile.set(d.file, [...(byFile.get(d.file) ?? []), d]);
  const out: string[] = [];
  const where = (d: Diag) => `${d.line}:${d.col}`;
  const print = (d: Diag, n: number, others: Diag[]) => {
    const code = d.code ? ` ${d.code}` : '';
    const count =
      n > 1
        ? ` (${n} times${others.length ? `; also at ${others.slice(0, 4).map(where).join(', ')}${others.length > 4 ? ', …' : ''}` : ''})`
        : '';
    out.push(`  ${where(d)} ${d.raw ?? `${d.severity}${code}: ${d.message}`}${count}`);
    for (const e of d.extra) out.push(`  ${e}`);
  };
  out.push(
    `[${diags.length.toLocaleString('en-GB')} diagnostics in ${byFile.size.toLocaleString('en-GB')} ${byFile.size === 1 ? 'file' : 'files'}, grouped by file; each distinct message is shown once]`,
    `First: ${first.file}:${first.line}:${first.col} ${first.raw ?? `${first.severity}${first.code ? ` ${first.code}` : ''}: ${first.message}`}`,
    '',
  );
  for (const [file, ds] of byFile) {
    const groups = new Map<string, Diag[]>();
    for (const d of ds) groups.set(kindOf(d), [...(groups.get(kindOf(d)) ?? []), d]);
    out.push(`${file}: ${ds.length} ${ds.length === 1 ? 'diagnostic' : 'diagnostics'}`);
    for (const g of groups.values()) print(g[0] as Diag, g.length, g.slice(1));
    out.push('');
  }
  out.push(...tail.slice(-12));
  const body = out.join('\n').trimEnd();
  return body.length < text.length ? body : null;
}
