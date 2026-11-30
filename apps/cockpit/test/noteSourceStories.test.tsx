/**
 * ------------------------------------------------------------------
 *  Title    |  The NK2b stories draw what they say they draw
 *  Ref      |  NK2b (src/notes/Source.stories.tsx, src/keystone/NoteActions.stories.tsx)
 *  ID       |  cockpit/test
 * ------------------------------------------------------------------
 *  Purpose  |  Every drawn state of the two stories, on the normal
 *           |  and the hard data set, with the fake Core each
 *           |  declares; the pieces each one is about are there.
 *  How      |  As notesStories.test.tsx: the story's own ctx with
 *           |  api() recording the answers and query() seeding the
 *           |  cache. The gallery itself is the coordinator's run.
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
    return typeof hit.reply === 'function' ? await (hit.reply as () => unknown)() : hit.reply;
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

import noteActions from '../src/keystone/NoteActions.stories';
import { queryClient } from '../src/lib/query';
import source from '../src/notes/Source.stories';
import { hardOrNormal } from '../testbed/gallery/ctx';
import { isNa } from '../testbed/gallery/types';

const AT = Date.parse('2026-11-22T09:00:00.000Z');

/** What each state of each story must show (its point), by role or text. */
const EXPECT: Record<string, Record<string, () => void>> = {
  'notes.source': {
    citedParagraph: () => expect(screen.getByRole('button', { name: /Source 1: / })).toBeTruthy(),
    sourceOwn: () => {
      expect(screen.getByRole('radio', { name: 'This notebook' })).toBeChecked();
      expect(screen.getByText(/Answers in this notebook can read your notes/)).toBeTruthy();
    },
    sourceLinked: () => expect(screen.getByRole('radio', { name: 'And linked ones' })).toBeChecked(),
    sourceOff: () => expect(screen.getByRole('radio', { name: 'Off' })).toBeChecked(),
  },
  'keystone.notes': {
    capture: () => expect(screen.getByText(/Capture “/)).toBeTruthy(),
    captureNoNotebook: () => expect(screen.getByText('Open a notebook first, then capture')).toBeTruthy(),
    addToNote: () => expect(screen.getByText(/to “Pack ideas”/)).toBeTruthy(),
    findInNotes: () => expect(screen.getByText(/Research/)).toBeTruthy(),
    askAboutNote: () => {
      expect(screen.getByText(/read only this note/)).toBeTruthy();
      expect(screen.getAllByRole('button', { name: /Source \d: Pack ideas, ¶/ }).length).toBeGreaterThan(0);
    },
    askAboutNoteStreaming: () => expect(screen.getByText(/Serve it when the gauge reads 9/)).toBeTruthy(),
    askAboutPrivateNote: () => expect(screen.getByText(/needs a model on this computer/)).toBeTruthy(),
  },
};

beforeEach(() => {
  answers.length = 0;
  queryClient.clear();
});

describe.each([source, noteActions] as Story[])('$id', (story) => {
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
        const view = render(
          <QueryClientProvider client={queryClient}>
            <TooltipProvider>{state.render(ctx)}</TooltipProvider>
          </QueryClientProvider>,
        );
        expect(view.container.textContent?.length ?? 0).toBeGreaterThan(0);
        const check = EXPECT[story.id]?.[name];
        if (check && data === 'normal') await waitFor(check);
      });
    }
  }
});
