/**
 * ------------------------------------------------------------------
 *  Title    |  Stories: the recent-items switcher and the keymap picker
 *  Ref      |  KB1 · LI1 (docs/testing.md, States gallery)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  The two screens KB1 adds: the Ctrl+Tab switcher with
 *           |  its preview (a long list, a long title, nothing recent)
 *           |  and the keymap picker above Settings → Accessibility
 *           |  and keyboard, at every width in both worlds.
 *  How      |  The switcher is a window-wide overlay, so it is a
 *           |  stage. The picker sits in a tile.
 * ------------------------------------------------------------------
 */

import { quietCore } from '../../testbed/gallery/core';
import { defineStories, na } from '../../testbed/gallery/define';
import type { StoryCtx } from '../../testbed/gallery/types';
import { keys as dataKeys } from '../lib/data';
import { KeymapTools } from '../routes/settings/KeymapTools';
import { writeRecent } from './places';
import { Switcher } from './Switcher';
import { useSwitcher } from './switcherState';

const thread = (c: StoryCtx, i: number) => ({
  id: `thr_${i}`,
  title: i === 2 && c.hard ? c.str.title : `Thread ${i}`,
  notebookId: i % 2 ? 'nbk_1' : null,
  updatedAt: c.ago(i * 3_600_000),
  branches: 1,
});

function switcher(c: StoryCtx, places: number) {
  quietCore(c);
  const threads = Array.from({ length: places }, (_, i) => thread(c, i + 1));
  c.query(dataKeys.threads, { pages: [{ items: threads, next: null }], pageParams: [null] });
  // The preview reads the thread the way opening it does: from the cache the story fills.
  for (const t of threads)
    c.query(dataKeys.thread(t.id), {
      id: t.id,
      title: t.title,
      notebookId: t.notebookId,
      messages: [
        {
          id: `${t.id}_q`,
          parentId: null,
          role: 'user',
          blocks: [],
          modelId: null,
          createdAt: c.ago(60_000),
          parts: [
            { type: 'text', text: c.hard ? c.str.sentence : 'Which battery chemistry should we pick?' },
          ],
        },
        {
          id: `${t.id}_a`,
          parentId: `${t.id}_q`,
          role: 'assistant',
          blocks: [],
          modelId: null,
          createdAt: c.ago(30_000),
          status: 'complete',
          parts: [
            { type: 'text', text: c.hard ? c.str.paragraph : 'Sodium-ion is cheaper; LFP lasts longer.' },
          ],
        },
      ],
    });
  c.query(dataKeys.notebooks, [
    {
      id: 'nbk_1',
      title: c.hard ? c.str.title : 'Battery storage',
      sources: 4,
      threads: 3,
      updatedAt: c.ago(60_000),
      description: c.hard ? c.str.paragraph : 'Quotes and datasheets for the board paper.',
    },
  ]);
  writeRecent([
    ...threads.map((t) => ({ kind: 'thread' as const, id: t.id })),
    ...(places ? [{ kind: 'notebook' as const, id: 'nbk_1' }] : []),
  ]);
  useSwitcher.setState({ open: true, hold: 'mod', released: false });
  return <Switcher />;
}

export default defineStories({
  id: 'keys.switcher',
  title: 'Switcher and keymap',
  minTile: [320, 200],
  maturity: 'draft',
  meta: { layer: 5, intent: 'read', attention: 'medium' },
  states: {
    loading: na('The switcher reads the recent list from this browser and the lists the sidebar holds.'),
    empty: {
      render: (c) => switcher(c, 0),
      stage: { fill: true },
    },
    error: na(
      'Nothing here can fail: a thread that cannot be read shows "Loading the thread" in the preview.',
    ),
    partial: na('The list is whole or absent.'),
    cancelled: na('Escape closes it and nothing else changes.'),
    offline: na('It works from what is already loaded.'),
    private: na('A private notebook shows its title here as the sidebar does; nothing leaves the window.'),
    noKey: na('Switching places does not use a provider key.'),
    overBudget: na('Switching places does not spend.'),
    modelUnavailable: na('Switching places does not call a model.'),

    recent: {
      render: (c) => switcher(c, c.hard ? 8 : 4),
      stage: { fill: true },
    },
    keymap: (c) => {
      quietCore(c);
      return (
        <div className="st-shortcuts" style={{ padding: 8 }}>
          <KeymapTools />
        </div>
      );
    },
  },
});
