/**
 * M10 in the Cockpit: an entry's state is a mark with a shape, a confirmed entry shows nothing new,
 * a disputed entry is shown beside what contradicts it and asks which holds, and "Needs a look"
 * narrows a file to the disputed and stale entries.
 */
import type { MemoryEntryView, MemoryFileContent } from '@nvx/contracts';
import * as Tooltip from '@radix-ui/react-tooltip';
import { QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../src/lib/api', async (importOriginal) => {
  const real = await importOriginal<typeof import('../src/lib/api')>();
  return { ...real, api: { get: vi.fn(), post: vi.fn(), put: vi.fn(), patch: vi.fn(), del: vi.fn() } };
});

import { api } from '../src/lib/api';
import { queryClient } from '../src/lib/query';
import { useMemoryUi } from '../src/memory/api';
import { MemoryBrowser } from '../src/memory/MemoryBrowser';

const mocked = api as unknown as Record<'get' | 'post', ReturnType<typeof vi.fn>>;

const entry = (over: Partial<MemoryEntryView> & { key: string; text: string }): MemoryEntryView => ({
  section: 'Preferences',
  superseded: false,
  confidence: null,
  src: null,
  at: '2026-10-01',
  superseded_by: null,
  occurrence: 0,
  by_you: false,
  state: 'confirmed',
  state_reason: null,
  source_label: 'you',
  links: [],
  valid_from: null,
  valid_to: null,
  cites: null,
  ...over,
});

const ENTRIES = [
  entry({ key: 'a', text: 'Writes dates day first.' }),
  entry({
    key: 'b',
    text: 'Writes dates month first.',
    state: 'disputed',
    state_reason: 'Another entry contradicts this one. Choose which holds.',
    links: [{ kind: 'contradicts', key: 'a' }],
  }),
  entry({
    key: 'c',
    text: 'Routes live in the config file.',
    state: 'stale',
    state_reason: 'The file changed since this was written.',
    cites: { path: 'src/routes.ts', hash: 'abc' },
  }),
  entry({ key: 'd', text: 'Likes short answers.', state: 'suggested', source_label: 'observed' }),
  entry({ key: 'e', text: 'Uses tabs.', state: 'refuted' }),
];
const FILE: MemoryFileContent = { path: 'USER.md', content: '', version: 'abc1234', entries: ENTRIES };

beforeEach(() => {
  vi.clearAllMocks();
  mocked.get.mockImplementation(async (path: string) => {
    if (path === '/memory/files')
      return {
        head: 'abc',
        items: [
          {
            path: 'USER.md',
            kind: 'user',
            title: 'About me',
            version: 'abc1234',
            updated_at: '2026-10-19T00:00:00.000Z',
            bytes: 10,
            entries: 5,
            auto: true,
          },
        ],
      };
    if (path === '/memory/files/USER.md') return FILE;
    throw new Error(`unexpected GET ${path}`);
  });
  mocked.post.mockResolvedValue({
    version: 'v2',
    path: 'USER.md',
    key: 'b',
    from_path: null,
    merged: false,
    changed: true,
  });
  queryClient.clear();
  useMemoryUi.setState({ path: 'USER.md', tab: 'files' });
});

const show = () =>
  render(
    <QueryClientProvider client={queryClient}>
      <Tooltip.Provider>
        <MemoryBrowser />
      </Tooltip.Provider>
    </QueryClientProvider>,
  );

const rowFor = async (words: string) => {
  // The first match in the page is the entry's own row (a disputed row also quotes the entry it contradicts).
  const el = (await screen.findAllByText(words, { exact: false }))[0]?.closest('li');
  if (!el) throw new Error(`no row for ${words}`);
  return el as HTMLLIElement;
};

describe('entry states', () => {
  it('a confirmed entry shows no mark and no note; every other state has a mark you can name', async () => {
    show();
    const confirmed = await rowFor('day first');
    expect(within(confirmed).queryByRole('img')).toBeNull();
    expect(confirmed.querySelector('.mem-state-note')).toBeNull();
    for (const [words, name] of [
      ['month first', /Disputed/],
      ['Routes live', /May be out of date/],
      ['short answers', /Suggested, not confirmed/],
      ['Uses tabs', /Not true/],
    ] as const) {
      const row = await rowFor(words);
      expect(within(row).getByRole('img', { name })).toBeTruthy();
    }
  });

  it('a disputed entry is shown beside the one it contradicts, and the answer is sent with the wording seen', async () => {
    show();
    const row = await rowFor('month first');
    expect(within(row).getByText(/Contradicts/)).toBeTruthy();
    expect(within(row).getByText('Writes dates day first.')).toBeTruthy();
    fireEvent.click(within(row).getByRole('button', { name: 'Keep this one' }));
    await waitFor(() => expect(mocked.post).toHaveBeenCalled());
    const call = mocked.post.mock.calls.find((c) => c[0] === '/memory/entries/resolve');
    expect(call?.[1]).toMatchObject({
      path: 'USER.md',
      key: 'b',
      against: 'a',
      holds: 'new',
      text_was: 'Writes dates month first.',
    });
  });

  it('a stale entry says why and what it cites; "Still true" confirms it as a person would', async () => {
    show();
    const row = await rowFor('Routes live');
    expect(within(row).getByText(/The file changed since this was written/)).toBeTruthy();
    expect(within(row).getByText('src/routes.ts')).toBeTruthy();
    fireEvent.click(within(row).getByRole('button', { name: 'Still true' }));
    await waitFor(() =>
      expect(mocked.post.mock.calls.find((c) => c[0] === '/memory/entries/state')?.[1]).toMatchObject({
        key: 'c',
        state: 'confirmed',
      }),
    );
  });

  it('"Needs a look" narrows the file to the disputed and stale entries, and back', async () => {
    show();
    const filter = await screen.findByRole('button', { name: /Needs a look/ });
    expect(filter.textContent).toContain('2');
    fireEvent.click(filter);
    await waitFor(() => expect(screen.queryByText('Uses tabs.', { exact: false })).toBeNull());
    expect(screen.queryByText('Likes short answers.', { exact: false })).toBeNull();
    expect(screen.getByText('Routes live in the config file.', { exact: false })).toBeTruthy();
    fireEvent.click(filter);
    expect(await screen.findByText('Uses tabs.', { exact: false })).toBeTruthy();
  });
});
