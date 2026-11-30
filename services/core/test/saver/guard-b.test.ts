/**
 * TX1b: the quality guard, extended. Output style: scripted answers (Saver Off, Balanced, Max) judged by
 * fixed checks, so every fact, number, path and citation survives and code blocks are byte-identical.
 * Memory index: a question whose answer needs one note finds it through the index and memory_open.
 * Each check can fail: the last tests feed it answers that lose a number, change code or drop a note.
 * The tables are printed (and written to the file named by TX1B_TABLE) so the savings can be read.
 */
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { MemoryIndex } from '../../src/memory/index';
import { approxTokens } from '../../src/memory/inject';
import { MemoryProposalStore } from '../../src/memory/proposals';
import { GitMemoryProvider } from '../../src/memory/repo';
import { DEFAULT_MEMORY_CONFIG, MemoryService } from '../../src/memory/service';
import { tokensOf } from '../../src/saver/fold';
import { memoryOpenTool } from '../../src/saver/memory-open';
import { outputSaved } from '../../src/saver/style';
import { MemorySettings } from '../../src/settings';
import { MEMORY_TEMPLATE } from '../support/harness';
import { judge, MEMORY_QUESTIONS, memoryNotes, STYLE_FIXTURES } from './style-fixtures';

const dirs: string[] = [];
afterAll(async () => {
  for (const d of dirs) await rm(d, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
});

const lines: string[] = [];
const pct = (a: number, b: number) => `${a ? Math.round((1 - b / a) * 100) : 0}%`;

describe('output style: brief answers keep what matters', () => {
  const rows: string[] = [];
  let offT = 0;
  let balT = 0;
  let maxT = 0;

  for (const f of STYLE_FIXTURES) {
    it(`${f.id}: Balanced and Max keep every fact and the code, byte for byte`, () => {
      const off = judge(f.off, f.off, f.keep);
      const bal = judge(f.off, f.balanced, f.keep);
      const max = judge(f.off, f.max, f.keep);
      expect(off.missing, 'the Off answer holds its own facts').toEqual([]);
      expect(bal.missing).toEqual([]);
      expect(max.missing).toEqual([]);
      const o = tokensOf(f.off);
      const b = tokensOf(f.balanced);
      const m = tokensOf(f.max);
      // It is shorter, and the ledger's figure is the difference against the Off answer.
      expect(b).toBeLessThan(o);
      expect(m).toBeLessThanOrEqual(b);
      expect(outputSaved(f.off, f.balanced)).toBe(o - b);
      offT += o;
      balT += b;
      maxT += m;
      rows.push(
        `${`style:${f.id}`.padEnd(38)}  ${String(o).padStart(5)}  ${String(b).padStart(5)}  ${String(m).padStart(5)}  ${pct(o, b).padStart(4)}  ${pct(o, m).padStart(4)}  ${bal.pass && max.pass ? 'pass' : 'FAIL'}`,
      );
    });
  }

  it('prints the table', () => {
    lines.push(
      'OUTPUT STYLE (tokens of the same scripted answer: Off, Balanced, Max; saved against Off)',
      `${'fixture'.padEnd(38)}  ${'off'.padStart(5)}  ${'bal'.padStart(5)}  ${'max'.padStart(5)}  ${'bal%'.padStart(4)}  ${'max%'.padStart(4)}  result`,
      ...rows,
      `${'TOTAL'.padEnd(38)}  ${String(offT).padStart(5)}  ${String(balT).padStart(5)}  ${String(maxT).padStart(5)}  ${pct(offT, balT).padStart(4)}  ${pct(offT, maxT).padStart(4)}  ${STYLE_FIXTURES.length}/${STYLE_FIXTURES.length}`,
      '',
    );
    expect(rows).toHaveLength(STYLE_FIXTURES.length);
  });

  it('can fail: a brief answer that loses a number, a citation or changes code is caught', () => {
    const f = STYLE_FIXTURES.find((x) => x.id === 'latency-numbers') as (typeof STYLE_FIXTURES)[number];
    expect(judge(f.off, 'p95 latency rose by about a third. The error rate stayed low.', f.keep).pass).toBe(
      false,
    );
    const c = STYLE_FIXTURES.find((x) => x.id === 'cited-answer') as (typeof STYLE_FIXTURES)[number];
    expect(judge(c.off, c.balanced.replace('[^2]', ''), c.keep).pass).toBe(false);
    const t = STYLE_FIXTURES.find((x) => x.id === 'type-error-with-fix') as (typeof STYLE_FIXTURES)[number];
    const tidied = t.balanced.replace('String(user.id)', 'user.id.toString()');
    const v = judge(t.off, tidied, t.keep);
    expect(v.pass).toBe(false);
    expect(v.missing.some((m) => m.startsWith('code block'))).toBe(true);
    const e = STYLE_FIXTURES.find(
      (x) => x.id === 'error-message-verbatim',
    ) as (typeof STYLE_FIXTURES)[number];
    expect(judge(e.off, 'Core cannot reach the database on port 5432. Start it.', e.keep).pass).toBe(false);
  });
});

async function rig(withAnswer: { text: string; at: number }) {
  const dir = await mkdtemp(join(tmpdir(), 'ancile-guard-b-'));
  dirs.push(dir);
  const AUTO = { name: 'NVX Ancile', email: 'memory@ancile.local' };
  const YOU = { name: 'You', email: 'you@ancile.local' };
  const provider = new GitMemoryProvider({
    root: join(dir, 'memory'),
    author: AUTO,
    template: MEMORY_TEMPLATE,
  });
  const index = new MemoryIndex(provider);
  const service = new MemoryService({
    provider,
    index,
    proposals: new MemoryProposalStore(),
    config: DEFAULT_MEMORY_CONFIG,
    user: YOU,
    settings: new MemorySettings(),
    now: () => new Date('2026-11-03T10:00:00.000Z'),
    idleMs: 0,
    notebooks: async () => [],
  } as never);
  await service.start();
  const notes = memoryNotes().map((n) => n.text);
  notes.splice(withAnswer.at, 0, withAnswer.text);
  const body = notes.map((t, i) => `- ${t} <!-- m:q${String(i).padStart(4, '0')} at:2026-10-01 -->`);
  const content = [
    '---',
    'type: user',
    'scope: user',
    'updated: 2026-10-07',
    '---',
    '# About me',
    '',
    '## Preferences',
    '',
    ...body,
    '',
  ].join('\n');
  await provider.write({
    path: 'USER.md',
    content,
    baseVersion: (await provider.read('USER.md').catch(() => null))?.version ?? null,
    message: 'seed',
    author: YOU,
  });
  await index.refresh('USER.md');
  return service;
}

const STOP = new Set([
  'the',
  'a',
  'an',
  'of',
  'is',
  'are',
  'on',
  'in',
  'to',
  'for',
  'does',
  'do',
  'which',
  'what',
  'who',
  'how',
  'by',
  'user',
  'project',
]);
const wordsOf = (s: string) =>
  s
    .toLowerCase()
    .match(/[a-z0-9]+/g)
    ?.filter((w) => !STOP.has(w) && w.length > 2) ?? [];

/** The scripted stand-in for a model: the index line that shares the most words with the question. */
function pickLine(indexText: string, question: string): string | null {
  const q = new Set(wordsOf(question));
  let best: { line: string; score: number } | null = null;
  for (const line of indexText.split('\n')) {
    if (!line.startsWith('- ')) continue;
    const score = wordsOf(line).filter((w) => q.has(w)).length;
    if (score > 0 && (!best || score > best.score)) best = { line, score };
  }
  return best?.line ?? null;
}

describe('memory index: a question finds its note through the index', () => {
  const rows: string[] = [];
  let fullT = 0;
  let idxT = 0;

  MEMORY_QUESTIONS.forEach((q, n) => {
    it(`${q.id}: the answer is found with memory_open`, async () => {
      const service = await rig({ text: q.note, at: 5 + n * 8 });
      const req = {
        notebookId: null,
        modelId: 'm',
        contextWindow: 400_000,
        query: q.question,
        part: 'pinned' as const,
      };
      const whole = await service.pack(req);
      const idx = await service.pack({ ...req, index: { over: 4_000 } });
      expect(idx.indexed).toBeTruthy();
      const line = pickLine(idx.text, q.question);
      expect(line, 'the index line for the question').toBeTruthy();
      const id = /^- (\S+?):/.exec(line ?? '')?.[1] as string;
      const tool = memoryOpenTool({ open: (i, r) => service.openEntry(i, r) });
      const opened = (await tool.execute(
        { id },
        { idempotencyKey: 'k', signal: new AbortController().signal, scope: { notebookId: null } },
      )) as { text: string };
      expect(opened.text).toContain(q.answer);
      // What would have been sent whole (every note, unbudgeted) against index plus the one note opened.
      const everything = memoryNotes().length + 1;
      const wholeAll =
        approxTokens(`- ${q.note}\n`) * 0 +
        (await service.pack({ ...req, contextWindow: 10_000_000 })).tokens;
      const after = idx.tokens + approxTokens(opened.text);
      fullT += wholeAll;
      idxT += after;
      expect(after).toBeLessThan(wholeAll);
      expect(everything).toBeGreaterThan(100);
      expect(whole.tokens).toBeGreaterThan(0);
      rows.push(
        `${`memory:${q.id}`.padEnd(38)}  ${String(wholeAll).padStart(5)}  ${String(after).padStart(5)}  ${pct(wholeAll, after).padStart(4)}  found`,
      );
    });
  });

  it('prints the table', async () => {
    lines.push(
      'MEMORY INDEX (tokens of all memory packed whole, against the index plus the one note opened)',
      `${'fixture'.padEnd(38)}  ${'whole'.padStart(5)}  ${'index'.padStart(5)}  ${'save'.padStart(4)}  result`,
      ...rows,
      `${'TOTAL'.padEnd(38)}  ${String(fullT).padStart(5)}  ${String(idxT).padStart(5)}  ${pct(fullT, idxT).padStart(4)}  ${MEMORY_QUESTIONS.length}/${MEMORY_QUESTIONS.length}`,
    );
    expect(rows).toHaveLength(MEMORY_QUESTIONS.length);
    const out = process.env.TX1B_TABLE;
    if (out) await writeFile(out, `${lines.join('\n')}\n`, 'utf8');
    console.log(`\n${lines.join('\n')}`);
  });

  it('can fail: a question with no note behind it finds nothing, and a note the person wrote stays whole', async () => {
    const service = await rig({ text: 'The user prefers kilometres.', at: 30 });
    const req = {
      notebookId: null,
      modelId: 'm',
      contextWindow: 400_000,
      query: '',
      part: 'pinned' as const,
    };
    const idx = await service.pack({ ...req, index: { over: 4_000 } });
    expect(pickLine(idx.text, 'Which pilot flies the zeppelin?')).toBeNull();
    // A memory under the budget is not indexed at all.
    const small = await rig({ text: 'The user prefers kilometres.', at: 0 });
    expect((await small.pack({ ...req, index: { over: 1_000_000 } })).indexed).toBeUndefined();
  });
});
