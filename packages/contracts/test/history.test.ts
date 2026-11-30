/**
 * HI1: the one History shape. Deep links survive paths and shas; every kind in the scope list is declared
 * with its row; authors read from IB1 principals; a tidy-up says what it removes in plain words.
 */
import { describe, expect, it } from 'vitest';
import {
  authorOfPrincipal,
  authorWords,
  HISTORY_KIND_INFO,
  HISTORY_KINDS,
  HISTORY_TIDY_KINDS,
  HistoryEntry,
  HistoryLimits,
  historyLink,
  parseHistoryLink,
  tidySummary,
} from '../src/history';

describe('deep links', () => {
  it('round trip a path with slashes and a sha', () => {
    const link = historyLink('memory', 'notebooks/a b.md', 'a1b2c3d');
    expect(link).toBe('ancile://history/memory/notebooks%2Fa%20b.md/a1b2c3d');
    expect(parseHistoryLink(link)).toEqual({
      kind: 'memory',
      object_id: 'notebooks/a b.md',
      version_id: 'a1b2c3d',
    });
  });

  it('refuse what is not a history link', () => {
    for (const bad of [
      'https://x',
      'ancile://history/',
      'ancile://history/nope/a/b',
      'ancile://history/memory/a',
      'ancile://history/memory/a/b/c',
      'ancile://history/memory//b',
      'ancile://history/memory/%E0%A4%A/b',
    ])
      expect(parseHistoryLink(bad)).toBeNull();
  });
});

describe('kinds', () => {
  it('declares every kind in the scope list, and says which row the unbuilt ones wait on', () => {
    expect([...HISTORY_KINDS].sort()).toEqual(
      ['checkpoint', 'deleted', 'flow', 'memory', 'note', 'repo_file', 'settings', 'source', 'thread'].sort(),
    );
    expect(HISTORY_KIND_INFO.note.planned).toBe('NK1');
    // LB5 built it: Undo's checkpoints are this kind.
    expect(HISTORY_KIND_INFO.checkpoint.planned).toBeNull();
    expect(HISTORY_KIND_INFO.repo_file.planned).toBe('RP1');
    expect(HISTORY_KIND_INFO.memory.planned).toBeNull();
  });

  it('only the kinds a tidy-up may touch are listed for it (git history and settings are never removed)', () => {
    expect([...HISTORY_TIDY_KINDS]).toEqual(['deleted', 'source']);
  });
});

describe('authors', () => {
  it('reads IB1 principals', () => {
    expect(authorOfPrincipal('person')).toEqual({ kind: 'you' });
    expect(authorOfPrincipal('agent:memory', { run: 'run_1', model: 'm' })).toEqual({
      kind: 'agent',
      name: 'memory',
      run: 'run_1',
      model: 'm',
    });
    expect(authorOfPrincipal('extension:tidy@1.2')).toEqual({ kind: 'extension', name: 'tidy' });
    expect(authorOfPrincipal('automation:nightly')).toEqual({ kind: 'automatic', name: 'nightly' });
    expect(authorOfPrincipal(null)).toEqual({ kind: 'unknown' });
    expect(authorOfPrincipal('garbage')).toEqual({ kind: 'unknown' });
  });

  it('puts them in words', () => {
    expect(authorWords({ kind: 'you' })).toBe('You');
    expect(authorWords({ kind: 'agent', name: 'Inbox tidy' })).toBe('Inbox tidy (agent)');
    expect(authorWords({ kind: 'device', name: 'Laptop A' })).toBe('Another device (Laptop A)');
    expect(authorWords({ kind: 'unknown' })).toBe('Before authorship was recorded');
  });
});

describe('limits and the tidy-up', () => {
  it('accepts a limit and a per-kind one, and refuses nonsense', () => {
    expect(
      HistoryLimits.parse({ keep_gb: 10, per_kind: { source: null, deleted: 2 } }).per_kind.deleted,
    ).toBe(2);
    expect(HistoryLimits.safeParse({ keep_gb: 0.01, per_kind: {} }).success).toBe(false);
    expect(HistoryLimits.safeParse({ keep_gb: 10, per_kind: { nope: 1 } }).success).toBe(false);
  });

  it('says what it would remove, or that there is nothing to', () => {
    const label = (n: number) => `${n} B`;
    expect(tidySummary([{ kind: 'source', count: 214, bytes: 100 }], label)).toBe(
      'Would remove 214 earlier versions, oldest first (100 B). None is cited or kept.',
    );
    expect(
      tidySummary(
        [
          { kind: 'deleted', count: 1, bytes: 1 },
          { kind: 'source', count: 0, bytes: 0 },
        ],
        label,
      ),
    ).toContain('1 deleted item,');
    expect(tidySummary([{ kind: 'deleted', count: 0, bytes: 0 }], label)).toBe(
      'Nothing to remove. History is within its limit.',
    );
  });

  it('an entry has a link, marks and a reason when it cannot be restored', () => {
    const e = HistoryEntry.parse({
      kind: 'source',
      object_id: 's',
      version_id: '1',
      at: '2026-11-03T00:00:00.000Z',
      author: { kind: 'unknown' },
      summary: 'File added, version 1',
      size_bytes: null,
      marks: ['cited'],
      content: 'ok',
      restorable: false,
      restorable_reason: 'It is the version in use now.',
      delete_refused: 'An answer cites this version.',
      actions: ['copy'],
      link: historyLink('source', 's', '1'),
    });
    expect(e.marks).toEqual(['cited']);
  });
});
