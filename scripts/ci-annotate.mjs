/**
 * ------------------------------------------------------------------
 *  Title    |  GitHub workflow commands for scripts/ci-test.mjs
 *  Ref      |  docs/testing.md (Where CI runs it)
 *  ID       |  scripts
 * ------------------------------------------------------------------
 *  Purpose  |  Turn a package that failed into one `::error`
 *           |  annotation that names the package and carries the last
 *           |  lines of its output, so a failure that no test reporter
 *           |  wrote an annotation for (a crash, an unhandled error, a
 *           |  runner that is not vitest, a process killed from outside)
 *           |  still says where it was and what it said last, in the
 *           |  public annotations, where the logs need a login.
 *  How      |  `failureAnnotation` builds the command; `escapeData` and
 *           |  `escapeProperty` are GitHub's own rules: in the message
 *           |  `%`, CR and LF; in a property (title, file) those and
 *           |  `:` and `,` too. `tail` takes the last lines of the
 *           |  output with the colour codes taken out and each line cut
 *           |  to a readable width.
 *  Note     |  A workflow command counts only at the start of a line,
 *           |  so the caller prints it on a line of its own.
 * ------------------------------------------------------------------
 */

/** The lines of output an annotation carries. */
export const TAIL_LINES = 40;
/** The widest a line is kept, so one minified line cannot fill the annotation. */
export const LINE_CHARS = 400;

// Colour and cursor codes: ESC [ ... a letter.
// biome-ignore lint/suspicious/noControlCharactersInRegex: the escape character is what is being removed.
const ANSI = /\u001b\[[0-9;?]*[ -/]*[@-~]/g;

/** GitHub's escaping for the message of a workflow command. */
export const escapeData = (s) => String(s).replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A');

/** GitHub's escaping for a property of a workflow command (title, file). */
export const escapeProperty = (s) => escapeData(s).replace(/:/g, '%3A').replace(/,/g, '%2C');

/** The last `n` lines of `text` that say anything, without colour codes, each cut to `LINE_CHARS`. */
export function tail(text, n = TAIL_LINES) {
  const lines = String(text)
    .replace(ANSI, '')
    .split(/\r?\n|\r/)
    .map((l) => l.replace(/\s+$/, ''));
  while (lines.length && lines[lines.length - 1] === '') lines.pop();
  return lines.slice(-n).map((l) => (l.length > LINE_CHARS ? `${l.slice(0, LINE_CHARS - 1)}…` : l));
}

/**
 * The `::error` for a package that did not pass.
 * @param {{ name: string, where: string, script: string, code: number | null, signal?: string | null, out: string }} f
 */
export function failureAnnotation(f) {
  const how = f.signal
    ? `was stopped by ${f.signal}${f.signal === 'SIGKILL' ? ' (often the system running out of memory)' : ''}`
    : `exited with ${f.code ?? 'no code'}`;
  const lines = tail(f.out);
  const message = [
    `${f.where}: pnpm run ${f.script} ${how}.`,
    lines.length
      ? `Last ${lines.length} line${lines.length === 1 ? '' : 's'} of its output:`
      : 'It printed nothing.',
    ...lines,
  ].join('\n');
  return `::error title=${escapeProperty(`${f.script} failed in ${f.name}`)}::${escapeData(message)}`;
}

/**
 * The `::error` for one file that `node --test` ran and that had failing tests (scripts/ci-node-reporter.mjs): the file
 * and the line of the first failure, the name of every failing test with the first line of its error, and the last lines
 * the file printed. Node's runner has no GitHub reporter of its own, so without this a failure here left no annotation.
 * @param {{ file: string, failures: { name: string, line?: number | null, message: string }[], out: string }} f
 */
export function nodeTestAnnotation(f) {
  const count = f.failures.length;
  const lines = tail(f.out);
  const message = [
    `${count} test${count === 1 ? '' : 's'} failed in ${f.file}:`,
    ...f.failures.map((t) => `- ${t.name}${t.line ? ` (line ${t.line})` : ''}: ${firstLine(t.message)}`),
    lines.length
      ? `Last ${lines.length} line${lines.length === 1 ? '' : 's'} of its output:`
      : 'It printed nothing.',
    ...lines,
  ].join('\n');
  const line = f.failures.find((t) => t.line)?.line;
  const where = `file=${escapeProperty(f.file)}${line ? `,line=${line}` : ''}`;
  const names = f.failures.map((t) => t.name).join('; ');
  const title = `node --test: ${names.length > 120 ? `${names.slice(0, 119)}…` : names}`;
  return `::error ${where},title=${escapeProperty(title)}::${escapeData(message)}`;
}

/** The first line of an error's message that says anything, cut to `LINE_CHARS`. */
function firstLine(text) {
  const line = String(text ?? '')
    .replace(ANSI, '')
    .split(/\r?\n/)
    .find((l) => l.trim() !== '');
  const s = (line ?? 'it failed').trim();
  return s.length > LINE_CHARS ? `${s.slice(0, LINE_CHARS - 1)}…` : s;
}

/** The `::error` for the runner itself failing (it could not start a package, or crashed). */
export function crashAnnotation(what, err) {
  const text = err instanceof Error ? (err.stack ?? err.message) : String(err);
  const message = [`${what}.`, ...tail(text)].join('\n');
  return `::error title=${escapeProperty('The test runner failed')}::${escapeData(message)}`;
}
