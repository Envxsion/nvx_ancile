/**
 * ------------------------------------------------------------------
 *  Title    |  `node --test` reporter that writes GitHub annotations
 *  Ref      |  docs/testing.md (Where CI runs it)
 *  ID       |  scripts
 * ------------------------------------------------------------------
 *  Purpose  |  Node's test runner has no GitHub reporter, so a failing
 *           |  `node --test` file left no annotation: only the log
 *           |  said which test failed. This one prints one `::error`
 *           |  per failing file with the names of its failing tests,
 *           |  the file and line, and the last lines the file printed.
 *  How      |    node --test --test-reporter=spec \
 *           |      --test-reporter-destination=stdout \
 *           |      --test-reporter=scripts/ci-node-reporter.mjs \
 *           |      --test-reporter-destination=stdout <files>
 *           |  The spec reporter keeps the readable log. This one writes
 *           |  nothing off GitHub (GITHUB_ACTIONS is not "true"), and at
 *           |  the end of the run on it, each annotation on a line of
 *           |  its own (a workflow command counts only at the start of
 *           |  a line). scripts/ci-test.mjs gives each file's path from
 *           |  the repository's root.
 *  Note     |  A suite fails when one of its tests does; only the
 *           |  tests themselves are listed, and a file that failed to
 *           |  load is listed as the one test it is.
 * ------------------------------------------------------------------
 */

import { nodeTestAnnotation } from './ci-annotate.mjs';

/** The most output a file's annotation keeps while it is gathered (the annotation shows the last 40 lines). */
const KEEP_CHARS = 64 * 1024;

/**
 * @param {AsyncIterable<{ type: string, data: any }>} source Node's test events
 * @param {boolean} [on] whether to write annotations (on GitHub only)
 */
export async function* annotate(source, on = process.env.GITHUB_ACTIONS === 'true') {
  /** @type {Map<string, { failures: { name: string, line: number | null, message: string }[], out: string }>} */
  const files = new Map();
  const slot = (file) => {
    const key = file ?? 'unknown file';
    if (!files.has(key)) files.set(key, { failures: [], out: '' });
    return files.get(key);
  };
  for await (const { type, data } of source) {
    if (!on) continue;
    if (type === 'test:stdout' || type === 'test:stderr') {
      const s = slot(data.file);
      s.out = (s.out + data.message).slice(-KEEP_CHARS);
    } else if (type === 'test:fail' && data.details?.type !== 'suite') {
      const error = data.details?.error;
      // A test's error wraps the real one in `cause` when it was thrown by a hook or a nested runner.
      const message = error?.cause?.message ?? error?.message ?? String(error ?? 'it failed');
      slot(data.file).failures.push({ name: data.name, line: data.line ?? null, message });
    }
  }
  if (!on) return;
  for (const [file, { failures, out }] of files)
    if (failures.length) yield `\n${nodeTestAnnotation({ file, failures, out })}\n`;
}

// Node calls a reporter with the event stream (and, from compose, an options object): only the stream is used.
export default (source) => annotate(source);
