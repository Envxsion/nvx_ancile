/**
 * ------------------------------------------------------------------
 *  Title    |  What is new: one collection a release
 *  Ref      |  H5a (spec H5a) · ROADMAP H5
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Say, once per release, what the main new features are:
 *           |  one line each, and a "Show me" that starts the tour of
 *           |  that feature on the real screen. The page stays in the
 *           |  guide, so it is there to find after the update too.
 *  How      |  A release is data: groups of features, each naming the
 *           |  tour that shows it. The guide page is made from it
 *           |  (releaseArticle), so search, citations and the page can
 *           |  not drift apart; HelpCentre draws the page's rows with
 *           |  their buttons (WhatsNewPage.tsx); the offer
 *           |  (WhatsNewOffer.tsx) points at the latest. A new release
 *           |  goes at the top of RELEASES. test/whatsNew.test.tsx and
 *           |  test/tourCheck.test.ts fail when a feature listed here
 *           |  has no tour, or a tour's target is not on its screen.
 *  Note     |  No hype, sentence case, British spelling, no em dashes.
 * ------------------------------------------------------------------
 */

import type { Article, Chapter } from './articles';

export interface NewsFeature {
  id: string;
  /** What to call it: a few words. */
  title: string;
  /** What it is, in one line that ends with a full stop. */
  line: string;
  /** The tour that shows it (help/tours.ts). */
  tour: string;
}

export interface NewsGroup {
  title: string;
  features: NewsFeature[];
}

export interface Release {
  /** The version, as the About page names it. */
  id: string;
  /** The guide page's id. */
  article: string;
  lead: string;
  groups: NewsGroup[];
}

const slug = (id: string) => id.replace(/\./g, '-');

export const RELEASES: Release[] = [
  {
    id: '0.2.0',
    article: `whats-new-${slug('0.2.0')}`,
    lead: 'NVX Ancile 0.2.0 adds cards a model can show, windows, notes kept as files, repositories beside your work, code intelligence for agents and more. Each line has a Show me button that walks through the feature on the real screen, in a minute or two.',
    groups: [
      {
        title: 'Notes and prompts',
        features: [
          {
            id: 'notes',
            title: 'Notes as files',
            line: 'Every note is a file in git. Agents suggest changes, you review them, and notes can answer questions.',
            tour: 'notes-files',
          },
          {
            id: 'prompts',
            title: 'Prompts and personas',
            line: 'Save prompts with blanks, and personas of prompt, model and tools, for a workspace or a notebook.',
            tour: 'prompts-personas',
          },
        ],
      },
      {
        title: 'Code and repositories',
        features: [
          {
            id: 'repos',
            title: 'Repositories',
            line: 'Sync, a merge preview, the branch tree and side-by-side conflicts, beside your work.',
            tour: 'repo-workspace',
          },
          {
            id: 'code',
            title: 'Code intelligence',
            line: 'Language servers and ast-grep let an agent find one function instead of reading whole files.',
            tour: 'code-intelligence',
          },
          {
            id: 'lab',
            title: 'The lab box',
            line: 'Plan and Build, @file, !command and command files in a coding thread.',
            tour: 'lab-composer',
          },
        ],
      },
      {
        title: 'Keystone and answers',
        features: [
          {
            id: 'keystone',
            title: 'Keystone answers and chains',
            line: 'Ask in the plain box, chain steps with ›, and see who decides each before it runs.',
            tour: 'keystone-answers',
          },
          {
            id: 'cards',
            title: 'Cards in an answer',
            line: 'A form, a chart of your own usage, a plan or a schedule, drawn as a card you can act on.',
            tour: 'surfaces',
          },
          {
            id: 'diagrams',
            title: 'Diagrams',
            line: 'A checked diagram drawn in an answer, with zoom, folding and saving.',
            tour: 'diagrams',
          },
          {
            id: 'context',
            title: 'What went into an answer',
            line: 'How the context was packed, what was left out and why, in the Why panel.',
            tour: 'why-context',
          },
        ],
      },
      {
        title: 'Workspace',
        features: [
          {
            id: 'panes',
            title: 'Windows and the agents board',
            line: 'Float a pane as a window, get a closed pane back, and see what every agent is doing.',
            tour: 'panes',
          },
        ],
      },
      {
        title: 'Models and handoffs',
        features: [
          {
            id: 'free',
            title: 'Free models',
            line: 'What is free right now and on what terms, used only when it is safe.',
            tour: 'free-models',
          },
          {
            id: 'handoff',
            title: 'Handoff packs',
            line: 'A short note of where the work stands, to start a new thread or Claude Code from.',
            tour: 'handoff-packs',
          },
        ],
      },
    ],
  },
];

/** The newest release: the one the offer points at. */
export const LATEST = RELEASES[0] as Release;

export const featuresOf = (r: Release): NewsFeature[] => r.groups.flatMap((g) => g.features);

export const releaseById = (id: string): Release | undefined => RELEASES.find((r) => r.id === id);

/**
 * The features of a release (by id) that a Show me could not start properly: the tour is not there, has no
 * steps, or is the tour of a feature listed before it (a button would not say which feature it showed).
 * test/tourCheck.test.ts fails the build on any.
 */
export function missingTours(
  r: Release,
  tours: Readonly<Record<string, { steps: readonly unknown[] }>>,
): string[] {
  const used = new Set<string>();
  const out: string[] = [];
  for (const f of featuresOf(r)) {
    const t = tours[f.tour];
    if (!t || t.steps.length === 0 || used.has(f.tour)) out.push(f.id);
    used.add(f.tour);
  }
  return out;
}

/**
 * The guide page for a release. Its body is made from the data, so a section's anchor, a search hit and the
 * rows the page draws are one list. `release` tells the Help centre to draw the rows with their buttons.
 */
export function releaseArticle(r: Release): Article {
  const body = [
    r.lead,
    ...r.groups.map(
      (g) => `### ${g.title}\n\n${g.features.map((f) => `- **${f.title}.** ${f.line}`).join('\n')}`,
    ),
  ].join('\n\n');
  return {
    id: r.article,
    title: `What is new in ${r.id}`,
    summary: `${featuresOf(r).length} things to try, each with a short tour on the real screen.`,
    keywords: `new changes release ${r.id} update show me tour ${featuresOf(r)
      .map((f) => f.title)
      .join(' ')
      .toLowerCase()}`,
    related: ['whats-new', 'first-thread', 'palette'],
    body,
    release: r.id,
  };
}

/** Getting started with a page for each release, newest first, right after the 0.1.1 page. */
export function withReleases(chapter: Chapter): Chapter {
  if (chapter.id !== 'start') return chapter;
  const pages = RELEASES.map(releaseArticle).filter((a) => !chapter.articles.some((x) => x.id === a.id));
  const at = chapter.articles.findIndex((a) => a.id === 'whats-new');
  const articles = [...chapter.articles];
  articles.splice(at < 0 ? articles.length : at + 1, 0, ...pages);
  return { ...chapter, articles };
}
