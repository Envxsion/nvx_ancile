/**
 * ------------------------------------------------------------------
 *  Title    |  Stories: the composer
 *  Ref      |  LI1 · docs/testing.md (States gallery)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Where you write (Composer.tsx): empty, with a draft
 *           |  that runs to twelve lines and one unbroken token, with
 *           |  the slash menu and the @ menu open at every corner of
 *           |  the window (the @ menu once ran off the screen), an
 *           |  answer being written, a message waiting behind it, a
 *           |  Claude Code thread that cannot carry on, a model that
 *           |  did not load.
 *  How      |  Tile states draw the composer in its container. The two
 *           |  menus are stages, opened by typing with real input. The
 *           |  draft is put where the composer's own autosave keeps it
 *           |  (draftKey), so the composer starts with that text.
 * ------------------------------------------------------------------
 */

import { coreDown, quietCore } from '../../testbed/gallery/core';
import { defineStories, na } from '../../testbed/gallery/define';
import type { Step, StoryCtx } from '../../testbed/gallery/types';
import { composer as composerContract } from '../contracts/composer';
import { models as demoModels, notebooks as demoNotebooks, sources as demoSources } from '../fixtures/demo';
import { useConnection } from '../lib/connection';
import { keys } from '../lib/data';
import { useUi } from '../state/ui';
import { Composer, draftKey } from './Composer';

const THREAD = 'thr_gallery';
const NOTEBOOK = demoNotebooks[0]?.id ?? 'nbk_gallery';

function seed(c: StoryCtx, o: { models?: boolean; draft?: string; sources?: boolean } = {}) {
  quietCore(c);
  useUi.setState({ demo: false });
  useConnection.setState({ everOnline: true, status: 'online', since: null });
  c.query(keys.models, o.models === false ? [] : demoModels);
  c.query(keys.notebooks, demoNotebooks);
  c.query(keys.sources(NOTEBOOK), o.sources === false ? [] : demoSources);
  c.api('GET', '/flows', { items: [] });
  c.api('GET', '/notebooks/*/sources', { items: [] });
  c.api('GET', '/repos', { items: [] });
  c.api('GET', '/automations', { items: [] });
  c.api('GET', '/flows/resolve', { flow: null, from: 'none' });
  // The slash menu lists the notebook's saved prompts (prompts/api.ts): none here.
  c.api('GET', '/prompts', { prompts: [] });
  c.api('GET', '/drafts/*/*', { text: '' });
  c.api('PUT', '/drafts/*/*', {});
  c.query(keys.thread(THREAD), { id: THREAD, title: 'Gallery thread', notebookId: NOTEBOOK, messages: [] });
  if (o.draft) localStorage.setItem(draftKey(THREAD, null), o.draft);
}

function composer(
  c: StoryCtx,
  o: { draft?: string; busy?: boolean; models?: boolean; placeholder?: string } = {},
) {
  seed(c, o);
  return (
    <div style={{ padding: 8 }}>
      <Composer
        threadId={THREAD}
        parentId={null}
        notebookId={NOTEBOOK}
        busy={o.busy ?? false}
        onSend={() => true}
        {...(o.placeholder ? { placeholder: o.placeholder } : {})}
      />
    </div>
  );
}

const lines = (c: StoryCtx, n: number) =>
  `${c.list(n, (i) => (i === 3 ? c.str.unbroken : `${c.str.sentence} (${i + 1})`)).join('\n')}`;

const typeIn = (text: string): Step[] => [{ do: 'type', target: 'textarea', text }];
const menuStage = { width: 360, at: ['tl', 'tr', 'bl', 'br', 'centre'] } as const;

export default defineStories({
  id: 'thread.composer',
  title: 'Composer',
  minTile: [240, 120],
  maturity: 'draft',
  meta: { layer: 2, intent: 'write', attention: 'medium' },
  contract: composerContract,
  states: {
    loading: (c) => composer(c, { busy: true, draft: 'And the second quote?' }),
    empty: (c) => composer(c),
    error: (c) => {
      seed(c);
      c.api('GET', '/models', () => coreDown());
      return composer(c);
    },
    partial: (c) => composer(c, { draft: lines(c, 12) }),
    cancelled: na(
      'A message queued behind an answer is taken back with Escape (the queued state); there is nothing else to undo.',
    ),
    offline: (c) => {
      const node = composer(c, { draft: c.str.sentence });
      useConnection.setState({ status: 'offline', since: Date.now() - 120_000 });
      return node;
    },
    private: na(
      'A private notebook limits which models answer (see engines.model-chip); the composer draws the same.',
    ),
    noKey: (c) => composer(c, { models: false, draft: c.str.sentence }),
    overBudget: na(
      'Spend limits stop a send with a toast and the status bar (see notify.toast); the composer draws the same.',
    ),
    modelUnavailable: na(
      'A model that cannot answer reads as no model (noKey); Claude Code threads add a read-only line, drawn when that bar joins these stories.',
    ),

    draft: (c) => composer(c, { draft: lines(c, 12) }),
    slashMenu: { render: (c) => composer(c), play: typeIn('/'), stage: menuStage },
    mentionMenu: { render: (c) => composer(c), play: typeIn('@'), stage: menuStage },
  },
});
