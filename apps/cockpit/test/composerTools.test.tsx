/**
 * The composer's tool keys say what they do (25 Nov). A paperclip, a picture and two columns, bare, were guesses
 * a person had to hover to settle. With room each has its word beside its icon; without, it is a square key with a
 * name for a screen reader and a tooltip. Every key is at least 32 px (44 on touch), and the chips that open a menu
 * look like controls: an edge and a chevron.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import * as Tooltip from '@radix-ui/react-tooltip';
import { QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@tanstack/react-router', () => ({
  useNavigate: () => vi.fn(),
  Link: ({ children }: { children: ReactNode }) => <a href="#link">{children}</a>,
}));
vi.mock('../src/lib/api', async (importOriginal) => {
  const real = await importOriginal<typeof import('../src/lib/api')>();
  return {
    ...real,
    api: {
      get: vi.fn().mockResolvedValue([]),
      post: vi.fn().mockResolvedValue({}),
      put: vi.fn().mockResolvedValue({}),
      patch: vi.fn().mockResolvedValue({}),
      del: vi.fn().mockResolvedValue({}),
    },
  };
});

import { keys } from '../src/lib/data';
import { queryClient } from '../src/lib/query';
import type { ThreadView } from '../src/lib/types';
import { useUi } from '../src/state/ui';
import { Composer } from '../src/thread/Composer';

const read = (rel: string) => readFileSync(join(import.meta.dirname, '..', 'src', rel), 'utf8');

const wrap = (ui: ReactNode) =>
  render(
    <QueryClientProvider client={queryClient}>
      <Tooltip.Provider>{ui}</Tooltip.Provider>
    </QueryClientProvider>,
  );

beforeEach(() => {
  queryClient.clear();
  useUi.setState({ demo: false });
  queryClient.setQueryData<ThreadView>(keys.thread('thr_1'), {
    id: 'thr_1',
    title: 'Sky',
    notebookId: 'nb_1',
    model: null,
    messages: [],
    activeRun: null,
    claudeCode: null,
    headId: null,
    total: 0,
    cursor: null,
    hasMore: false,
  } as ThreadView);
});

describe('the tool keys', () => {
  it('each has a name for a screen reader and a word beside its icon', () => {
    wrap(<Composer threadId="thr_1" parentId={null} onSend={vi.fn()} notebookId="nb_1" />);
    const bar = document.querySelector('.composer__bar') as HTMLElement;
    const tools = [...bar.querySelectorAll<HTMLElement>('.composer__tool')];
    // Attach, Image and Compare: the three that used to be bare icons.
    expect(tools.map((t) => t.getAttribute('aria-label'))).toEqual([
      'Attach files',
      'Attach images to this message',
      'Compare models',
    ]);
    for (const t of tools) {
      expect(t.getAttribute('aria-label'), 'a name').toBeTruthy();
      expect(t.querySelector('svg'), 'its icon').not.toBeNull();
      expect(t.querySelector('.composer__word')?.textContent, 'its word').toMatch(/^[A-Z][a-z ]+$/);
    }
    // The word is two at most: if it cannot be said in two words it is not a key on this bar.
    for (const t of tools)
      expect((t.querySelector('.composer__word')?.textContent ?? '').split(/\s+/).length).toBeLessThanOrEqual(
        2,
      );
  });

  it('names Compare as it always has, so a screen reader and the Beam entry still find it', () => {
    wrap(<Composer threadId="thr_1" parentId={null} onSend={vi.fn()} notebookId="nb_1" />);
    expect(screen.getByRole('button', { name: 'Compare models' })).toHaveTextContent('Compare');
  });

  it('shows the word only when the bar has room (data-words), and a square key when it has not', () => {
    const css = read('styles/composer.css');
    expect(css).toMatch(/\.composer__word \{\s*display: none/);
    expect(css).toMatch(/\.composer\[data-words\] \.composer__word \{\s*display: inline/);
    expect(css).toMatch(
      /\.composer:not\(\[data-words\]\) \.composer__bar > \.composer__tool \{\s*min-width: max\(var\(--h\), var\(--ctl, 24px\)\);\s*padding: 0/,
    );
  });

  it('is at least 32 px with a mouse and 44 on touch: the primary control size, never a smaller literal', () => {
    const css = read('styles/composer.css');
    expect(css).toMatch(/--h: var\(--ctl-pri, 32px\)/);
    expect(css).not.toMatch(/--h: 28px/);
    expect(css).toMatch(
      /\.send \{\s*min-width: var\(--ctl-pri, 32px\);\s*min-height: var\(--ctl-pri, 32px\)/,
    );
  });
});

describe('the chips look like controls', () => {
  it('a chip has an edge a step firmer than a hairline, and the model, effort and thinking chips a chevron', () => {
    const css = read('styles/composer.css');
    expect(css).toMatch(/--chip-edge: color-mix\(in srgb, var\(--fg-3\) 55%, transparent\)/);
    expect(css).toMatch(/box-shadow: inset 0 0 0 1px var\(--chip-edge\)/);
    for (const file of ['thread/WhoAnswers.tsx', 'thread/EffortChip.tsx', 'thread/ThinkingChip.tsx'])
      expect(read(file), file).toMatch(/className="composer__chev"/);
  });

  it('the chevron goes when the bar is icons only, as Claude Code’s does', () => {
    expect(read('styles/composer.css')).toMatch(/\.cc-pick__chev, \.composer__chev/);
  });
});
