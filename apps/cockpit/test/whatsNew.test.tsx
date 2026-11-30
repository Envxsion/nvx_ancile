/**
 * H5a: What is new in 0.2.0. One collection page in the guide lists each main feature in a line with
 * "Show me", which starts its tour. The page is in the guide's Getting started chapter after the 0.1.1 page,
 * so it is reachable from the guide, search and the palette afterwards. Through the real Help centre.
 */
import { TooltipProvider } from '@nvx/aperture';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../src/lib/api', async (importOriginal) => {
  const real = await importOriginal<typeof import('../src/lib/api')>();
  return { ...real, api: { get: vi.fn(() => Promise.resolve({})), put: vi.fn(() => Promise.resolve()) } };
});

import { ARTICLES, articleById, CHAPTERS, searchHelp, sectionsOf } from '../src/help/articles';
import { HelpCentre } from '../src/help/HelpCentre';
import { loadGuide } from '../src/help/lazyGuide';
import { cancelHelp, useHelp } from '../src/help/store';
import { TOURS } from '../src/help/tours';
import { featuresOf, LATEST, RELEASES } from '../src/help/whatsNew';
import { useUi } from '../src/state/ui';

beforeAll(async () => {
  // jsdom has no scrollTo on an element; the guide scrolls its page to the top when one opens.
  HTMLElement.prototype.scrollTo = () => undefined;
  await loadGuide();
});
beforeEach(() => {
  useHelp.getState().resetHelp();
  cancelHelp();
  useUi.setState({ helpOpen: false, helpArticle: null });
});
afterEach(() => {
  cleanup();
  act(() => useHelp.setState({ tour: null }));
  cancelHelp();
});

const ID = 'whats-new-0-2-0';

describe('the 0.2.0 collection', () => {
  it('is the latest release, and lists the twelve main features, each with a tour that exists', () => {
    expect(LATEST).toBe(RELEASES[0]);
    expect(LATEST?.id).toBe('0.2.0');
    const features = featuresOf(LATEST);
    expect(features.map((f) => f.tour).sort()).toEqual(
      [
        'code-intelligence',
        'diagrams',
        'free-models',
        'handoff-packs',
        'keystone-answers',
        'lab-composer',
        'notes-files',
        'panes',
        'prompts-personas',
        'repo-workspace',
        'surfaces',
        'why-context',
      ].sort(),
    );
    for (const f of features) {
      expect(TOURS[f.tour], `${f.id} names tour ${f.tour}`).toBeDefined();
      expect(f.title.length, f.id).toBeLessThan(40);
      expect(f.line.length, `${f.id}: one line`).toBeLessThan(120);
      expect(`${f.title} ${f.line}`, f.id).not.toContain('\u2014');
      expect(f.line.endsWith('.'), `${f.id}: ends with a full stop`).toBe(true);
    }
  });

  it('has one id for each feature, and one feature for each tour', () => {
    const features = featuresOf(LATEST);
    expect(new Set(features.map((f) => f.id)).size).toBe(features.length);
    expect(new Set(features.map((f) => f.tour)).size).toBe(features.length);
  });
});

describe('the page in the guide', () => {
  it('sits in Getting started, right after the 0.1.1 page, with the shape every article has', () => {
    const found = articleById(ID);
    expect(found, 'the guide has no What is new in 0.2.0 page').not.toBeNull();
    expect(found?.chapter.id).toBe('start');
    const ids = found?.chapter.articles.map((a) => a.id) ?? [];
    expect(ids.indexOf(ID)).toBe(ids.indexOf('whats-new') + 1);
    expect(found?.article.title).toBe('What is new in 0.2.0');
    expect(found?.article.summary.endsWith('.')).toBe(true);
    expect(found?.article.summary.length).toBeLessThan(140);
    expect((found?.article.related ?? []).length).toBeGreaterThan(0);
    expect(ARTICLES.filter((a) => a.id === ID)).toHaveLength(1);
    expect(CHAPTERS.map((c) => c.id)).toContain('providers');
  });

  it('names every feature in its sections, so search and a citation find them', () => {
    const body = articleById(ID)?.article.body ?? '';
    for (const f of featuresOf(LATEST)) expect(body, f.id).toContain(f.title);
    expect(sectionsOf(body).length).toBeGreaterThanOrEqual(2);
    expect(searchHelp('what is new 0.2.0').some((a) => a.id === ID)).toBe(true);
    expect(searchHelp('handoff packs').some((a) => a.id === ID)).toBe(true);
  });
});

function openGuideAt(article: string | null) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <TooltipProvider>
        <HelpCentre />
      </TooltipProvider>
    </QueryClientProvider>,
  );
  act(() => useUi.getState().setHelp(true, article));
}

describe('Show me', () => {
  it('lists each feature with a button, and the button starts its tour and closes the guide', async () => {
    openGuideAt(ID);
    const page = await screen.findByRole('article');
    const buttons = within(page).getAllByRole('button', { name: /^Show me/ });
    expect(buttons).toHaveLength(featuresOf(LATEST).length);

    const first = featuresOf(LATEST)[0];
    const row = within(page)
      .getByText(first?.title ?? '')
      .closest('li');
    expect(row, 'a feature is a row').not.toBeNull();
    fireEvent.click(within(row as HTMLElement).getByRole('button', { name: /^Show me/ }));
    expect(useHelp.getState().tour).toEqual({ id: first?.tour, step: 0 });
    expect(useUi.getState().helpOpen).toBe(false);
  });

  it('starts the tour of the row pressed, whichever it is', async () => {
    openGuideAt(ID);
    const page = await screen.findByRole('article');
    const last = featuresOf(LATEST).at(-1);
    const row = within(page)
      .getByText(last?.title ?? '')
      .closest('li');
    fireEvent.click(within(row as HTMLElement).getByRole('button', { name: /^Show me/ }));
    expect(useHelp.getState().tour?.id).toBe(last?.tour);
  });

  it("keeps the guide's tour list short: the tours of this release are folded under one line", async () => {
    openGuideAt(null);
    const folded = (await screen.findByText(/New in 0\.2\.0: 12 tours/)).closest('details');
    expect(folded, 'a folded group').not.toBeNull();
    const inside = within(folded as HTMLElement)
      .getAllByRole('button')
      .map((b) => b.textContent ?? '');
    expect(inside).toHaveLength(12);
    // The ones from before are still listed in the open, beside Continue.
    const all = screen.getAllByRole('button').filter((b) => /steps?, about/.test(b.textContent ?? ''));
    expect(all.length).toBe(Object.keys(TOURS).length);
    expect(all.filter((b) => !folded?.contains(b)).length).toBe(Object.keys(TOURS).length - 12);
  });

  it('is reachable from the guide afterwards: the contents list it', async () => {
    openGuideAt(null);
    const link = await screen.findByRole('button', { name: /What is new in 0\.2\.0/ });
    fireEvent.click(link);
    await waitFor(() => expect(screen.getByRole('article')).toHaveTextContent('Show me'));
  });
});
