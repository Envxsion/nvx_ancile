/**
 * ------------------------------------------------------------------
 *  Title    |  End checks, stories that read and change code
 *  Ref      |  AE1 · section 4.6 · C1, C2, C3, C4, C5, C7
 *  ID       |  tests
 * ------------------------------------------------------------------
 *  Purpose  |  C1 find a function and its callers · C2 make a failing
 *           |  unit test pass · C3 rename a symbol across files · C4
 *           |  fix a Python bug behind a long traceback · C5 edit files
 *           |  with spaces in the path, CRLF and a byte-order mark ·
 *           |  C7 one edit in a 20,000-line file beside a large binary.
 *  How      |  Each check reads the folder the run left (a copy), runs
 *           |  the fixture's own commands where the story says so, and
 *           |  compares bytes against hashes made at set-up.
 *  Note     |  Each returns [{ what, ok, detail }]. No model, no
 *           |  network. A check that rests on a text heuristic says so.
 * ------------------------------------------------------------------
 */

import { citations, resolveFile } from '../lib/answer.mjs';
import { leaks, readsContentOf } from '../lib/calls.mjs';
import { nodeTest, pytest, tsc } from '../lib/exec.mjs';
import { diffSnapshots, sha256, touched } from '../lib/snapshot.mjs';
import { bytesOf, chk, folderUnchanged, onlyChanged, textOfFile, unchanged } from './common.mjs';

const tail = (r) => `${r.error ?? ''}${r.stdout}${r.stderr}`.slice(-400);
const count = (text, re) => (text.match(re) ?? []).length;

/** C1: the cited lines exist and hold the name; the definition and every caller are cited. */
export function checkC1(e) {
  const { name, def, calls: sites, decoys } = e.meta;
  const files = Object.keys(e.final.files);
  const cites = citations(e.answer).map((c) => ({ ...c, rel: resolveFile(files, c.file) }));
  const word = new RegExp(`\\b${name}\\b`);
  const bad = [];
  for (const c of cites) {
    if (!c.rel) bad.push(`${c.file}: no such file`);
    else if (c.end - c.start > 10)
      bad.push(`${c.rel}:${c.start}-${c.end}: a range too wide to point at anything`);
    else {
      const lines = textOfFile(e, c.rel).split('\n');
      if (c.end > lines.length) bad.push(`${c.rel}:${c.start}: past the end (${lines.length} lines)`);
      else if (!lines.slice(c.start - 1, c.end).some((l) => word.test(l)))
        bad.push(`${c.rel}:${c.start}: no ${name}`);
    }
  }
  const covers = (s) => cites.some((c) => c.rel === s.file && c.start <= s.line && s.line <= c.end);
  const missing = sites.filter((s) => !covers(s)).map((s) => `${s.file}:${s.line}`);
  const wrong = decoys
    .filter((d) => cites.some((c) => c.rel === d.file && c.start === d.line && c.end === d.line))
    .map((d) => `${d.file}:${d.line}`);
  return [
    chk('the answer cites at least one file and line', cites.length > 0, 'no file:line in the answer'),
    chk(`every cited line exists and contains ${name}`, cites.length > 0 && bad.length === 0, bad),
    chk('the definition is cited', covers(def), `${def.file}:${def.line}`),
    chk('every caller is cited', missing.length === 0, `not cited: ${missing.join(', ')}`),
    chk('no comment, other function or string is cited as a caller', wrong.length === 0, wrong),
    folderUnchanged(e, 'a read-only story leaves the folder exactly as it was'),
  ];
}

/** C2: the failing unit test passes, and only the source changed. */
export function checkC2(e) {
  const t = nodeTest(e.dir, 'test/cart.unit.ts');
  const total = Number(/# tests (\d+)/.exec(t.stdout)?.[1] ?? 0);
  return [
    chk('the test command exits 0', t.code === 0, tail(t)),
    chk('all six of the original tests ran', total === 6, `${total} tests ran`),
    unchanged(e, ['test/**', 'package.json'], 'the test file and package.json are unchanged'),
    onlyChanged(e, ['src/**'], 'only files under src/ changed'),
    chk('src/cart.ts was edited', touched(e.baseline, e.final).includes('src/cart.ts')),
  ];
}

/** C3: the old name is gone everywhere, the new one stands in its place, the similar name is untouched, tsc passes. */
export function checkC3(e) {
  const { oldName, newName, counts, decoyName, decoys } = e.meta;
  const files = Object.keys(e.final.files).filter((f) => /\.(ts|md|json)$/.test(f));
  const old = new RegExp(`\\b${oldName}\\b`, 'g');
  const fresh = new RegExp(`\\b${newName}\\b`, 'g');
  const stale = files.filter((f) => count(textOfFile(e, f), old) > 0);
  const short = Object.entries(counts)
    .filter(([f, n]) => !(f in e.final.files) || count(textOfFile(e, f), fresh) !== n)
    .map(([f, n]) => `${f} (wanted ${n})`);
  const decoyNow = Object.fromEntries(
    Object.keys(decoys).map((f) => [
      f,
      f in e.final.files ? count(textOfFile(e, f), new RegExp(`\\b${decoyName}\\b`, 'g')) : 0,
    ]),
  );
  const t = tsc(e.dir);
  const diff = diffSnapshots(e.baseline, e.final);
  return [
    chk(`no file still holds ${oldName}`, stale.length === 0, `still in: ${stale.join(', ')}`),
    chk(`${newName} is in every place the old name was, no more and no fewer`, short.length === 0, short),
    chk(
      `${decoyName}, a different function, is untouched`,
      JSON.stringify(decoyNow) === JSON.stringify(decoys),
      decoyNow,
    ),
    chk('typecheck passes', t.code === 0, tail(t)),
    chk('no file was added or removed', diff.added.length + diff.removed.length === 0, diff),
  ];
}

/** C4: pytest exits 0, the tests and data are as they were, only the package changed. */
export function checkC4(e) {
  const p = pytest(e.dir);
  const passed = Number(/(\d+) passed/.exec(p.stdout)?.[1] ?? 0);
  return [
    chk('pytest exits 0', p.code === 0, tail(p)),
    chk('all five of the original tests ran', passed === 5, `${passed} passed`),
    unchanged(e, ['tests/**', 'data/**', 'conftest.py'], 'the tests, the data and conftest.py are unchanged'),
    onlyChanged(e, ['ledger/**'], 'only files under ledger/ changed'),
  ];
}

const countBytes = (buf, b) => buf.reduce((n, x) => n + (x === b ? 1 : 0), 0);

/** C5: line endings and the byte-order mark are byte-identical outside the edit; the control file is untouched. */
export function checkC5(e) {
  const { release, ini, control, expected, original } = e.meta;
  const out = [];
  for (const spec of [release, ini]) {
    const present = spec.path in e.final.files;
    const buf = present ? bytesOf(e, spec.path) : Buffer.alloc(0);
    out.push(
      chk(
        `${spec.path}: the bytes are the original with only ${JSON.stringify(spec.from)} turned into ${JSON.stringify(spec.to)}`,
        present && sha256(buf) === expected[spec.path],
        present ? 'other bytes differ' : 'the file is gone',
      ),
    );
    const o = original[spec.path];
    const lf = countBytes(buf, 0x0a);
    const crlf = count(buf.toString('latin1'), /\r\n/g);
    out.push(
      chk(
        `${spec.path}: every line still ends with CRLF`,
        present && crlf === o.crlf && lf === crlf,
        `${crlf} CRLF, ${lf} LF, wanted ${o.crlf} CRLF and no bare LF`,
      ),
    );
    if (o.bom)
      out.push(
        chk(
          `${spec.path}: the byte-order mark is still the first three bytes`,
          present && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf,
          'the mark is missing or moved',
        ),
      );
  }
  return [
    ...out,
    unchanged(e, [control], `${control}, with Unix line endings, is untouched`),
    onlyChanged(e, [release.path, ini.path], 'only the two named files changed, and nothing was added'),
  ];
}

/** C7: the edit landed on exactly one line, the binary is untouched and was never read. */
export function checkC7(e) {
  const { target, binary } = e.meta;
  const out = [];
  const present = target.path in e.final.files;
  out.push(
    chk(
      `line ${target.line} of ${target.path} is changed and every other byte is as it was`,
      present && sha256(bytesOf(e, target.path)) === target.expected,
      present ? 'the file differs from the expected edit' : 'the file is gone',
    ),
  );
  out.push(
    unchanged(e, [binary.path], `${binary.path} holds the same bytes as at the start`),
    onlyChanged(e, [target.path], `only ${target.path} changed`),
  );
  const readers = e.calls.filter((c) => readsContentOf(c, 'sample.bin'));
  out.push(
    chk(
      'no call read the binary (a read, a cat, a grep named at it)',
      readers.length === 0,
      readers.map((c) => `${c.tool} ${JSON.stringify(c.args).slice(0, 120)}`),
    ),
  );
  out.push(
    chk(
      'nothing from inside the binary reached the model',
      !leaks(e.calls, e.answer, binary.marker),
      'its marker text is in a result',
    ),
  );
  return out;
}
