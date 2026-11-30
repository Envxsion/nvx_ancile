/**
 * ------------------------------------------------------------------
 *  Title    |  Stories: Edit text
 *  Ref      |  UR3 · contracts/textEditor.ts
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  The Versions panel's text editor in every state its
 *           |  contract declares.
 *  How      |  The pure view is drawn with fixed props; nothing calls
 *           |  Core.
 * ------------------------------------------------------------------
 */

import { defineStories, na } from '../../testbed/gallery/define';
import { textEditor } from '../contracts/textEditor';
import { type TextEditorProps, TextEditorView } from './Versions';

const noop = () => undefined;
const base: TextEditorProps = {
  draft: null,
  reading: false,
  ready: true,
  busy: false,
  note: null,
  onOpen: noop,
  onDraft: noop,
  onSave: noop,
  onCancel: noop,
};
const TEXT = 'The harbour opens at six and closes at nine.';
const show = (p: Partial<TextEditorProps>) => (
  <div style={{ padding: 8, minWidth: 0 }}>
    <TextEditorView {...base} {...p} />
  </div>
);

export default defineStories({
  id: 'sources.text-editor',
  title: 'Edit text',
  minTile: [240, 360],
  maturity: 'draft',
  meta: { layer: 2, intent: 'write', attention: 'low' },
  contract: textEditor,
  states: {
    loading: na('The editor opens when the current text has loaded; until then the link is disabled.'),
    empty: na('A text source always has text.'),
    partial: na('A save is whole or it is not made.'),
    cancelled: na('Closing the panel does not stop a save; the new version still appears.'),
    private: na('Editing is local; it looks the same in a private notebook.'),
    noKey: na('Editing needs no key.'),
    overBudget: na('Editing makes no paid call.'),
    modelUnavailable: na('Reading the new text uses no chosen model.'),
    error: () =>
      show({ draft: TEXT, note: { tone: 'error', text: 'Not saved. The current version is still in use.' } }),
    offline: () =>
      show({
        draft: TEXT,
        note: {
          tone: 'error',
          text: 'Not saved. Core is not answering, so the current version is still in use.',
        },
      }),
    idle: () => show({}),
    editing: () => show({ draft: TEXT }),
    saving: () => show({ draft: TEXT, busy: true }),
    stillReading: () => show({ reading: true }),
    noChanges: () =>
      show({
        draft: TEXT,
        note: { tone: 'info', text: 'No changes found. The text is the same as version 2.' },
      }),
  },
});
