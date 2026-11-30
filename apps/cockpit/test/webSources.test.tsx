/**
 * ------------------------------------------------------------------
 *  Title    |  Web sources in the thread: chips, and the row that chooses who searches
 *  Ref      |  NW1 · docs/search.md (One list of sources, The setting)
 *  ID       |  cockpit/test
 * ------------------------------------------------------------------
 *  Purpose  |  An answer's [n] for a page on the web draws as the same
 *           |  citation chip as a note's passage: it is live, its
 *           |  card shows the title and the address and nothing of the
 *           |  page's words, and it opens the page in a new tab with no
 *           |  opener. An address that is not http or https opens
 *           |  nothing. The Web search row shows the value in force and
 *           |  where it comes from, writes to the level chosen, and
 *           |  "Use the notebook's setting" removes the narrower value.
 *  How      |  The real chip inside the real Markdown, and the real
 *           |  row with Core's answers by hand.
 * ------------------------------------------------------------------
 */

import { TooltipProvider } from '@nvx/aperture';
import type { Part } from '@nvx/contracts';
import { QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { Markdown } from '../src/ui/Markdown';

vi.mock('../src/lib/api', async (importOriginal) => {
  const real = await importOriginal<typeof import('../src/lib/api')>();
  return { ...real, api: { get: vi.fn(), post: vi.fn(), put: vi.fn(), patch: vi.fn(), del: vi.fn() } };
});
vi.mock('../src/lib/models', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/lib/models')>()),
  useThreadIdFromRoute: () => 'thr_1',
}));
vi.mock('../src/lib/data', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/lib/data')>()),
  useThread: () => ({ data: { notebookId: 'nbk_1' } }),
}));
const setting = vi.hoisted(() => ({
  value: 'native' as unknown,
  canWrite: true,
  reason: undefined as string | undefined,
}));
vi.mock('../src/chips/useSetting', () => ({
  useSetting: () => ({ ...setting, entry: {}, words: '', changed: false, defaultWords: '' }),
  useWindowSession: () => true,
}));

import { WebSearchControl, type WebSearchControlProps, WebSearchRow } from '../src/chips/WebSearchRow';
import { api } from '../src/lib/api';
import { queryClient } from '../src/lib/query';
import { usePrivateOpen } from '../src/settings/privateOpen';
import { CiteProvider, MD_COMPONENTS } from '../src/thread/Citations';
import { addressWords, webAddress } from '../src/thread/webCite';

const wrap = (ui: React.ReactElement) =>
  render(
    <QueryClientProvider client={queryClient}>
      <TooltipProvider>{ui}</TooltipProvider>
    </QueryClientProvider>,
  );

type Ref = Extract<Part, { type: 'citation_ref' }>;
const web = (marker: number, url: string, title: string): Ref => ({
  type: 'citation_ref',
  marker,
  chunk_id: `web:${url}`,
  source_id: `web:${url}`,
  char_start: 0,
  char_end: 0,
  quote: '',
  source_title: title,
  url,
});

const answer = (refs: Ref[], text: string) =>
  wrap(
    <CiteProvider parts={refs} trace={undefined}>
      <Markdown components={MD_COMPONENTS} plugins="thread">
        {text}
      </Markdown>
    </CiteProvider>,
  );

// The hover card is placed by Radix, which watches sizes.
beforeAll(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
});
beforeEach(() => {
  vi.mocked(api.get).mockReset();
  vi.mocked(api.put).mockReset();
  vi.mocked(api.get).mockResolvedValue(undefined);
  vi.mocked(api.put).mockResolvedValue(undefined);
  queryClient.clear();
  usePrivateOpen.setState({ open: false, notebookId: null });
  setting.value = 'native';
  setting.canWrite = true;
  setting.reason = undefined;
});
afterEach(() => vi.restoreAllMocks());

describe('a citation of a page on the web', () => {
  const PG = web(1, 'https://www.postgresql.org/about/news/18', 'PostgreSQL 18 released');
  const LWN = web(2, 'https://lwn.net/Articles/18', 'LWN: what is new');

  it('draws as a live chip with the page’s title, one for each marker', async () => {
    answer([PG, LWN], 'It is out [1](#cite-1) and faster [2](#cite-2).');
    expect(await screen.findByRole('button', { name: 'Source 1: PostgreSQL 18 released' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Source 2: LWN: what is new' })).toBeTruthy();
  });

  it('opens the page in a new tab with no opener when the chip is pressed', async () => {
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    answer([PG], 'It is out [1](#cite-1).');
    fireEvent.click(await screen.findByRole('button', { name: /Source 1/ }));
    expect(open).toHaveBeenCalledWith(
      'https://www.postgresql.org/about/news/18',
      '_blank',
      'noopener,noreferrer',
    );
  });

  it('shows the title and the address on its card, and nothing of the page’s words', async () => {
    answer([PG], 'It is out [1](#cite-1).');
    fireEvent.focus(await screen.findByRole('button', { name: /Source 1/ }));
    fireEvent.pointerEnter(screen.getByRole('button', { name: /Source 1/ }));
    expect(await screen.findByText('postgresql.org/about/news/18')).toBeTruthy();
    expect(screen.getByText('PostgreSQL 18 released')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Open the page' })).toBeTruthy();
    expect(document.querySelector('.cite-card__quote')).toBeNull();
  });

  it('does not open an address that is not http or https', async () => {
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    const bad = web(1, 'https://ok.example/a', 'Looks fine');
    bad.url = 'javascript:alert(1)' as never;
    answer([bad], 'Odd [1](#cite-1).');
    fireEvent.click(await screen.findByRole('button', { name: /Source 1/ }));
    expect(open).not.toHaveBeenCalled();
  });

  it('says the address as a reader would, and only opens real web addresses', () => {
    expect(addressWords('https://www.example.org/guide/start/')).toBe('example.org/guide/start');
    expect(webAddress({ url: 'https://example.org/a' })).toBe('https://example.org/a');
    expect(webAddress({ url: 'http://example.org/a' })).toBe('http://example.org/a');
    expect(webAddress({ url: 'javascript:alert(1)' })).toBeNull();
    expect(webAddress({ url: 'mailto:a@b.example' })).toBeNull();
    expect(webAddress({})).toBeNull();
    expect(webAddress(undefined)).toBeNull();
  });
});

describe('the Web search row, as a control', () => {
  const base: WebSearchControlProps = {
    mode: 'native',
    level: 'everywhere',
    inThread: true,
    hasNotebook: true,
    target: 'thread',
    owns: false,
    nativeBlocked: false,
    onMode: () => undefined,
    onTarget: () => undefined,
    onClear: () => undefined,
  };

  it('offers the three values, and a press says which', () => {
    const onMode = vi.fn();
    wrap(<WebSearchControl {...base} onMode={onMode} />);
    for (const label of ['Model', 'NVX Ancile', 'Off'])
      expect(screen.getByRole('radio', { name: label })).toBeTruthy();
    fireEvent.click(screen.getByRole('radio', { name: 'Off' }));
    expect(onMode).toHaveBeenCalledWith('off');
  });

  it('says where the value comes from, and offers the way back only when the level has a value of its own', () => {
    const { rerender } = wrap(<WebSearchControl {...base} level="notebook" />);
    expect(screen.getByText(/From this notebook\./)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Use / })).toBeNull();
    const onClear = vi.fn();
    rerender(
      <QueryClientProvider client={queryClient}>
        <TooltipProvider>
          <WebSearchControl {...base} level="thread" owns onClear={onClear} />
        </TooltipProvider>
      </QueryClientProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Use the notebook’s setting' }));
    expect(onClear).toHaveBeenCalledOnce();
  });

  it('is read-only with the reason on hover when this window may not change it', () => {
    wrap(<WebSearchControl {...base} reason="Only the Ancile window can change this." />);
    expect(document.querySelector('fieldset[disabled]')?.getAttribute('title')).toBe(
      'Only the Ancile window can change this.',
    );
  });

  it('speaks about private only where it matters: the model’s own search chosen in a private scope', () => {
    const { rerender } = wrap(<WebSearchControl {...base} nativeBlocked />);
    expect(screen.getByText(/the model’s own search is not used/)).toBeTruthy();
    rerender(
      <QueryClientProvider client={queryClient}>
        <TooltipProvider>
          <WebSearchControl {...base} nativeBlocked mode="off" />
        </TooltipProvider>
      </QueryClientProvider>,
    );
    expect(screen.queryByText(/the model’s own search is not used/)).toBeNull();
  });
});

describe('the Web search row, in a thread', () => {
  const docs = (thread: unknown, notebook: unknown) => {
    queryClient.setQueryData(['settings', 'doc', 'thread:thr_1'], { values: thread });
    queryClient.setQueryData(['settings', 'doc', 'notebook:nbk_1'], { values: notebook });
  };

  it('shows the value in force: the thread’s own, then the notebook’s, then everywhere', async () => {
    setting.value = 'off';
    docs({}, { 'web.search': 'ancile' });
    wrap(<WebSearchRow />);
    expect(await screen.findByText(/From this notebook\./)).toBeTruthy();
    expect(screen.getByRole('radio', { name: 'NVX Ancile' }).getAttribute('aria-checked')).toBe('true');
  });

  it('writes to the thread, as the person, and to the notebook when that level is chosen', async () => {
    setting.value = 'native';
    docs({}, {});
    wrap(<WebSearchRow />);
    fireEvent.click(await screen.findByRole('radio', { name: 'Off' }));
    await waitFor(() =>
      expect(api.put).toHaveBeenCalledWith('/settings/thread:thr_1', {
        set: { 'web.search': 'off' },
        author: { kind: 'you' },
        via: 'chip',
      }),
    );
    fireEvent.click(screen.getByRole('radio', { name: 'This notebook' }));
    fireEvent.click(screen.getByRole('radio', { name: 'NVX Ancile' }));
    await waitFor(() =>
      expect(api.put).toHaveBeenCalledWith('/settings/notebook:nbk_1', {
        set: { 'web.search': 'ancile' },
        author: { kind: 'you' },
        via: 'chip',
      }),
    );
  });

  it('"Use the notebook’s setting" removes the thread’s own value instead of copying the notebook’s', async () => {
    setting.value = 'native';
    docs({ 'web.search': 'off' }, { 'web.search': 'ancile' });
    wrap(<WebSearchRow />);
    fireEvent.click(await screen.findByRole('button', { name: 'Use the notebook’s setting' }));
    await waitFor(() =>
      expect(api.put).toHaveBeenCalledWith('/settings/thread:thr_1', {
        set: { 'web.search': null },
        author: { kind: 'you' },
        via: 'chip',
      }),
    );
  });

  it('is read-only in a window that is not the paired browser', async () => {
    setting.canWrite = false;
    setting.reason = 'Only the Ancile window can change this.';
    docs({}, {});
    wrap(<WebSearchRow />);
    await screen.findByRole('radio', { name: 'Off' });
    expect(document.querySelector('fieldset[disabled]')).not.toBeNull();
  });

  it('keeps the model’s own search out of a private notebook, and says so', async () => {
    setting.value = 'native';
    usePrivateOpen.setState({ open: true, notebookId: 'nbk_1' });
    docs({}, {});
    wrap(<WebSearchRow />);
    expect(await screen.findByText(/Private here/)).toBeTruthy();
  });
});
