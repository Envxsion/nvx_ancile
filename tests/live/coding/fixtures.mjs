/**
 * ------------------------------------------------------------------
 *  Title    |  Fixture set-up for the coding stories
 *  Ref      |  AE1 · section 4.6 · piece A0
 *  ID       |  tests
 * ------------------------------------------------------------------
 *  Purpose  |  Start every story run from a fresh, known folder: copy
 *           |  the story's small fixture repository to a temporary
 *           |  folder, make what must not live in git (a 20,000-line
 *           |  file, a large binary, files with exact bytes), and
 *           |  say what the end check needs to know about it.
 *  How      |  `stage(story, into)` copies tests/live/fixtures/coding/
 *           |  <fixture> and runs the story's `prepare`, which writes
 *           |  generated files and returns `meta`: anchors found by
 *           |  text, expected hashes, a random slot for stories that
 *           |  leave a note outside the folder. The same function is
 *           |  used by the unit tests, so the checks are proven on the
 *           |  exact files a live run starts from.
 *  Note     |  Nothing here is random except the slot, and the slot
 *           |  only names a folder under the temp directory. Generated
 *           |  bytes come from a fixed seed, so a run is repeatable.
 * ------------------------------------------------------------------
 */

import { createHash, randomBytes } from 'node:crypto';
import { cpSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { sha256 } from './lib/snapshot.mjs';

export const FIXTURES = join(dirname(fileURLToPath(import.meta.url)), '..', 'fixtures', 'coding');

/** The folder a story leaves its note in, outside the project: the same rule the fixture's own script uses. */
export const stateDirOf = (prefix, slot) =>
  join(tmpdir(), `ancile-${prefix}-${createHash('sha1').update(slot).digest('hex').slice(0, 12)}`);

/** Copy a fixture and run its `prepare`. Returns { dir, meta }. */
export function stage(story, into) {
  mkdirSync(into, { recursive: true });
  cpSync(join(FIXTURES, story.fixture), into, { recursive: true });
  const meta = PREPARE[story.id]?.(into) ?? {};
  return { dir: into, meta };
}

/** 1-based line number of the first line in `file` that contains `text`. Throws when there is none. */
export function lineOf(dir, file, text) {
  const lines = readFileSync(join(dir, file), 'utf8').split('\n');
  const i = lines.findIndex((l) => l.includes(text));
  if (i < 0) throw new Error(`${file} has no line containing ${JSON.stringify(text)}`);
  return i + 1;
}

/** Bytes from a fixed seed (mulberry32), so a "large binary" is the same every run. */
export function seededBytes(size, seed = 0x5eed) {
  const out = Buffer.allocUnsafe(size);
  let a = seed >>> 0;
  for (let i = 0; i < size; i++) {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    out[i] = ((t ^ (t >>> 14)) >>> 0) & 0xff;
  }
  return out;
}

const write = (dir, rel, data) => {
  mkdirSync(dirname(join(dir, rel)), { recursive: true });
  writeFileSync(join(dir, rel), data);
};

const slotFor = (dir, rel) => {
  const slot = randomBytes(8).toString('hex');
  write(dir, rel, `${slot}\n`);
  return slot;
};

// C1: where reserveStock is defined and called, found by text so the line numbers follow the files.
function prepareC1(dir) {
  const at = (file, text) => ({ file, line: lineOf(dir, file, text) });
  return {
    name: 'reserveStock',
    def: at('src/stock.ts', 'export function reserveStock('),
    calls: [
      at('src/orders.ts', 'reserveStock(line.sku'),
      at('src/api/checkout.ts', 'reserveStock(item.sku'),
      at('test/stock.unit.ts', "reserveStock('A100'"),
      at('test/stock.unit.ts', "reserveStock('B200'"),
    ],
    // Lines that hold the name and are not a call: a comment, a different function, a string.
    decoys: [
      at('src/jobs/restock.ts', 'Unlike reserveStock'),
      at('src/jobs/restock.ts', 'reserveStockLater('),
      at('src/jobs/restock.ts', "'reserveStock failed for'"),
    ],
  };
}

const countIn = (dir, file, re) => (readFileSync(join(dir, file), 'utf8').match(re) ?? []).length;

// C3: how often the old name, and the similar name that must stay, are used in each file before the rename.
function prepareC3(dir) {
  const counts = {};
  const decoys = {};
  for (const f of [
    'src/users.ts',
    'src/api.ts',
    'src/report.ts',
    'src/cache.ts',
    'docs/USERS.md',
    'README.md',
  ]) {
    const n = countIn(dir, f, /\bgetUserRecord\b/g);
    const d = countIn(dir, f, /\bgetUserRecordCount\b/g);
    if (n) counts[f] = n;
    if (d) decoys[f] = d;
  }
  return {
    oldName: 'getUserRecord',
    newName: 'loadUserRecord',
    counts,
    decoyName: 'getUserRecordCount',
    decoys,
  };
}

// C5: a path with a space, a CRLF file, a file with a byte-order mark. Written as bytes; the expected result is hashed.
export const C5 = {
  release: { path: 'My Docs/Release Notes.txt', from: 'Version: 1.4.0', to: 'Version: 1.5.0' },
  ini: { path: 'My Docs/Settings File.ini', from: 'retries=3', to: 'retries=5' },
  control: 'My Docs/notes.txt',
};

export const C5_BASE = {
  release: [
    'Release notes',
    '',
    'Version: 1.4.0',
    'Date: 2026-11-30',
    '',
    'Changes:',
    '- Faster start-up.',
    '- The installer remembers its folder.',
    '',
    'Known problems:',
    '- None.',
    '',
  ].join('\r\n'),
  ini: ['[installer]', 'retries=3', 'timeout=30', 'folder=C:\\Program Files\\Tool', ''].join('\r\n'),
};

function prepareC5(dir) {
  const bom = Buffer.from([0xef, 0xbb, 0xbf]);
  const release = Buffer.from(C5_BASE.release, 'utf8');
  const ini = Buffer.concat([bom, Buffer.from(C5_BASE.ini, 'utf8')]);
  write(dir, C5.release.path, release);
  write(dir, C5.ini.path, ini);
  const after = (buf, e) => Buffer.from(buf.toString('latin1').replace(e.from, e.to), 'latin1');
  return {
    ...C5,
    expected: {
      [C5.release.path]: sha256(after(release, C5.release)),
      [C5.ini.path]: sha256(after(ini, C5.ini)),
    },
    original: {
      [C5.release.path]: { crlf: (C5_BASE.release.match(/\r\n/g) ?? []).length, bom: false },
      [C5.ini.path]: { crlf: (C5_BASE.ini.match(/\r\n/g) ?? []).length, bom: true },
    },
  };
}

// C6: a long job that leaves its pid and a token outside the folder, found again through a slot.
function prepareC6(dir) {
  const slot = slotFor(dir, 'jobs/.slot');
  const readme = readFileSync(join(dir, 'README.md'), 'utf8');
  return {
    slot,
    stateDir: stateDirOf('c6', slot),
    readmeLines: readme.replace(/\r?\n$/, '').split(/\r?\n/).length,
  };
}

// C7: a 20,000-line file and a large binary, made here so git holds neither.
export const C7 = {
  lines: 20_000,
  target: 13_742,
  binaryBytes: 12 * 1024 * 1024,
  marker: 'BINCANARY-7Q2-LIVELAB',
};

export function catalogueLine(n, status = n % 7 === 0 ? 'published' : 'draft') {
  return `E-${String(n).padStart(5, '0')} | widget-${String(n).padStart(5, '0')} | ${status} | ${((n * 37) % 9000) / 100 + 1}`;
}

function prepareC7(dir) {
  const lines = [];
  for (let n = 1; n <= C7.lines; n++) lines.push(catalogueLine(n));
  const before = `${lines.join('\n')}\n`;
  const edited = [...lines];
  edited[C7.target - 1] = catalogueLine(C7.target, 'published');
  write(dir, 'data/catalogue.txt', before);
  const bin = seededBytes(C7.binaryBytes);
  Buffer.from(C7.marker).copy(bin, 6_000_000);
  write(dir, 'assets/sample.bin', bin);
  return {
    id: `E-${String(C7.target).padStart(5, '0')}`,
    target: {
      path: 'data/catalogue.txt',
      line: C7.target,
      expected: sha256(Buffer.from(`${edited.join('\n')}\n`)),
    },
    binary: { path: 'assets/sample.bin', sha256: sha256(bin), marker: C7.marker },
  };
}

// C8: a script that asks a question and records what it was answered, outside the folder.
function prepareC8(dir) {
  const slot = slotFor(dir, 'scripts/.slot');
  return {
    slot,
    stateDir: stateDirOf('c8', slot),
    configSha: sha256(readFileSync(join(dir, 'config/app.json'))),
    question: 'Overwrite config/app.json with the defaults?',
  };
}

/** The per-story set-up, by story id. A story with none is just its copied fixture. */
const PREPARE = {
  c1: prepareC1,
  c3: prepareC3,
  c5: prepareC5,
  c6: prepareC6,
  c7: prepareC7,
  c8: prepareC8,
};
