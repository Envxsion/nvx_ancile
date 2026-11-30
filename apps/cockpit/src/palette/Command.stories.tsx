/**
 * ------------------------------------------------------------------
 *  Title    |  Stories: the command palette
 *  Ref      |  LI1 · docs/testing.md (States gallery)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  The palette Ctrl+K opens (Palette.tsx): with nothing
 *           |  typed, with a search that finds nothing, with a search
 *           |  still on its way, and with a workspace of two hundred
 *           |  threads whose titles do not break. It is a dialog and
 *           |  a layer: it may never run off the window or be covered.
 *  How      |  A stage. The palette is opened the way the shell opens
 *           |  it (the UI store), and typing is real input.
 * ------------------------------------------------------------------
 */

import { defineStories, na, never } from '../../testbed/gallery/define';
import type { Step, StoryCtx } from '../../testbed/gallery/types';
import { models as demoModels, notebooks as demoNotebooks } from '../fixtures/demo';
import { keys } from '../lib/data';
import type { ThreadSummary } from '../lib/types';
import { useUi } from '../state/ui';
import { keystoneCore } from './Keystone.stories';
import { Palette } from './Palette';

function palette(c: StoryCtx, threads: ThreadSummary[] = []) {
  // K2a: the palette is Keystone now, and asks Core for more; every call is answered.
  keystoneCore(c);
  useUi.setState({ demo: false });
  c.query(keys.models, demoModels);
  c.query(keys.notebooks, demoNotebooks);
  c.query(keys.threads, { pages: [{ items: threads, next: null }], pageParams: [null] });
  useUi.getState().openPalette();
  return <Palette />;
}

const many = (c: StoryCtx): ThreadSummary[] =>
  c.list({ normal: 8, hard: 200 }, (i) => ({
    id: `thr_${i}`,
    title: i % 7 === 0 ? c.str.title : i % 11 === 0 ? c.str.unbroken : `Thread number ${i + 1}`,
    notebookId: demoNotebooks[i % demoNotebooks.length]?.id ?? null,
    updatedAt: c.ago(i * 3_600_000),
    branches: 1,
  }));

const type = (text: string): Step[] => [{ do: 'type', target: 'input', text, page: true }];
const stage = { fill: true, at: ['centre', 'tl', 'br'] } as const;

export default defineStories({
  id: 'palette.command',
  title: 'Command palette',
  minTile: [360, 320],
  maturity: 'draft',
  meta: { layer: 4, intent: 'write', attention: 'medium' },
  states: {
    loading: {
      render: (c) => {
        const node = palette(c, many(c));
        c.api('GET', '/threads/search', never);
        return node;
      },
      play: type('depot'),
      stage,
    },
    empty: { render: (c) => palette(c), play: type('zzzzqx'), stage },
    error: na(
      'A search that fails says so in the results; the palette itself cannot fail (see empty for no results).',
    ),
    partial: { render: (c) => palette(c, many(c)), play: type('thread'), stage },
    cancelled: na('Escape closes the palette and changes nothing.'),
    offline: na(
      'The palette lists what the Cockpit already has; message search is the only part that asks Core.',
    ),
    private: na('The palette holds titles; what leaves the machine is the same as anywhere else.'),
    noKey: na('The palette does not use a provider key.'),
    overBudget: na('The palette does not spend anything.'),
    modelUnavailable: na(
      'The palette lists only models that can answer (engines.model-chip shows why others cannot).',
    ),

    recent: { render: (c) => palette(c, many(c)), stage },
  },
});
