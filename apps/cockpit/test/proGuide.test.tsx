/**
 * The guide is split in two: the free guide says one line about each Pro feature (what it is, how to turn it
 * on), and the private Pro package supplies the rest. This file holds the rule and the merge, with a made-up
 * Pro guide, so a free clone can run it with no Pro on disk.
 *
 *  1. The free guide: a teaser for every Pro feature, nothing else about one, and the guide still builds.
 *  2. The merge: a locked guide is the free guide exactly; an unlocked feature's text takes the teaser's
 *     place; search, the glossary, links, What is new and the tour list include it as if native.
 *  3. The feed: a licence that unlocks a feature mid-session changes the guide with no reload.
 */

import { TooltipProvider } from '@nvx/aperture';
import { PRO_FEATURE_WORDS, PRO_FEATURES, type ProFeature } from '@nvx/contracts/pro';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

vi.mock('../src/lib/api', async (importOriginal) => {
  const real = await importOriginal<typeof import('../src/lib/api')>();
  return { ...real, api: { get: vi.fn(() => Promise.resolve({})), put: vi.fn(() => Promise.resolve()) } };
});

const mocked = vi.hoisted(() => ({
  features: null as string[] | null,
  guide: null as unknown,
  loads: 0,
}));
vi.mock('../src/pro/slot', () => ({
  proUiPresent: true,
  useUnlockedProFeatures: () => mocked.features,
  loadProGuide: async () => {
    mocked.loads++;
    return mocked.guide;
  },
}));

import { ARTICLES, articleById, CHAPTERS, searchHelp, sectionsOf } from '../src/help/articles';
import { GLOSSARY } from '../src/help/glossary';
import { guideVersion, resetProGuide, setProGuide, setUnlocked } from '../src/help/guideState';
import { HelpCentre } from '../src/help/HelpCentre';
import { loadGuide } from '../src/help/lazyGuide';
import { type ProGuide, rowTeaser, TURN_ON, teaser, teaserOpen } from '../src/help/proGuide';
import { useProGuideFeed } from '../src/help/proGuideFeed';
import { TOURS } from '../src/help/tours';
import { featuresOf, LATEST } from '../src/help/whatsNew';
import { useUi } from '../src/state/ui';

beforeAll(async () => {
  HTMLElement.prototype.scrollTo = () => undefined;
  await loadGuide();
});
afterEach(() => {
  cleanup();
  act(() => resetProGuide());
  mocked.features = null;
  mocked.guide = null;
  mocked.loads = 0;
  useUi.setState({ helpOpen: false, helpArticle: null });
});

/** The articles that are a Pro feature's whole topic in the free guide. */
const TOPIC_ARTICLES: Record<string, ProFeature> = {
  beam: 'beam',
  sync: 'sync',
  'context-packs': 'context_packs',
  'flow-lab': 'flow_lab',
};

const bodies = () => ARTICLES.map((a) => ({ id: a.id, body: a.body }));
const chapterOf = (id: string) => articleById(id)?.chapter.id;
const order = () => CHAPTERS.flatMap((c) => c.articles.map((a) => `${c.id}/${a.id}`));

describe('the free guide', () => {
  it('has the teaser of every Pro feature somewhere in the guide, in the contract words', () => {
    for (const f of PRO_FEATURES) {
      const t = teaser(f);
      expect(
        ARTICLES.some((a) => a.body.includes(t)),
        `no teaser for ${f}`,
      ).toBe(true);
      expect(t, f).toContain(PRO_FEATURE_WORDS[f].title);
      expect(t, f).toContain(PRO_FEATURE_WORDS[f].body);
      expect(t, f).toContain(TURN_ON);
      expect(t, f).not.toContain('\u2014');
    }
  });

  it('keeps each teaser on a line of its own: a paragraph, a list item or the body of a section', () => {
    for (const a of ARTICLES)
      for (const f of PRO_FEATURES) {
        const t = teaser(f);
        for (const line of a.body.split('\n').filter((l) => l.includes(t)))
          expect([t, `- ${t}`], `${a.id}: ${f} shares its line with other words`).toContain(line);
      }
  });

  it('holds a Pro feature that has a topic of its own as exactly its teaser', () => {
    for (const [id, feature] of Object.entries(TOPIC_ARTICLES)) {
      const found = articleById(id);
      expect(found, id).not.toBeNull();
      expect(found?.article.body, id).toBe(teaser(feature));
      expect(found?.article.tour, `${id} carries no tour`).toBeUndefined();
      expect(found?.article.title, id).toBe(PRO_FEATURE_WORDS[feature].title);
    }
  });

  it('names Pro only in a teaser, in the Free and Pro article, and in the Edition help', () => {
    const every = [...PRO_FEATURES.map(teaser), rowTeaser('look.themeStudio')];
    const stray: string[] = [];
    for (const c of CHAPTERS.filter((x) => x.id !== 'providers'))
      for (const a of c.articles) {
        if (a.id === 'licence') continue;
        let body = a.body;
        for (const t of every) body = body.split(t).join('');
        if (a.id === 'settings-computer') {
          body = body.replace(
            'In the free edition, the Pro rows show what they are and how to turn them on.',
            '',
          );
          body = body.replace(/### Edition[\s\S]*?(?=\n### )/, '');
        }
        // A maker's own plan names (Gemini Pro, Google AI Pro) are not ours.
        for (const m of body.matchAll(/(.{0,24})\bPro\b/g))
          if (!/(Gemini|AI) $/.test(m[1] ?? '')) stray.push(`${a.id}: ${m[0]}`);
      }
    expect(stray).toEqual([]);
  });

  it('has no glossary word that sends to a Pro topic, and no tour or What is new line for one', () => {
    for (const g of GLOSSARY)
      expect(Object.keys(TOPIC_ARTICLES), `${g.id} explains a Pro topic`).not.toContain(g.article ?? '');
    for (const a of ARTICLES) if (a.id in TOPIC_ARTICLES) expect(a.tour, a.id).toBeUndefined();
    for (const f of featuresOf(LATEST)) expect(TOURS[f.tour], f.id).toBeDefined();
  });

  it('still links to a Pro topic from a free one, and the link lands on the teaser', () => {
    const licence = articleById('licence')?.article;
    expect(licence?.related).toContain('beam');
    expect(articleById('beam')?.article.body).toBe(teaser('beam'));
    // A free article that relates to a Pro topic, and each section of every article is still citeable.
    for (const a of ARTICLES)
      for (const ref of a.related ?? [])
        expect(articleById(ref.split('#')[0] ?? ''), `${a.id} -> ${ref}`).not.toBeNull();
  });

  it('shows the teaser, and nothing more, to a search for the feature', () => {
    const hit = searchHelp('ask several models at once').find((a) => a.id === 'beam');
    expect(hit?.body).toBe(teaser('beam'));
    expect(searchHelp('zq-sentinel-xylophone')).toEqual([]);
  });
});

/** A Pro guide made up for the tests: every part Pro may supply, each carrying the sentinel word. */
const SENTINEL = 'zq-sentinel-xylophone';
const fixture = (): ProGuide => ({
  beam: {
    articles: [
      {
        id: 'beam',
        title: 'Beam',
        summary: 'Ask several models at once and compare.',
        keywords: 'beam',
        tour: 'fixture-beam',
        related: ['licence', 'sync'],
        body: `Beam text ${SENTINEL}.\n\n### Defaults\n\nMore beam text.`,
      },
    ],
    glossary: [
      {
        id: 'fx-word',
        term: 'Fixture word',
        plain: `A made-up word ${SENTINEL}.`,
        article: 'beam',
        after: 'try-out',
      },
    ],
    tours: [
      {
        tour: {
          id: 'fixture-beam',
          title: 'Fixture tour',
          minutes: 1,
          start: { route: '/' },
          steps: [{ title: 'One', body: 'Step one.' }],
        },
        after: 'branching',
      },
    ],
    news: [
      {
        release: '0.2.0',
        group: 'Models and handoffs',
        features: [{ id: 'fx-news', title: 'Fixture news', line: 'A made-up line.', tour: 'fixture-beam' }],
      },
      {
        release: '0.2.0',
        group: 'Pro',
        features: [{ id: 'fx-news-2', title: 'Second fixture', line: 'Another line.', tour: 'fixture-beam' }],
      },
    ],
  },
  sync: { slots: { 'settings-computer': `Sync paragraph ${SENTINEL}-slot.` } },
  team: {},
});

describe('merging Pro into the guide', () => {
  it('leaves the guide exactly as it was while nothing is unlocked, even with Pro text loaded', () => {
    const before = {
      bodies: bodies(),
      order: order(),
      tours: Object.keys(TOURS),
      words: GLOSSARY.map((g) => g.id),
    };
    act(() => setProGuide(fixture()));
    expect({
      bodies: bodies(),
      order: order(),
      tours: Object.keys(TOURS),
      words: GLOSSARY.map((g) => g.id),
    }).toEqual(before);
    expect(searchHelp(SENTINEL)).toEqual([]);
  });

  it('puts a topic of its own in the teaser article’s place, in the same chapter and at the same position', () => {
    const before = order();
    const chapter = chapterOf('beam');
    act(() => {
      setProGuide(fixture());
      setUnlocked(['beam']);
    });
    expect(order()).toEqual(before);
    expect(chapterOf('beam')).toBe(chapter);
    expect(articleById('beam')?.article.body).toContain(SENTINEL);
    expect(articleById('beam')?.article.tour).toBe('fixture-beam');
    // Sections of the merged article can be cited like any other.
    expect(sectionsOf(articleById('beam')?.article.body ?? '').map((s) => s.id)).toEqual(['defaults']);
  });

  it('is found by search, the glossary and the tour list as if it were native', () => {
    act(() => {
      setProGuide(fixture());
      setUnlocked(['beam']);
    });
    expect(searchHelp(SENTINEL).map((a) => a.id)).toContain('beam');
    const at = GLOSSARY.map((g) => g.id);
    expect(at[at.indexOf('try-out') + 1]).toBe('fx-word');
    expect(articleById('glossary')?.article.body).toContain('**Fixture word**');
    const tours = Object.keys(TOURS);
    expect(tours[tours.indexOf('branching') + 1]).toBe('fixture-beam');
    expect(TOURS['fixture-beam']?.steps).toHaveLength(1);
  });

  it('adds What is new features to their group, or to a group of their own, and the page follows', () => {
    act(() => {
      setProGuide(fixture());
      setUnlocked(['beam']);
    });
    const groups = LATEST.groups.map((g) => g.title);
    expect(groups.at(-1)).toBe('Pro');
    const models = LATEST.groups.find((g) => g.title === 'Models and handoffs');
    expect(models?.features.at(-1)?.id).toBe('fx-news');
    const page = articleById('whats-new-0-2-0')?.article.body ?? '';
    expect(page).toContain('**Fixture news.**');
    expect(page).toContain('### Pro');
    act(() => setUnlocked([]));
    expect(LATEST.groups.map((g) => g.title)).not.toContain('Pro');
    expect(articleById('whats-new-0-2-0')?.article.body).not.toContain('Fixture news');
  });

  it('puts a paragraph in the place of the teaser line inside another article, and leaves the rest alone', () => {
    const before = articleById('settings-computer')?.article.body ?? '';
    act(() => {
      setProGuide(fixture());
      setUnlocked(['sync']);
    });
    const after = articleById('settings-computer')?.article.body ?? '';
    expect(after).toBe(before.replace(teaser('sync'), `Sync paragraph ${SENTINEL}-slot.`));
    // The free article for it has no Pro text in this fixture: it shows the line without the key to turn.
    expect(articleById('sync')?.article.body).toBe(teaserOpen('sync'));
    expect(articleById('sync')?.article.body).not.toContain(TURN_ON);
  });

  it('shows a feature Pro has no text for yet as its plain line, with nothing to turn on', () => {
    act(() => {
      setProGuide(fixture());
      setUnlocked(['team', 'steer']);
    });
    const body = articleById('settings-computer')?.article.body ?? '';
    expect(body).toContain(teaserOpen('team'));
    expect(body).not.toContain(teaser('team'));
    expect(articleById('composer')?.article.body).toContain(teaserOpen('steer'));
    // Another feature stays a teaser.
    expect(articleById('composer')?.article.body).toContain(teaser('attachment_pages'));
  });

  it('goes back to the free guide the moment a feature locks', () => {
    const before = {
      bodies: bodies(),
      order: order(),
      tours: Object.keys(TOURS),
      words: GLOSSARY.map((g) => g.id),
    };
    act(() => {
      setProGuide(fixture());
      setUnlocked(['beam', 'sync']);
    });
    expect(searchHelp(SENTINEL).length).toBeGreaterThan(0);
    act(() => setUnlocked([]));
    expect({
      bodies: bodies(),
      order: order(),
      tours: Object.keys(TOURS),
      words: GLOSSARY.map((g) => g.id),
    }).toEqual(before);
    expect(searchHelp(SENTINEL)).toEqual([]);
  });

  it('gives the same guide whatever order features unlocked in', () => {
    act(() => {
      setProGuide(fixture());
      setUnlocked(['sync', 'beam']);
    });
    const a = bodies();
    act(() => setUnlocked(['beam', 'sync']));
    expect(bodies()).toEqual(a);
  });

  it('changes the version the views listen to, once for each change and not for none', () => {
    const v = guideVersion();
    act(() => setProGuide(fixture()));
    expect(guideVersion()).toBe(v + 1);
    act(() => setUnlocked(['beam']));
    expect(guideVersion()).toBe(v + 2);
    act(() => setUnlocked(['beam']));
    expect(guideVersion()).toBe(v + 2);
  });

  it('keeps every link in the merged guide pointing somewhere', () => {
    act(() => {
      setProGuide(fixture());
      setUnlocked(['beam', 'sync']);
    });
    for (const a of ARTICLES)
      for (const ref of a.related ?? [])
        expect(articleById(ref.split('#')[0] ?? ''), `${a.id} -> ${ref}`).not.toBeNull();
    for (const g of GLOSSARY) if (g.article) expect(articleById(g.article), g.id).not.toBeNull();
  });
});

function Probe() {
  useProGuideFeed();
  return null;
}
const mount = () => {
  const client = new QueryClient();
  // A new element each time, so React draws the probe again and it reads the licence as it is now.
  const tree = () => (
    <QueryClientProvider client={client}>
      <Probe />
    </QueryClientProvider>
  );
  const view = render(tree());
  return { again: () => view.rerender(tree()) };
};

describe('feeding the guide from the licence', () => {
  it('merges when a feature unlocks in the open window, and takes it out again when it lapses', async () => {
    mocked.guide = fixture();
    mocked.features = [];
    const m = mount();
    expect(mocked.loads).toBe(0);
    expect(articleById('beam')?.article.body).toBe(teaser('beam'));

    mocked.features = ['beam'];
    m.again();
    await waitFor(() => expect(articleById('beam')?.article.body).toContain(SENTINEL));
    expect(mocked.loads).toBe(1);

    mocked.features = [];
    m.again();
    await waitFor(() => expect(articleById('beam')?.article.body).toBe(teaser('beam')));
    // Pro's text is kept, so a second unlock does not ask for it again.
    mocked.features = ['beam'];
    m.again();
    await waitFor(() => expect(articleById('beam')?.article.body).toContain(SENTINEL));
    expect(mocked.loads).toBe(1);
  });

  it('does nothing while the licence is unknown, and asks Pro for nothing when nothing is unlocked', () => {
    mocked.guide = fixture();
    mocked.features = null;
    mount();
    expect(mocked.loads).toBe(0);
    expect(articleById('beam')?.article.body).toBe(teaser('beam'));
  });

  it('does not unlock for a build with no Pro text: the guide stays the free guide', async () => {
    mocked.guide = null;
    mocked.features = ['beam'];
    mount();
    await waitFor(() => expect(mocked.loads).toBe(1));
    expect(articleById('beam')?.article.body).not.toContain(SENTINEL);
  });
});

describe('the open guide', () => {
  it('lists a Pro topic and tour the moment they are merged, and the teaser again when they lapse', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <TooltipProvider>
          <HelpCentre />
        </TooltipProvider>
      </QueryClientProvider>,
    );
    act(() => useUi.getState().setHelp(true, null));
    const contents = await screen.findByText('Tours');
    const list = contents.closest('.help__contents') as HTMLElement;
    expect(within(list).queryByText('Fixture tour')).toBeNull();
    expect(within(list).getByText(PRO_FEATURE_WORDS.beam.title)).toBeTruthy();

    act(() => {
      setProGuide(fixture());
      setUnlocked(['beam']);
    });
    expect(await within(list).findByText('Fixture tour')).toBeTruthy();
    expect(within(list).getByText('Beam')).toBeTruthy();
    expect(within(list).queryByText(PRO_FEATURE_WORDS.beam.title)).toBeNull();

    act(() => setUnlocked([]));
    await waitFor(() => expect(within(list).queryByText('Fixture tour')).toBeNull());
    expect(within(list).getByText(PRO_FEATURE_WORDS.beam.title)).toBeTruthy();
  });
});
