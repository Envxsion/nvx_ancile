/**
 * Settings → Storage (NB2): the words for sizes and for the older per-kind limits (still read by the report).
 * The control itself is History's (historyStorage.test.tsx).
 */
import { GIB, type StorageReport } from '@nvx/contracts';
import { describe, expect, it, vi } from 'vitest';

vi.mock('../src/lib/api', async (importOriginal) => {
  const real = await importOriginal<typeof import('../src/lib/api')>();
  return { ...real, api: { get: vi.fn(), post: vi.fn(), put: vi.fn(), patch: vi.fn(), del: vi.fn() } };
});

import { bytesLabel } from '../src/lib/format';
import { limitProblem, parseLimit, previewWords, standingWords } from '../src/lib/storage';

const state = (e: Partial<StorageReport['earlier_versions']> = {}): StorageReport['earlier_versions'] => ({
  limit_bytes: 2 * GIB,
  used_bytes: GIB,
  over_bytes: 0,
  held_bytes: 0,
  held_versions: 0,
  ...e,
});

describe('the words', () => {
  it('names sizes in the unit a person reads', () => {
    expect(bytesLabel(812)).toBe('812 bytes');
    expect(bytesLabel(12 * 1024)).toBe('12 KB');
    expect(bytesLabel(3.4 * 1024 ** 2)).toBe('3.4 MB');
    expect(bytesLabel(1.4 * GIB)).toBe('1.4 GB');
  });

  it('accepts 0.5 to 100 GB and nothing else', () => {
    for (const ok of ['0.5', '2', '100', ' 7,5 ']) expect(limitProblem(ok), ok).toBeNull();
    for (const bad of ['', 'two', '0.4', '101', '-1', '0'])
      expect(limitProblem(bad), bad).toBe('Choose between 0.5 and 100 GB, or No limit.');
    expect(parseLimit('7,5')).toBe(7.5);
    expect(parseLimit(' 2 ')).toBe(2);
  });

  it('says when cited versions alone hold a limit over, and that they go with the answers citing them', () => {
    expect(
      standingWords(
        state({
          limit_bytes: 2 * GIB,
          used_bytes: 3.4 * GIB,
          over_bytes: 1.4 * GIB,
          held_bytes: 3.4 * GIB,
          held_versions: 12,
        }),
        'versions',
      ),
    ).toBe(
      '1.4 GB over because 12 cited versions are kept. They go when the answers citing them are deleted.',
    );
    expect(
      standingWords(
        state({ used_bytes: 3 * GIB, over_bytes: GIB, held_bytes: 0, held_versions: 0 }),
        'versions',
      ),
    ).toBe('1.0 GB over. The next daily pass removes the oldest first.');
    expect(
      standingWords(
        state({ used_bytes: 2.5 * GIB, over_bytes: 0.5 * GIB, held_bytes: GIB, held_versions: 3 }),
        'versions',
      ),
    ).toBe('512.0 MB over. The next daily pass removes the oldest first.');
    expect(standingWords(state(), 'versions')).toBeNull();
    expect(standingWords(state({ limit_bytes: null, over_bytes: 0 }), 'versions')).toBeNull();
  });

  it('says what saving would remove, kind by kind, and nothing when nothing goes', () => {
    expect(
      previewWords({
        recently_deleted: { items: 3, bytes: 0.4 * GIB },
        earlier_versions: { versions: 34, bytes: 1.2 * GIB },
        versions_known: true,
      }),
    ).toBe('This removes 34 earlier versions, 1.2 GB and 3 items from Recently deleted, 409.6 MB.');
    expect(
      previewWords({
        recently_deleted: { items: 0, bytes: 0 },
        earlier_versions: { versions: 1, bytes: 5 * 1024 ** 2 },
        versions_known: true,
      }),
    ).toBe('This removes 1 earlier version, 5.0 MB.');
    // Versions Knowledge could not be asked about are not counted, not guessed.
    expect(
      previewWords({
        recently_deleted: { items: 0, bytes: 0 },
        earlier_versions: { versions: 9, bytes: GIB },
        versions_known: false,
      }),
    ).toBeNull();
  });
});
