/**
 * ------------------------------------------------------------------
 *  Title    |  Stories: fill in a saved prompt
 *  Ref      |  W3 · LI1 (docs/testing.md, States gallery)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  The form a saved prompt with {{blanks}} opens from the
 *           |  "/" menu: one field per blank, the button waiting until
 *           |  every one has words, the first blank filled from text
 *           |  typed after the command, and many blanks with long
 *           |  names.
 *  How      |  The dialog open over the stage, drawn from a plain
 *           |  PromptRef, so no story calls Core.
 * ------------------------------------------------------------------
 */

import { defineStories, na } from '../../testbed/gallery/define';
import type { StoryCtx } from '../../testbed/gallery/types';
import { PromptForm } from './PromptForm';
import type { PromptRef } from './refs';

const noop = () => undefined;
const stage = { fill: true, at: ['tl'] } as const;

const ref = (c: StoryCtx, over: Partial<PromptRef> = {}): PromptRef => ({
  id: 'prm_g1',
  name: c.hard ? c.str.title : 'Summarise a page',
  slash: 'summarise-a-page',
  body: 'Summarise {{topic}} for {{audience}}.',
  variables: ['topic', 'audience'],
  hint: 'Summarise {{topic}} for {{audience}}.',
  ...over,
});

const form = (c: StoryCtx, p: PromptRef, first = '') => (
  <PromptForm prompt={p} first={first} onDone={noop} onClose={noop} />
);

export default defineStories({
  id: 'prompts.form',
  title: 'Fill in a saved prompt',
  minTile: [320, 320],
  maturity: 'draft',
  meta: { layer: 4, intent: 'write', attention: 'medium' },
  states: {
    loading: na('The prompt is already read when the form opens; nothing waits on data.'),
    empty: na('A prompt with no blanks never opens this form: its text goes straight into the message box.'),
    error: na('Filling a form reads nothing and saves nothing, so there is nothing to fail.'),
    partial: { render: (c) => form(c, ref(c), 'the tides'), stage },
    cancelled: na('Cancel closes the form and the message box keeps what was typed.'),
    offline: na('The prompt is on this screen already; the form needs no connection.'),
    private: na('The form shows only words you wrote, so a private notebook reads the same.'),
    noKey: na('Filling in a prompt does not call a model.'),
    overBudget: na('Filling in a prompt does not spend anything.'),
    modelUnavailable: na('Filling in a prompt does not call a model.'),

    twoBlanks: { render: (c) => form(c, ref(c)), stage },
    oneBlank: {
      render: (c) =>
        form(
          c,
          ref(c, { name: 'Say thanks', body: 'Thank {{person}} for the help.', variables: ['person'] }),
        ),
      stage,
    },
    manyBlanks: {
      render: (c) =>
        form(
          c,
          ref(c, {
            body: 'x',
            variables: [
              'topic',
              'audience',
              'tone',
              'length',
              'format',
              'language',
              c.str.unbroken.slice(0, 30),
            ],
          }),
        ),
      stage,
    },
  },
});
