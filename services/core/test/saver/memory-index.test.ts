/**
 * TX1b: memory over its budget is offered as a one-line index that the model opens on demand. The person's
 * own notes stay whole, the index is the same bytes for the same memory (so the cached start holds), and
 * memory_open reads only what this thread could have been offered. Real files in a temporary git repository.
 */
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { MemoryIndex } from '../../src/memory/index';
import { gistOf, INDEX_HEADER, indexPack } from '../../src/memory/index-pack';
import { approxTokens, type InjectFile } from '../../src/memory/inject';
import { MemoryProposalStore } from '../../src/memory/proposals';
import { GitMemoryProvider } from '../../src/memory/repo';
import { DEFAULT_MEMORY_CONFIG, MemoryService } from '../../src/memory/service';
import { savedOf } from '../../src/saver';
import { memoryOpenTool } from '../../src/saver/memory-open';
import { MemorySettings } from '../../src/settings';
import { MEMORY_TEMPLATE } from '../support/harness';

const dirs: string[] = [];
afterAll(async () => {
  for (const d of dirs) await rm(d, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
});

const YOU = { name: 'You', email: 'you@ancile.local' };
const AUTO = { name: 'NVX Ancile', email: 'memory@ancile.local' };

const note = (i: number, extra = '') =>
  `Note ${i}: the vendor agreement for site ${i} renews in month ${(i % 12) + 1}, and the contact there is ${'Alexandra '.repeat(6)}number ${i}.${extra}`;

function file(path: string, n: number, mineAt: number[] = []): InjectFile {
  return {
    path,
    commit: 'abc1234',
    title: path,
    priority: 5,
    budgetShare: 1,
    entries: Array.from({ length: n }, (_, i) => ({
      key: `k${i}`,
      text: note(i),
      confidence: 0.9,
      ...(mineAt.includes(i) && { byYou: true }),
    })),
  };
}

describe('indexPack', () => {
  it('leaves a pack under its budget as it was', () => {
    expect(indexPack([file('USER.md', 5)], 20_000, 4_000)).toBeNull();
  });

  it('turns a pack over the budget into an index, much smaller, with every note reachable by id', () => {
    const files = [file('USER.md', 120)];
    const out = indexPack(files, 100_000, 4_000);
    expect(out).not.toBeNull();
    const o = out as NonNullable<typeof out>;
    expect(o.tokens).toBeLessThan(o.indexed.before_tokens / 2);
    expect(o.text).toContain(INDEX_HEADER);
    expect(o.text).toContain('- k0:');
    expect(o.indexed.after_tokens).toBe(o.tokens);
    // A line is the id and the first words, not the whole note.
    expect(o.text).not.toContain('number 0.');
  });

  it('keeps the notes the person wrote whole, and indexes the rest', () => {
    const out = indexPack([file('USER.md', 120, [3, 7])], 100_000, 4_000);
    expect(out?.text).toContain(note(3));
    expect(out?.text).toContain(note(7));
    expect(out?.text).not.toContain(note(8));
    expect(out?.text).toContain('- k8:');
    // Their own notes are not repeated in the index.
    expect(out?.text).not.toContain('- k3:');
  });

  it('is the same bytes for the same memory, so the cached start holds', () => {
    const a = indexPack([file('USER.md', 120, [2])], 100_000, 4_000);
    const b = indexPack([file('USER.md', 120, [2])], 100_000, 4_000);
    expect(a?.text).toBe(b?.text);
  });

  it('lists a note the full pack would have dropped, and says how many it left off a very long index', () => {
    const files = [file('USER.md', 600)];
    const out = indexPack(files, 3_000, 4_000);
    expect(out).not.toBeNull();
    expect(out?.text).toMatch(/\(\+\d+ more notes not listed here\)/);
    expect(approxTokens(out?.text ?? '')).toBeLessThan(4_000);
  });

  it('cuts a gist at a word', () => {
    expect(gistOf('short')).toBe('short');
    const g = gistOf(note(1));
    expect(g.length).toBeLessThanOrEqual(57);
    expect(g.endsWith('…')).toBe(true);
  });
});

describe('the ledger', () => {
  it('records the memory index as a saving beside folding', () => {
    const s = savedOf([], { before_tokens: 6_000, after_tokens: 900 });
    expect(s).toMatchObject({ memory_index: 5_100, before_tokens: 6_000, after_tokens: 900 });
    expect(savedOf([], null)).toBeUndefined();
  });
});

async function rig() {
  const dir = await mkdtemp(join(tmpdir(), 'ancile-mem-index-'));
  dirs.push(dir);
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
    notebook: async (id: string) => (id === 'nbk_a' ? { id, slug: 'atlas', title: 'Atlas' } : null),
  } as never);
  await service.start();
  const seed = async (path: string, content: string) => {
    const cur = await provider.read(path).catch(() => null);
    await provider.write({
      path,
      content,
      baseVersion: cur?.version ?? null,
      message: `seed ${path}`,
      author: YOU,
    });
    await index.refresh(path);
  };
  return { service, seed };
}

describe('the memory service with a real file', () => {
  it('packs an index above the budget, and memory_open reads the note whole', async () => {
    const { service, seed } = await rig();
    const body = Array.from(
      { length: 160 },
      (_, i) => `- ${note(i)} <!-- m:n${String(i).padStart(4, '0')} at:2026-10-01 -->`,
    );
    await seed(
      'USER.md',
      [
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
      ].join('\n'),
    );
    const req = {
      notebookId: null,
      modelId: 'm',
      contextWindow: 200_000,
      query: '',
      part: 'pinned' as const,
    };
    const whole = await service.pack(req);
    const idx = await service.pack({ ...req, index: { over: 4_000 } });
    expect(whole.indexed).toBeUndefined();
    expect(idx.indexed?.entries).toBeGreaterThan(50);
    expect(idx.tokens).toBeLessThan(whole.tokens);
    // The same memory gives the same bytes.
    expect((await service.pack({ ...req, index: { over: 4_000 } })).text).toBe(idx.text);
    // The model finds the note for a question through the index.
    const line = idx.text.split('\n').find((l) => l.includes('site 42 '));
    expect(line).toBeTruthy();
    const id = /^- (\S+?):/.exec(line ?? '')?.[1] as string;
    const tool = memoryOpenTool({ open: (i, r) => service.openEntry(i, r) });
    const opened = (await tool.execute(
      { id },
      { idempotencyKey: 'k', signal: new AbortController().signal, scope: { notebookId: null } },
    )) as { text: string };
    expect(opened.text).toContain('site 42 ');
    expect(opened.text).toContain('number 42.');
  });

  it('refuses an id that is not there, another notebook’s file, and a guide file', async () => {
    const { service, seed } = await rig();
    await seed(
      'PROJECTS/atlas.md',
      [
        '---',
        'type: project',
        'scope: notebook',
        'updated: 2026-10-07',
        '---',
        '# Atlas',
        '',
        '## Findings',
        '',
        '- The atlas launch is in March. <!-- m:zz000001 -->',
        '',
      ].join('\n'),
    );
    const tool = memoryOpenTool({ open: (i, r) => service.openEntry(i, r) });
    const run = (id: string, notebookId: string | null) =>
      tool.execute(
        { id },
        { idempotencyKey: 'k', signal: new AbortController().signal, scope: { notebookId } },
      );
    await expect(run('PROJECTS/atlas.md#zz000001', 'nbk_a')).resolves.toMatchObject({
      text: expect.stringContaining('March'),
    });
    await expect(run('PROJECTS/atlas.md#zz000001', null)).rejects.toMatchObject({
      code: 'memory.open_not_found',
    });
    await expect(run('PROJECTS/atlas.md#zz000001', 'nbk_other')).rejects.toMatchObject({
      code: 'memory.open_not_found',
    });
    await expect(run('USER.md#nope', null)).rejects.toMatchObject({ code: 'memory.open_not_found' });
    await expect(run('../secret#x', null)).rejects.toMatchObject({ code: 'memory.open_not_found' });
    await expect(run('', null)).rejects.toMatchObject({ code: 'memory.open_not_found' });
  });
});

describe('in the conductor', () => {
  let h: Awaited<ReturnType<typeof import('../support/harness').harness>> | undefined;
  afterAll(async () => h?.close());

  async function withMemory(mode: 'off' | 'balanced') {
    const { harness } = await import('../support/harness');
    h = await harness({ memory: true, toolResults: {}, saver: { mode } });
    const mem = h.memory as NonNullable<typeof h.memory>;
    const f = await mem.file('USER.md');
    const lines = Array.from(
      { length: 200 },
      (_, i) => `- ${note(i)} <!-- m:n${String(i).padStart(4, '0')} at:2026-10-01 -->`,
    );
    await mem.save('USER.md', {
      content: f.content.replace('## Preferences\n', `## Preferences\n${lines.join('\n')}\n`),
      base_sha: f.version,
    });
    return h.newThread();
  }

  it('with Saver on the pinned memory is an index and the ledger records the saving', async () => {
    const t = await withMemory('balanced');
    const hh = h as NonNullable<typeof h>;
    await hh.settle((await hh.send(t, 'What is the contact for site 42?')).run_id);
    const req = hh.provider.calls.at(-1)?.req;
    expect(req?.system).toContain(INDEX_HEADER);
    expect(req?.saved?.memory_index).toBeGreaterThan(50);
  });

  it('with Saver off memory is packed as it always was', async () => {
    const t = await withMemory('off');
    const hh = h as NonNullable<typeof h>;
    await hh.settle((await hh.send(t, 'What is the contact for site 42?')).run_id);
    const req = hh.provider.calls.at(-1)?.req;
    expect(req?.system).not.toContain(INDEX_HEADER);
    expect(req?.saved).toBeUndefined();
  });
});
