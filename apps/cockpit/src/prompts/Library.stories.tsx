/**
 * ------------------------------------------------------------------
 *  Title    |  Stories: prompts and personas (the library)
 *  Ref      |  W3 · LI1 (docs/testing.md, States gallery)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Everything you have saved, in three tabs: prompts,
 *           |  personas and transformations. Nothing saved yet, a list
 *           |  that will not load, the usual lists, a transformation
 *           |  switched on for new sources, the form for each kind,
 *           |  and a long list with hard names.
 *  How      |  The dialog open over the stage; the lists come from
 *           |  the fake Core, so the real hooks run. A story opens the
 *           |  form for a kind by clicking its New button (play).
 * ------------------------------------------------------------------
 */

import type { PersonaView, SavedPrompt } from '@nvx/contracts';
import { coreDown, quietCore } from '../../testbed/gallery/core';
import { defineStories, na, never } from '../../testbed/gallery/define';
import type { StoryCtx } from '../../testbed/gallery/types';
import { Library, type LibraryTab } from './Library';

const noop = () => undefined;
const stage = { fill: true, at: ['tl'] } as const;

const prompt = (
  c: StoryCtx,
  over: Partial<SavedPrompt> & Pick<SavedPrompt, 'id' | 'name' | 'body'>,
): SavedPrompt => ({
  kind: 'prompt',
  notebook_id: null,
  model: null,
  apply_to_new_sources: false,
  variables: [],
  created_at: c.ago(86_400_000),
  updated_at: c.ago(86_400_000),
  ...over,
});

const persona = (
  c: StoryCtx,
  over: Partial<PersonaView> & Pick<PersonaView, 'id' | 'name'>,
): PersonaView => ({
  prompt: 'You are a careful reviewer.',
  notebook_id: null,
  model: null,
  tool_preset: null,
  created_at: c.ago(86_400_000),
  updated_at: c.ago(86_400_000),
  state: { model: 'none', tool_preset: 'none' },
  ...over,
});

const usual = (c: StoryCtx) => ({
  prompts: [
    prompt(c, {
      id: 'prm_1',
      name: 'Summarise a page',
      body: 'Summarise {{topic}} for {{audience}}.',
      variables: ['topic', 'audience'],
    }),
    prompt(c, { id: 'prm_2', name: 'Say thanks', body: 'Thank you, that helps.', notebook_id: 'nb_gallery' }),
    prompt(c, {
      id: 'trf_1',
      kind: 'transformation',
      name: 'Key points',
      body: 'List the key points.',
      apply_to_new_sources: true,
    }),
    prompt(c, {
      id: 'trf_2',
      kind: 'transformation',
      name: 'Figures only',
      body: 'List every figure and its unit.',
      model: 'anthropic/sonnet',
    }),
  ],
  personas: [
    persona(c, { id: 'prs_1', name: 'Reviewer', model: 'anthropic/sonnet', tool_preset: 'read_only' }),
    persona(c, { id: 'prs_2', name: 'Plain speaker', notebook_id: 'nb_gallery' }),
  ],
});

/** What the forms and the run row also read: the models to pick from, and the sources a transformation can run on. */
function reads(c: StoryCtx) {
  c.api('GET', '/models', { items: [] });
  c.api('GET', '/notebooks/*/sources', { items: [] });
}

function library(c: StoryCtx, tab: LibraryTab, data: { prompts: SavedPrompt[]; personas: PersonaView[] }) {
  quietCore(c);
  reads(c);
  c.api('GET', '/prompts', { prompts: data.prompts });
  c.api('GET', '/personas', { personas: data.personas });
  return <Library notebookId="nb_gallery" tab={tab} onClose={noop} />;
}

export default defineStories({
  id: 'prompts.library',
  title: 'Prompts and personas',
  minTile: [320, 360],
  maturity: 'draft',
  meta: { layer: 4, intent: 'write', attention: 'low' },
  states: {
    loading: {
      render: (c) => {
        quietCore(c);
        reads(c);
        c.api('GET', '/prompts', never);
        c.api('GET', '/personas', never);
        return <Library notebookId="nb_gallery" tab="prompts" onClose={noop} />;
      },
      stage,
    },
    empty: { render: (c) => library(c, 'prompts', { prompts: [], personas: [] }), stage },
    error: {
      render: (c) => {
        quietCore(c);
        reads(c);
        c.api('GET', '/prompts', coreDown);
        c.api('GET', '/personas', coreDown);
        return <Library notebookId="nb_gallery" tab="prompts" onClose={noop} />;
      },
      stage,
    },
    partial: na('Each tab is read whole; a list is never half there.'),
    cancelled: na('Cancel in a form goes back to the list and saves nothing.'),
    offline: na('Without Core the lists cannot load: see the error state, which says so.'),
    private: na('The library holds only words you wrote, so a private notebook reads the same.'),
    noKey: na('Saving and listing call no model; a model with no key is marked where it is chosen.'),
    overBudget: na('Saving and listing spend nothing; running a transformation says what it kept.'),
    modelUnavailable: na(
      'A model that is gone stays in its list, marked, so opening a saved persona changes nothing.',
    ),

    prompts: { render: (c) => library(c, 'prompts', usual(c)), stage },
    personas: { render: (c) => library(c, 'personas', usual(c)), stage },
    transformations: { render: (c) => library(c, 'transformations', usual(c)), stage },
    newPrompt: {
      render: (c) => library(c, 'prompts', usual(c)),
      stage,
      play: [{ do: 'click', page: true, target: '.pmt-lib button.ap-btn--primary' }],
    },
    aLotOfData: {
      render: (c) =>
        library(c, 'prompts', {
          prompts: c.list(40, (i) =>
            prompt(c, {
              id: `prm_${i}`,
              name: `Prompt number ${i}`,
              body: `Do thing ${i} with {{x}}.`,
              variables: ['x'],
            }),
          ),
          personas: [],
        }),
      stage,
    },
    hardText: {
      render: (c) =>
        library(c, 'prompts', {
          prompts: [
            prompt(c, {
              id: 'prm_h',
              name: c.str.title,
              body: c.str.paragraph,
              variables: [c.str.slug.replace(/-/g, '_')],
            }),
          ],
          personas: [],
        }),
      stage,
    },
  },
});
