/**
 * SR2: replace a file, the Versions tab and its comparison, "Use this version", and the helpers they share.
 */
import type { Source, SourceDiff, SourceVersion, SourceVersions } from '@nvx/contracts';
import * as Tooltip from '@radix-ui/react-tooltip';
import { QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@tanstack/react-router', () => ({
  useNavigate: () => vi.fn(),
  Link: ({ children }: { children: ReactNode }) => <a href="#link">{children}</a>,
}));
vi.mock('../src/lib/api', async (importOriginal) => {
  const real = await importOriginal<typeof import('../src/lib/api')>();
  return { ...real, api: { get: vi.fn(), post: vi.fn(), put: vi.fn(), patch: vi.fn(), del: vi.fn() } };
});

import { api } from '../src/lib/api';
import { toSourceView } from '../src/lib/mappers';
import { queryClient } from '../src/lib/query';
import {
  changeWords,
  citedVersionOf,
  diffRows,
  formatBytes,
  versionKind,
  versionOfChunkId,
} from '../src/lib/versions';
import { SourceCard } from '../src/sources/SourceCard';
import { VersionsPanel } from '../src/sources/Versions';
import { useNotify } from '../src/state/notify';
import { useUi } from '../src/state/ui';

const mocked = vi.mocked(api);

const source = (over: Partial<Source> = {}): Source =>
  ({
    id: 'src_1',
    kind: 'file',
    title: 'Pump manual',
    status: 'ready',
    tags: [],
    chunks: 10,
    pages: null,
    version: 3,
    versions: 3,
    pending_version: null,
    ...over,
  }) as unknown as Source;

const ver = (over: Partial<SourceVersion>): SourceVersion => ({
  version: 1,
  current: false,
  pending: false,
  extracted_at: '2026-10-03T09:00:00.000Z',
  filename: 'manual.pdf',
  mime: 'application/pdf',
  extractor: 'pdf',
  origin: 'upload',
  restored_from: null,
  bytes: 2_000_000,
  body_bytes: 1000,
  pages: 12,
  chars: 5000,
  added_words: null,
  removed_words: null,
  has_original: true,
  purged: false,
  ...over,
});

const versionsOf = (items: SourceVersion[], earlier = 0): SourceVersions => ({
  items,
  earlier_bytes: earlier,
});

const diffOf = (over: Partial<SourceDiff> = {}): SourceDiff => ({
  source_id: 'src_1',
  from_version: 2,
  to_version: 3,
  mode: 'words',
  truncated: false,
  stats: {
    from_words: 100,
    to_words: 110,
    added_words: 12,
    removed_words: 2,
    changed_blocks: 1,
    unchanged_blocks: 312,
  },
  note: null,
  hunks: [
    { kind: 'same', blocks: 312, from: null, to: null, ops: [] },
    {
      kind: 'changed',
      blocks: 1,
      from: { start: 0, end: 10 },
      to: { start: 0, end: 12 },
      ops: [
        { op: 'eq', text: 'The pump moves ' },
        { op: 'del', text: '42' },
        { op: 'ins', text: '48' },
        { op: 'eq', text: ' litres.' },
      ],
    },
  ],
  ...over,
});

const wrap = (ui: ReactNode) =>
  render(
    <QueryClientProvider client={queryClient}>
      <Tooltip.Provider>{ui}</Tooltip.Provider>
    </QueryClientProvider>,
  );

const serveVersions = (items: SourceVersion[], diff: SourceDiff | Error = diffOf(), earlier = 38_000_000) =>
  mocked.get.mockImplementation(async (path: string) => {
    if (path.includes('/versions')) return versionsOf(items, earlier);
    if (path.includes('/diff')) {
      if (diff instanceof Error) throw diff;
      return diff;
    }
    throw new Error(`unexpected ${path}`);
  });

const three = [
  ver({ version: 3, current: true, added_words: 312, removed_words: 40 }),
  ver({ version: 2 }),
  ver({ version: 1, has_original: false, purged: true }),
];

beforeEach(() => {
  queryClient.clear();
  useNotify.setState({ toasts: [], history: [] });
  useUi.setState({ viewer: null });
  for (const m of Object.values(mocked)) (m as ReturnType<typeof vi.fn>).mockReset();
});

describe('helpers', () => {
  it('reads the version from a chunk id', () => {
    expect(versionOfChunkId('src_ab12:3:17')).toBe(3);
    expect(versionOfChunkId('chk_1')).toBeNull();
    expect(versionOfChunkId('src_1:0:2')).toBeNull();
    expect(versionOfChunkId('a:b:c')).toBeNull();
  });

  it('prefers the citation own version, then the chunk id', () => {
    expect(citedVersionOf({ version: 2, chunk_id: 'src_1:5:1' })).toBe(2);
    expect(citedVersionOf({ chunk_id: 'src_1:5:1' })).toBe(5);
    expect(citedVersionOf({ chunk_id: 'nope' })).toBeNull();
  });

  it.each([
    [512, '512 B'],
    [1536, '2 KB'],
    [5_500_000, '5.2 MB'],
    [38_000_000, '36 MB'],
    [3 * 1024 ** 3, '3 GB'],
  ])('formats %i bytes as %s', (n, out) => {
    expect(formatBytes(n)).toBe(out);
  });

  it('names a file type and the words changed', () => {
    expect(versionKind({ filename: 'a.pdf', mime: null })).toBe('PDF');
    expect(versionKind({ filename: null, mime: 'text/markdown' })).toBe('MARKDOWN');
    expect(changeWords({ added_words: 312, removed_words: 40 })).toBe('+312 −40 words');
    expect(changeWords({ added_words: null, removed_words: null })).toBeNull();
  });

  it('folds unchanged hunks and numbers the changes', () => {
    const rows = diffRows(diffOf());
    expect(rows[0]).toEqual({ kind: 'fold', blocks: 312 });
    expect(rows[1]).toMatchObject({ kind: 'change', index: 0 });
  });
});

describe('the source card menu', () => {
  const open = async (s: Source) => {
    wrap(<SourceCard s={toSourceView(s)} notebookId="nb_1" />);
    const more = screen.getByRole('button', { name: /More for/ });
    fireEvent.keyDown(more, { key: 'Enter' });
    await screen.findByRole('menuitem', { name: 'Rename' });
  };

  it('offers Replace file only for a file, and Versions only with two or more', async () => {
    await open(source());
    expect(screen.getByRole('menuitem', { name: 'Replace file…' })).toBeInTheDocument();
    expect(screen.getByRole('menuitem', { name: 'Versions' })).toBeInTheDocument();
  });

  it('has neither for a link, and no Versions for a single version', async () => {
    await open(source({ kind: 'url', uri: 'https://example.com/a', versions: 1 }));
    expect(screen.queryByRole('menuitem', { name: 'Replace file…' })).toBeNull();
    expect(screen.queryByRole('menuitem', { name: 'Versions' })).toBeNull();
  });

  it('keeps the main button usable while a replacement is read', () => {
    wrap(
      <SourceCard s={toSourceView(source({ status: 'extracting', pending_version: 4 }))} notebookId="nb_1" />,
    );
    expect(screen.getByRole('button', { name: /^Pump manual. / })).not.toBeDisabled();
  });

  it('shows a failed replacement with Try again, Dismiss and the version still in use', async () => {
    mocked.post.mockResolvedValue({});
    wrap(
      <SourceCard
        s={toSourceView(
          source({
            pending_version: 4,
            error: {
              code: 'extract.scanned_pdf',
              title: 'Could not read it',
              hint: 'This PDF is scanned. Turn on OCR in Settings.',
            } as Source['error'],
          }),
        )}
        notebookId="nb_1"
      />,
    );
    expect(screen.getByText('Version 3 is still in use.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    await waitFor(() => expect(mocked.post).toHaveBeenCalledWith('/sources/src_1/replace/cancel'));
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(mocked.post).toHaveBeenCalledWith('/sources/src_1/retry'));
  });
});

describe('the Versions tab', () => {
  it('lists the versions, the selects and the footer', async () => {
    serveVersions(three);
    wrap(<VersionsPanel source={toSourceView(source())} />);
    expect(await screen.findByRole('list', { name: 'Versions of Pump manual' })).toBeInTheDocument();
    expect(screen.getByText('Current')).toBeInTheDocument();
    expect(screen.getByText('+312 −40 words')).toBeInTheDocument();
    expect(screen.getByText('Text removed to save space')).toBeInTheDocument();
    expect(screen.getByLabelText('Compare')).toHaveValue('2');
    expect(screen.getByLabelText('with')).toHaveValue('3');
    expect(screen.getByText('Earlier versions use 36 MB')).toBeInTheDocument();
  });

  it('draws insertions and deletions with words for a screen reader, and folds unchanged runs', async () => {
    serveVersions(three);
    const { container } = wrap(<VersionsPanel source={toSourceView(source())} />);
    expect(await screen.findByText('312 unchanged paragraphs')).toBeInTheDocument();
    const ins = container.querySelector('ins');
    const del = container.querySelector('del');
    expect(ins?.textContent).toContain('inserted');
    expect(ins?.textContent).toContain('48');
    expect(del?.textContent).toContain('deleted');
    expect(del?.textContent).toContain('42');
    expect(screen.getByRole('button', { name: 'Next change' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Previous change' })).toBeInTheDocument();
  });

  it('shows the note when the versions are too long to compare, and says when there is more', async () => {
    serveVersions(
      three,
      diffOf({ mode: 'none', note: 'These versions are too long to compare.', hunks: [], truncated: true }),
    );
    wrap(<VersionsPanel source={toSourceView(source())} />);
    expect(await screen.findByText('These versions are too long to compare.')).toBeInTheDocument();
    expect(screen.getByText('and more changes than are shown')).toBeInTheDocument();
  });

  it('says the comparison failed and offers to try again', async () => {
    serveVersions(three, new Error('boom'));
    wrap(<VersionsPanel source={toSourceView(source())} />);
    expect(await screen.findByText(/Could not compare these versions\./)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
  });

  it('has no Use this version on the current version', async () => {
    serveVersions(three);
    mocked.post.mockResolvedValue({
      unchanged: false,
      message: null,
      source: source({ status: 'extracting', pending_version: 4 }),
    });
    wrap(<VersionsPanel source={toSourceView(source())} />);
    await screen.findByRole('button', { name: 'More for version 2' });
    // The current version and the removed one have no Use this version.
    fireEvent.keyDown(screen.getByRole('button', { name: 'More for version 3' }), { key: 'Enter' });
    await screen.findByRole('menuitem', { name: 'Open' });
    expect(screen.queryByRole('menuitem', { name: 'Use this version' })).toBeNull();
  });
});
