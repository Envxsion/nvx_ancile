import { describe, expect, it } from 'vitest';
import { StorageUsage, VersionsPurgeRequest, VersionsPurgeResponse } from '../src';

describe('versions purge request (SR2)', () => {
  it('needs protect, even empty, so no caller can forget the citations', () => {
    expect(VersionsPurgeRequest.safeParse({ max_bytes: 1000 }).success).toBe(false);
    expect(VersionsPurgeRequest.safeParse({ max_bytes: 1000, protect: [] }).success).toBe(true);
  });

  it('needs keep_last, max_bytes or both', () => {
    expect(VersionsPurgeRequest.safeParse({ protect: [] }).success).toBe(false);
    expect(VersionsPurgeRequest.safeParse({ keep_last: 2, protect: [] }).success).toBe(true);
    const both = VersionsPurgeRequest.parse({ keep_last: 2, max_bytes: 0, protect: [], dry_run: true });
    expect(both).toMatchObject({ keep_last: 2, max_bytes: 0, dry_run: true });
  });

  it('defaults to a real run, and refuses unknown fields and bad versions', () => {
    expect(VersionsPurgeRequest.parse({ keep_last: 1, protect: [] }).dry_run).toBe(false);
    expect(VersionsPurgeRequest.safeParse({ keep_last: 1, protect: [], force: true }).success).toBe(false);
    expect(
      VersionsPurgeRequest.safeParse({ keep_last: 1, protect: [{ source_id: 'src_a', versions: [0] }] })
        .success,
    ).toBe(false);
    expect(
      VersionsPurgeRequest.safeParse({ keep_last: 1, protect: [{ source_id: 'src_a', versions: [2, 3] }] })
        .success,
    ).toBe(true);
  });
});

describe('versions purge response and storage usage (SR2)', () => {
  it('say what was removed and what could not be', () => {
    const r = VersionsPurgeResponse.parse({
      dry_run: true,
      removed: { count: 34, bytes: 1_200_000_000, versions: [{ source_id: 'src_a', version: 1, bytes: 10 }] },
      held_by_protect_count: 12,
      held_by_protect_bytes: 1_400_000_000,
      held_by_keep_last_count: 3,
      held_by_keep_last_bytes: 300,
      earlier_bytes_before: 3_000_000_000,
      earlier_bytes_after: 1_800_000_000,
      max_bytes: 400_000_000,
      over_budget_bytes: 1_400_000_000,
    });
    expect(r.removed.count).toBe(34);
  });

  it('leaves the citations figure to Core', () => {
    const u = StorageUsage.parse({
      current_versions: { count: 4, bytes: 10 },
      earlier_versions: { count: 6, bytes: 50 },
      deleted_sources: { count: 0, bytes: 0 },
      database_bytes: null,
      measured_at: '2026-10-22T10:00:00Z',
    });
    expect(u.held_by_citations).toBeNull();
  });
});
