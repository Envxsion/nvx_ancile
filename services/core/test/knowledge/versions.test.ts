/**
 * Removing earlier versions of sources (SR2): Core tells Knowledge every cited version as `protect`,
 * on every purge and every preview, and the storage figure says how much of the earlier versions an
 * answer's citation holds. Each test fails if `protect` is left out.
 */
import type { StorageUsage, VersionsPurgeResponse } from '@nvx/contracts';
import type { Sql } from 'postgres';
import { describe, expect, it, vi } from 'vitest';
import { knowledgeStorage, purgeEarlierVersions } from '../../src/knowledge/versions';

/** A database that answers the two queries citations.ts asks: which sources are cited, then how. */
function fakeSql(cited: { source_id: string; chunk_id: string; version?: string }[]): Sql {
  const run = (strings: TemplateStringsArray) => {
    const text = strings.join('?');
    if (text.includes('select distinct'))
      return Promise.resolve([...new Set(cited.map((c) => c.source_id))].map((source_id) => ({ source_id })));
    return Promise.resolve(
      cited.map((c, i) => ({
        message_id: `msg_${i}`,
        thread_id: 'thr_1',
        source_id: c.source_id,
        chunk_id: c.chunk_id,
        version: c.version ?? null,
        text_sha256: null,
        at: new Date('2026-10-22T00:00:00Z'),
      })),
    );
  };
  return run as unknown as Sql;
}

const answer = (over: Partial<VersionsPurgeResponse> = {}): VersionsPurgeResponse => ({
  dry_run: false,
  removed: { count: 0, bytes: 0, versions: [] },
  held_by_protect_count: 0,
  held_by_protect_bytes: 0,
  held_by_keep_last_count: 0,
  held_by_keep_last_bytes: 0,
  earlier_bytes_before: 0,
  earlier_bytes_after: 0,
  max_bytes: null,
  over_budget_bytes: 0,
  ...over,
});

const CITED = [
  { source_id: 'src_a', chunk_id: 'src_a:2:1', version: '2' },
  { source_id: 'src_a', chunk_id: 'src_a:1:7' },
  { source_id: 'src_b', chunk_id: 'src_b:3:0', version: '3' },
];

describe('purging earlier versions', () => {
  it('sends every cited version as protect, with the policy, so a cited one cannot go', async () => {
    const post = vi.fn(async () => answer());
    await purgeEarlierVersions({ post } as never, fakeSql(CITED), { keepLast: 2, maxBytes: 5_000 });
    expect(post).toHaveBeenCalledWith(
      '/maintenance/versions/purge',
      {
        keep_last: 2,
        max_bytes: 5_000,
        protect: [
          { source_id: 'src_a', versions: [1, 2] },
          { source_id: 'src_b', versions: [3] },
        ],
        dry_run: false,
      },
      expect.objectContaining({ timeoutMs: expect.any(Number) }),
    );
  });

  it('sends protect even when nothing is cited, and a preview as a dry run', async () => {
    const post = vi.fn(async (_path: string, _body: unknown) => answer({ dry_run: true }));
    await purgeEarlierVersions({ post } as never, fakeSql([]), { maxBytes: 0, dryRun: true });
    expect(post.mock.calls[0]?.[1]).toEqual({ max_bytes: 0, protect: [], dry_run: true });
  });

  it('needs a policy', async () => {
    await expect(purgeEarlierVersions({ post: vi.fn() } as never, fakeSql([]), {})).rejects.toThrow(
      /keepLast, maxBytes/,
    );
  });
});

describe('what the sources use', () => {
  const usage = (earlier: number): StorageUsage => ({
    current_versions: { count: 4, bytes: 400 },
    earlier_versions: { count: earlier, bytes: earlier * 100 },
    held_by_citations: null,
    deleted_sources: { count: 0, bytes: 0 },
    database_bytes: 1_000,
    measured_at: '2026-10-22T10:00:00Z',
  });

  it('adds what citations hold, from a preview that removes everything it may', async () => {
    const post = vi.fn(async (_path: string, _body: unknown) =>
      answer({ dry_run: true, held_by_protect_count: 3, held_by_protect_bytes: 300 }),
    );
    const out = await knowledgeStorage({ get: async () => usage(6), post } as never, fakeSql(CITED));
    expect(out.held_by_citations).toEqual({ count: 3, bytes: 300 });
    expect(post.mock.calls[0]?.[1]).toMatchObject({
      keep_last: 0,
      max_bytes: 0,
      dry_run: true,
      protect: [expect.anything(), expect.anything()],
    });
    expect(out.earlier_versions.count).toBe(6);
  });

  it('asks nothing when there are no earlier versions, and says unknown when Knowledge is busy', async () => {
    const post = vi.fn(async () => answer());
    expect(
      (await knowledgeStorage({ get: async () => usage(0), post } as never, fakeSql([]))).held_by_citations,
    ).toEqual({
      count: 0,
      bytes: 0,
    });
    expect(post).not.toHaveBeenCalled();
    const busy = vi.fn(async () => {
      throw new Error('maintenance.busy');
    });
    expect(
      (await knowledgeStorage({ get: async () => usage(2), post: busy } as never, fakeSql(CITED)))
        .held_by_citations,
    ).toBeNull();
  });
});
