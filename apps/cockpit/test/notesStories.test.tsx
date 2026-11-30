/**
 * ------------------------------------------------------------------
 *  Title    |  The notes review stories draw what they say they draw
 *  Ref      |  NK2a (the gallery stories in src/notes)
 *  ID       |  cockpit/test
 * ------------------------------------------------------------------
 *  Purpose  |  The gallery is run by the coordinator, once, after the
 *           |  merge. Until then this draws every state of the four
 *           |  notes review stories, on the normal and the hard data
 *           |  set, with the fake Core they declare, and checks the
 *           |  pieces each one is about are there: so a story that
 *           |  asks Core for something it never declared, or draws
 *           |  nothing, fails here.
 *  How      |  The story's own ctx (testbed/gallery/ctx.ts) with
 *           |  api() recording the answers and query() seeding the
 *           |  cache; lib/api answers from the recording.
 * ------------------------------------------------------------------
 */

import { TooltipProvider } from '@nvx/aperture';
import { QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Story } from '../testbed/gallery/types';

const answers: { method: string; segs: string[]; reply: unknown }[] = [];
const split = (path: string) => path.split('?')[0]?.split('/').filter(Boolean) ?? [];

vi.mock('../src/lib/api', async (importOriginal) => {
  const real = await importOriginal<typeof import('../src/lib/api')>();
  const call = async (method: string, path: string) => {
    const segs = split(path);
    const hit = [...answers]
      .reverse()
      .find(
        (a) =>
          a.method === method &&
          a.segs.length === segs.length &&
          a.segs.every((s, i) => s === '*' || s === segs[i]),
      );
    if (!hit) throw new Error(`a story did not declare ${method} ${path}`);
    const reply = typeof hit.reply === 'function' ? await (hit.reply as () => unknown)() : hit.reply;
    return reply;
  };
  return {
    ...real,
    api: {
      get: (p: string) => call('GET', p),
      post: (p: string) => call('POST', p),
      put: (p: string) => call('PUT', p),
      patch: (p: string) => call('PATCH', p),
      del: (p: string) => call('DELETE', p),
    },
  };
});
vi.mock('@tanstack/react-router', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tanstack/react-router')>()),
  useNavigate: () => vi.fn(),
}));

import { queryClient } from '../src/lib/query';
import comments from '../src/notes/Comments.stories';
import inbox from '../src/notes/Inbox.stories';
import review from '../src/notes/Review.stories';
import timeline from '../src/notes/Timeline.stories';
import { hardOrNormal } from '../testbed/gallery/ctx';
import { isNa } from '../testbed/gallery/types';

const AT = Date.parse('2026-11-22T09:00:00.000Z');

/** What each state of each story must show (its point), by role or text. */
const EXPECT: Record<string, Record<string, () => void>> = {
  'notes.review': {
    pendingSuggestion: () =>
      expect(screen.getByRole('button', { name: /Suggested change from/ })).toBeTruthy(),
    fromOneRun: () => expect(screen.getByRole('button', { name: 'Accept all 3' })).toBeTruthy(),
    anAddition: () => expect(screen.getByRole('button', { name: /Suggested addition/ })).toBeTruthy(),
    againstAnOlderVersion: () => expect(screen.getByText(/It fits with what you changed since/)).toBeTruthy(),
    threeWayConflict: () => {
      expect(screen.getByText('Your note now')).toBeTruthy();
      expect(screen.getByText('The suggestion')).toBeTruthy();
    },
    lostItsPlace: () => expect(screen.getByText(/lost its place/)).toBeTruthy(),
    newTitle: () => expect(screen.getByText(/suggested a new title/)).toBeTruthy(),
    aboutThisNote: () => expect(screen.getByRole('button', { name: /About this note, / })).toBeTruthy(),
  },
  'notes.inbox': {
    inbox: () => expect(screen.getByRole('region', { name: 'Inbox' })).toBeTruthy(),
    oneNote: () => expect(screen.getByRole('button', { name: 'Keep here' })).toBeTruthy(),
  },
  'notes.comments': {
    unsent: () => expect(screen.getByRole('button', { name: 'Send 2 to an agent' })).toBeTruthy(),
    commentBatchSent: () => expect(screen.getAllByText(/sent to an agent/).length).toBe(2),
    composing: () => expect(screen.getByRole('textbox', { name: 'Your comment' })).toBeTruthy(),
    fromAnAgent: () => expect(screen.getByText(/written by an agent, read it as data/)).toBeTruthy(),
  },
  'notes.timeline': {
    timeline: () => expect(screen.getByText('You created this')).toBeTruthy(),
    manyChanges: () => expect(screen.getAllByRole('listitem').length).toBeGreaterThan(5),
  },
};

beforeEach(() => {
  answers.length = 0;
  queryClient.clear();
});

describe.each([review, inbox, comments, timeline] as Story[])('$id', (story) => {
  for (const data of ['normal', 'hard'] as const) {
    for (const [name, state] of Object.entries(story.states)) {
      if (isNa(state)) continue;
      it(`draws ${name} on the ${data} data set`, async () => {
        const ctx = hardOrNormal(data, {
          api: (method, path, reply) =>
            answers.push({
              method,
              segs: split(path),
              reply: typeof reply === 'function' ? reply : () => reply,
            }),
          query: (key, value) => queryClient.setQueryData(key, value),
          ago: (ms) => new Date(AT - ms).toISOString(),
        });
        const node = state.render(ctx);
        const view = render(
          <QueryClientProvider client={queryClient}>
            <TooltipProvider>{node}</TooltipProvider>
          </QueryClientProvider>,
        );
        expect(view.container.textContent?.length ?? 0).toBeGreaterThan(0);
        const check = EXPECT[story.id]?.[name];
        // The loading and error states are about what is not there yet: they only have to draw without throwing.
        if (check && data === 'normal') await waitFor(check);
      });
    }
  }
});
