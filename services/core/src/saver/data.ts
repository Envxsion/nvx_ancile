/**
 * ------------------------------------------------------------------
 *  Title    |  Saver: logs, JSON and tables
 *  Ref      |  TX1 (spec TX1a)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Three shapes where most of the text repeats: a log
 *           |  (the same line again and again), JSON (a long list of
 *           |  like records) and a table (many rows of one shape).
 *  How      |  Log: lines compared with their timestamps taken off,
 *           |  repeats counted at the first one, every error and
 *           |  warning line kept. JSON: the shape, the counts, sample
 *           |  rows, plus any row that reports a failure. Table: the
 *           |  header, the row count, the first rows and the last.
 *  Note     |  Pure and deterministic. Anything that is not clearly
 *           |  one of these comes back null.
 * ------------------------------------------------------------------
 */

/* ---- logs --------------------------------------------------------------------- */

const STAMP =
  /^\s*(?:\[?\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(?:[.,]\d+)?(?:Z|[+-]\d{2}:?\d{2})?\]?|\[?\d{2}:\d{2}:\d{2}(?:[.,]\d+)?\]?|\w{3}\s+\d{1,2} \d{2}:\d{2}:\d{2}|\d{10,13})\s*/;
const LEVEL = /\b(?:TRACE|DEBUG|INFO|NOTICE|WARN(?:ING)?|ERROR|FATAL|CRITICAL|SEVERE)\b/;
const BAD = /\b(?:WARN(?:ING)?|ERROR|FATAL|CRITICAL|SEVERE|Exception|Traceback|panic)\b|\bfailed\b/i;
const MIN_LOG_LINES = 30;

/** A log line as compared: no timestamp, and numbers that vary (ids, durations, ports) read as N. */
const keyOf = (line: string) =>
  BAD.test(line)
    ? // An error or a warning is compared as written, so two that differ in an id or a port stay two.
      line.replace(STAMP, '').trim()
    : line
        .replace(STAMP, '')
        .replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi, 'ID')
        .replace(/\b\d+(?:\.\d+)?(?:ms|s|MB|KB|B)?\b/g, 'N')
        .trim();

export function foldLog(text: string): string | null {
  const lines = text.split('\n');
  if (lines.length < MIN_LOG_LINES) return null;
  const stamped = lines.filter((l) => STAMP.test(l) || LEVEL.test(l)).length;
  if (stamped < lines.length * 0.5) return null;
  const groups = new Map<string, { first: string; n: number; firstAt: number }>();
  lines.forEach((line, at) => {
    if (line.trim() === '') return;
    const k = keyOf(line);
    const g = groups.get(k);
    if (g) g.n++;
    else groups.set(k, { first: line, n: 1, firstAt: at });
  });
  if (groups.size > lines.length * 0.7) return null;
  const out = [
    `[log folded: ${lines.length.toLocaleString('en-GB')} lines, ${groups.size.toLocaleString('en-GB')} distinct; timestamps ignored when comparing]`,
  ];
  for (const g of [...groups.values()].sort((a, b) => a.firstAt - b.firstAt))
    out.push(g.n > 1 ? `${g.first}  (×${g.n.toLocaleString('en-GB')})` : g.first);
  const body = out.join('\n');
  return body.length < text.length * 0.85 ? body : null;
}

/* ---- JSON --------------------------------------------------------------------- */

const MIN_ITEMS = 12;
const SAMPLE = 3;
const FAILING =
  /"(?:error|err|exception|failure)"\s*:\s*(?!null|false|""|\[\]|\{\})|"(?:status|state|result)"\s*:\s*"(?:fail\w*|error\w*)"|"(?:ok|success)"\s*:\s*false/i;

const num = (n: number) => n.toLocaleString('en-GB');

function typeOf(v: unknown): string {
  if (v === null) return 'null';
  if (Array.isArray(v)) return `array of ${num(v.length)}`;
  if (typeof v === 'object') return `object, ${num(Object.keys(v as object).length)} keys`;
  return typeof v;
}

/** Long arrays of like records become their count, the keys of a record, sample rows and any failing row. */
function shrink(value: unknown, depth: number): unknown {
  if (Array.isArray(value) && value.length >= MIN_ITEMS) {
    const shown = new Set<number>([0, 1, 2, value.length - 1].filter((i) => i >= 0 && i < value.length));
    value.forEach((v, i) => {
      if (shown.size < SAMPLE + 1 + 6 && FAILING.test(JSON.stringify(v) ?? '')) shown.add(i);
    });
    const rows = [...shown].sort((a, b) => a - b);
    const first = value[0];
    return {
      '[folded array]': `${num(value.length)} items${first && typeof first === 'object' && !Array.isArray(first) ? `, each an object with keys ${Object.keys(first).slice(0, 12).join(', ')}` : `, each ${typeOf(first)}`}`,
      shown_rows: rows.map((i) => ({
        index: i,
        ...(typeof value[i] === 'object' && value[i] !== null
          ? { row: shrink(value[i], depth + 1) }
          : { row: value[i] }),
      })),
    };
  }
  if (Array.isArray(value)) return value.map((v) => shrink(v, depth + 1));
  if (value && typeof value === 'object') {
    const o: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) o[k] = depth > 4 ? typeOf(v) : shrink(v, depth + 1);
    return o;
  }
  if (typeof value === 'string' && value.length > 600)
    return `${value.slice(0, 300)} […${num(value.length - 400)} characters left out…] ${value.slice(-100)}`;
  return value;
}

export function foldJson(text: string): string | null {
  const t = text.trim();
  if (!/^[{[]/.test(t) || t.length < 1_500) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(t);
  } catch {
    return null;
  }
  const small = shrink(parsed, 0);
  const body = `[JSON folded: long lists show their count, keys and sample rows]\n${JSON.stringify(small, null, 1)}`;
  return body.length < text.length * 0.8 ? body : null;
}

/* ---- tables ------------------------------------------------------------------- */

const MIN_ROWS = 30;
const HEAD_ROWS = 5;

/** A markdown or psql-style table, a CSV or a TSV: one separator, the same number of columns on most rows. */
export function foldTable(text: string): string | null {
  const lines = text.split('\n').filter((l) => l.trim() !== '');
  if (lines.length < MIN_ROWS) return null;
  const sep = ['|', '\t', ','].find((s) => {
    const counts = lines.slice(0, 40).map((l) => l.split(s).length);
    const c = counts[0] as number;
    return c >= 3 && counts.filter((x) => x === c).length >= counts.length * 0.9;
  });
  if (!sep) return null;
  const rule = (l: string) => /^[\s|+:=-]+$/.test(l);
  const rows = lines.filter((l) => !rule(l));
  const header = rows[0] as string;
  const body = rows.slice(1);
  if (body.length < MIN_ROWS) return null;
  const bad = body.map((l, i) => ({ l, i })).filter(({ l }) => BAD.test(l) || FAILING.test(l));
  const keep = new Set<number>([...Array.from({ length: HEAD_ROWS }, (_, i) => i), body.length - 1]);
  for (const b of bad.slice(0, 8)) keep.add(b.i);
  const shown = [...keep].filter((i) => i >= 0 && i < body.length).sort((a, b) => a - b);
  const out = [
    `[table folded: ${num(body.length)} rows; header, the first ${HEAD_ROWS}, the last, and rows that report a failure]`,
    header,
  ];
  let prev = -1;
  for (const i of shown) {
    if (prev >= 0 && i > prev + 1) out.push(`… ${num(i - prev - 1)} rows left out …`);
    out.push(body[i] as string);
    prev = i;
  }
  const result = out.join('\n');
  return result.length < text.length * 0.8 ? result : null;
}
