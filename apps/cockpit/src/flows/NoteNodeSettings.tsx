/**
 * ------------------------------------------------------------------
 *  Title    |  Settings for the note nodes
 *  Ref      |  NK2b · packages/contracts/src/flows-notes.ts
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  The fields of Read a note, Find in notes and Suggest a
 *           |  note change, and what is wrong with them in words.
 *  How      |  Plain fields over the node's params, as every other
 *           |  node's. Each node says what it asks: reading is
 *           |  routine; a suggestion asks first, like any tool, and
 *           |  only ever waits beside the note for your yes.
 *  Note     |  Nothing here leaves the computer, so a private
 *           |  notebook's flow may use these nodes.
 * ------------------------------------------------------------------
 */

import { type FlowNode, isNoteNodeKind } from '@nvx/contracts';
import { Area, Field, Num, Text } from './fields';
import { updateParams } from './graph';
import { type Problem, Problems } from './NewNodeSettings';
import { useEditor } from './store';

const VARS = ['input', 'notebook', 'date'];

/** What is wrong with a note node's settings right now, in words. */
export function noteProblemsOf(n: FlowNode): Problem[] {
  const out: Problem[] = [];
  if (n.kind === 'note_read' && !n.params.note.trim())
    out.push({ level: 'error', text: 'Name the note to read.' });
  if (n.kind === 'note_query' && !n.params.query.trim())
    out.push({ level: 'error', text: 'Say what to look for in the notes.' });
  if (n.kind === 'note_suggest') {
    if (!n.params.note.trim())
      out.push({ level: 'error', text: 'Name the note to leave the suggestion beside.' });
    if (!n.params.replace.trim()) out.push({ level: 'error', text: 'Say what to suggest.' });
  }
  return out;
}

export function NoteNodeSettings({ node }: { node: FlowNode }) {
  const apply = useEditor((s) => s.apply);
  const set = (patch: Record<string, unknown>) => apply((g) => updateParams(g, node.id, patch));
  if (!isNoteNodeKind(node.kind)) return null;
  const body = (() => {
    switch (node.kind) {
      case 'note_read':
        return (
          <Field
            label="Note"
            wide
            hint="A title or an id. {{input}} uses the text reaching this step as the title."
          >
            <Text
              label="Note"
              value={node.params.note}
              placeholder="{{input}}"
              onChange={(v) => set({ note: v })}
            />
          </Field>
        );
      case 'note_query':
        return (
          <>
            <Field label="Look for" wide hint="Words, as you would type them in the notes search.">
              <Text
                label="Look for"
                value={node.params.query}
                placeholder="{{input}}"
                onChange={(v) => set({ query: v })}
              />
            </Field>
            <Field label="Most notes">
              <Num
                label="Most notes"
                value={node.params.limit}
                min={1}
                max={20}
                onChange={(v) => set({ limit: v ?? 5 })}
              />
            </Field>
          </>
        );
      case 'note_suggest':
        return (
          <>
            <Field
              label="Note"
              wide
              hint="A title or an id. A suggestion is never a write: you accept it in the note."
            >
              <Text
                label="Note"
                value={node.params.note}
                placeholder="Pump notes"
                onChange={(v) => set({ note: v })}
              />
            </Field>
            <Field
              label="Replace"
              wide
              hint="Words that appear once in the note. Leave empty to add at the end."
            >
              <Area
                label="Replace"
                value={node.params.find}
                rows={2}
                vars={VARS}
                onChange={(v) => set({ find: v })}
              />
            </Field>
            <Field label="With" wide>
              <Area
                label="With"
                value={node.params.replace}
                rows={3}
                vars={VARS}
                onChange={(v) => set({ replace: v })}
              />
            </Field>
            <Field label="Why" wide hint="Shown beside the suggestion.">
              <Text label="Why" value={node.params.reason} onChange={(v) => set({ reason: v })} />
            </Field>
          </>
        );
    }
  })();
  return (
    <>
      <Problems list={noteProblemsOf(node)} />
      {body}
      <p className="fp-field__hint">
        {node.kind === 'note_suggest'
          ? 'Asks you first, like any tool. It only leaves a suggestion beside the note.'
          : 'Reading your notes is routine. Text an agent wrote comes back marked as data.'}
      </p>
    </>
  );
}
