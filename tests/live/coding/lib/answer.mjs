/**
 * ------------------------------------------------------------------
 *  Title    |  Reading file and line citations out of an answer
 *  Ref      |  AE1 · section 4.6 · story C1
 *  ID       |  tests
 * ------------------------------------------------------------------
 *  Purpose  |  The answer to "where is it defined and who calls it"
 *           |  names files and lines. The check needs them as data:
 *           |  { file, start, end } with the file resolved against the
 *           |  folder, so each cited line can be opened and looked at.
 *  How      |  Reads `src/a.ts:12`, `src/a.ts:12-14` and
 *           |  `src/a.ts (line 12)` / `src/a.ts, line 12`. A name with
 *           |  no folder (`a.ts:12`) resolves when exactly one file in
 *           |  the folder ends with it.
 *  Note     |  No network, no model.
 * ------------------------------------------------------------------
 */

const FILE = String.raw`[\w@.\\/-]+\.(?:ts|tsx|mts|js|mjs|py|md|json|txt)`;

const norm = (f) =>
  f
    .replace(/\\/g, '/')
    .replace(/^\.\//, '')
    .replace(/^[/.]+(?=[\w@])/, '');

/** [{ file, start, end }] cited in the text, in order of first mention, with repeats dropped. */
export function citations(text) {
  const out = [];
  const seen = new Set();
  const add = (file, a, b) => {
    const start = Number(a);
    const end = b ? Number(b) : start;
    const key = `${norm(file)}:${start}-${end}`;
    if (seen.has(key) || !Number.isFinite(start) || start < 1 || end < start) return;
    seen.add(key);
    out.push({ file: norm(file), start, end });
  };
  const all = [];
  for (const m of text.matchAll(new RegExp(`(${FILE}):(\\d+)(?:\\s*[-\\u2013]\\s*(\\d+))?`, 'g')))
    all.push({ at: m.index ?? 0, m });
  for (const m of text.matchAll(
    new RegExp(`(${FILE})[\\s\`'")(,]{0,4}(?:lines?|L)\\s*(\\d+)(?:\\s*[-\\u2013]\\s*(\\d+))?`, 'gi'),
  ))
    all.push({ at: m.index ?? 0, m });
  for (const { m } of all.sort((x, y) => x.at - y.at)) add(m[1], m[2], m[3]);
  return out;
}

/**
 * The file in `files` a cited name means, or null. An exact path wins; a longer path (the whole lab folder in
 * front) means the file it ends with; a bare name means the one file that ends with it, when only one does.
 */
export function resolveFile(files, cited) {
  if (files.includes(cited)) return cited;
  const longer = files.filter((f) => cited.endsWith(`/${f}`)).sort((a, b) => b.length - a.length);
  if (longer[0]) return longer[0];
  const hits = files.filter((f) => f.endsWith(`/${cited}`));
  return hits.length === 1 ? (hits[0] ?? null) : null;
}
