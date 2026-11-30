/**
 * Keystone's ranking, pinned. The matcher was made fast without changing what it finds
 * (25 Nov: Ctrl K stuttered while typing): for a fixed corpus and a list of queries, every
 * result's score and kind, and the order the bar draws, are the same as before the change.
 *
 * `test/support/keystoneRanking.pinned.json` was written from the matcher as it was before
 * the speed-up. A deliberate change to ranking rewrites it with `PIN_WRITE=1` (then
 * `pnpm exec biome format --write` on the file, which only lays it out), and the change
 * says why in its message.
 */
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { match } from '../src/keystone/match';
import { rank, scoreItem } from '../src/keystone/rank';
import { CORPUS_NOW, corpus, KEYS, OBJECT_WORDS, QUERIES } from './support/keystoneCorpus';

const FILE = join(import.meta.dirname, 'support', 'keystoneRanking.pinned.json');
const counts = {
  'thread:t3': { n: 6, last: CORPUS_NOW - 3_600_000 },
  'command:c5': { n: 3, last: CORPUS_NOW - 2 * 86_400_000, nb: { nb_1: 2 } },
  'model:m0.1': { n: 9, last: CORPUS_NOW - 86_400_000 },
};

interface Pinned {
  matched: number;
  digest: string;
  top: string[];
  sections: Record<string, string[]>;
}

const items = corpus();
const f = (n: number) => n.toFixed(5);

function pinOf(query: string, scoped: boolean): Pinned {
  const o = { query, notebookId: 'nb_1', counts, now: CORPUS_NOW, scoped };
  const h = createHash('sha1');
  let matched = 0;
  for (const it of items) {
    const m = match(query, { title: it.title, words: it.words });
    if (!m.score) continue;
    matched++;
    h.update(`${it.key}|${m.kind}|${m.score.toFixed(8)}\n`);
  }
  const r = rank(items, o);
  const line = (it: (typeof items)[number]) => {
    const s = scoreItem(it, o);
    return `${it.key}:${s ? `${f(s.base)}/${f(s.score)}` : 'none'}`;
  };
  return {
    matched,
    digest: h.digest('hex'),
    top: r.top.map(line),
    sections: Object.fromEntries(r.sections.map((s) => [s.section, s.items.map(line)])),
  };
}

const SCOPED = ['settings', 'compare', 'notion vs obsidian', 'cc', 'nt', 'impoter'];
const compute = () => ({
  queries: Object.fromEntries(QUERIES.map((q) => [q, pinOf(q, false)])),
  keys: Object.fromEntries(KEYS.map((q) => [q, pinOf(q, false)])),
  scoped: Object.fromEntries(SCOPED.map((q) => [q, pinOf(q, true)])),
});

describe('the ranking is pinned', () => {
  it('has a corpus big enough to mean something', () => {
    expect(items.length).toBeGreaterThan(3800);
    expect(new Set(items.map((i) => i.key)).size).toBe(items.length);
  });

  it('every query and every key of the bug report ranks as it did', () => {
    const now = compute();
    if (process.env.PIN_WRITE === '1') {
      writeFileSync(FILE, `${JSON.stringify(now, null, 1)}\n`);
      return;
    }
    const pinned = JSON.parse(readFileSync(FILE, 'utf8')) as ReturnType<typeof compute>;
    for (const group of ['queries', 'keys', 'scoped'] as const) {
      expect(Object.keys(now[group])).toEqual(Object.keys(pinned[group]));
      for (const [q, got] of Object.entries(now[group]))
        expect({ group, q, ...got }).toEqual({ group, q, ...pinned[group][q] });
    }
  });

  it('the pin can fail: a changed score is seen', () => {
    const a = pinOf('notion', false);
    const b = { ...a, digest: createHash('sha1').update('other').digest('hex') };
    expect(b).not.toEqual(a);
    // The digest covers every result's kind and score, not only the ones the bar draws.
    expect(a.matched).toBeGreaterThan(20);
  });

  it('a word that is also a name on every object is matched as a word, not read as a nickname', () => {
    for (const w of OBJECT_WORDS)
      expect(() => rank(items, { query: w, notebookId: null, counts: {}, now: CORPUS_NOW })).not.toThrow();
    expect(match('constructor', { title: 'Constructor notes' }).kind).toBe('prefix');
  });
});
