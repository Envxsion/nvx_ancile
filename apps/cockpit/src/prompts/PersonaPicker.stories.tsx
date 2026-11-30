/**
 * ------------------------------------------------------------------
 *  Title    |  Stories: choose a persona for this thread
 *  Ref      |  W3 · LI1 (docs/testing.md, States gallery)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  The list /persona opens: what each persona sets, the
 *           |  one on this thread, a persona whose model is gone or
 *           |  whose tool preset was deleted (said in words, in the
 *           |  warning tone, never by colour alone), a notebook with
 *           |  none, a list that will not load, and a long list with
 *           |  hard names.
 *  How      |  The dialog open over the stage; the personas come from
 *           |  the fake Core, so the real hooks run.
 * ------------------------------------------------------------------
 */

import type { PersonaView } from '@nvx/contracts';
import { coreDown, quietCore } from '../../testbed/gallery/core';
import { defineStories, na, never } from '../../testbed/gallery/define';
import type { StoryCtx } from '../../testbed/gallery/types';
import { keys } from '../lib/data';
import type { ThreadView } from '../lib/types';
import { PersonaPicker } from './PersonaPicker';

const noop = () => undefined;
const stage = { fill: true, at: ['tl'] } as const;
const THREAD = 'thr_gallery';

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

const usual = (c: StoryCtx): PersonaView[] => [
  persona(c, {
    id: 'prs_1',
    name: 'Reviewer',
    model: 'anthropic/sonnet',
    tool_preset: 'read_only',
    state: { model: 'ok', tool_preset: 'ok' },
  }),
  persona(c, { id: 'prs_2', name: 'Plain speaker' }),
  persona(c, { id: 'prs_3', name: 'Field notes', notebook_id: 'nb_gallery' }),
];

/** Core quiet, and the model list the picker reads to say whether a persona's model can be used here. */
function calm(c: StoryCtx) {
  quietCore(c);
  c.api('GET', '/models', { items: [] });
}

function picker(c: StoryCtx, personas: PersonaView[], opts: { on?: string; query?: string } = {}) {
  calm(c);
  c.api('GET', '/personas', { personas });
  c.query(keys.thread(THREAD), {
    id: THREAD,
    title: 'Pumps',
    notebookId: 'nb_gallery',
    messages: [],
    personaId: opts.on ?? null,
  } as unknown as ThreadView);
  return <PersonaPicker threadId={THREAD} notebookId="nb_gallery" query={opts.query ?? ''} onClose={noop} />;
}

export default defineStories({
  id: 'prompts.personas',
  title: 'Choose a persona for this thread',
  minTile: [320, 320],
  maturity: 'draft',
  meta: { layer: 4, intent: 'write', attention: 'medium' },
  states: {
    loading: {
      render: (c) => {
        calm(c);
        c.api('GET', '/personas', never);
        return <PersonaPicker threadId={THREAD} notebookId="nb_gallery" query="" onClose={noop} />;
      },
      stage,
    },
    empty: { render: (c) => picker(c, []), stage },
    error: {
      render: (c) => {
        calm(c);
        c.api('GET', '/personas', coreDown);
        return <PersonaPicker threadId={THREAD} notebookId="nb_gallery" query="" onClose={noop} />;
      },
      stage,
    },
    partial: { render: (c) => picker(c, usual(c), { query: 'plain' }), stage },
    cancelled: na('Close leaves the thread as it was; a persona is only set when one is picked.'),
    offline: na('Without Core the list cannot load: see the error state, which says so.'),
    private: {
      render: (c) =>
        picker(c, [
          persona(c, {
            id: 'prs_x',
            name: 'Cloud reviewer',
            model: 'openai/gpt',
            state: { model: 'not_allowed', tool_preset: 'none' },
          }),
          ...usual(c),
        ]),
      stage,
    },
    noKey: {
      render: (c) =>
        picker(c, [
          persona(c, {
            id: 'prs_k',
            name: 'Cloud reviewer',
            model: 'openai/gpt',
            state: { model: 'not_ready', tool_preset: 'none' },
          }),
          ...usual(c),
        ]),
      stage,
    },
    overBudget: na('Choosing a persona does not call a model or spend anything.'),
    modelUnavailable: {
      render: (c) =>
        picker(c, [
          persona(c, {
            id: 'prs_g',
            name: 'Old hand',
            model: 'retired/model',
            state: { model: 'gone', tool_preset: 'none' },
          }),
          ...usual(c),
        ]),
      stage,
    },

    usual: { render: (c) => picker(c, usual(c)), stage },
    onThisThread: { render: (c) => picker(c, usual(c), { on: 'prs_1' }), stage },
    presetGone: {
      render: (c) =>
        picker(c, [
          persona(c, {
            id: 'prs_p',
            name: 'Locked down',
            tool_preset: 'tp_deleted',
            state: { model: 'none', tool_preset: 'missing' },
          }),
          ...usual(c),
        ]),
      stage,
    },
    aLotOfData: {
      render: (c) =>
        picker(
          c,
          c.list(40, (i) =>
            persona(c, {
              id: `prs_${i}`,
              name: `Persona ${i}`,
              model: i % 5 === 0 ? 'retired/model' : null,
              state: { model: i % 5 === 0 ? 'gone' : 'none', tool_preset: 'none' },
            }),
          ),
        ),
      stage,
    },
    hardText: {
      render: (c) =>
        picker(c, [
          persona(c, { id: 'prs_h', name: c.str.title, model: c.str.model, tool_preset: 'read_only' }),
        ]),
      stage,
    },
  },
});
