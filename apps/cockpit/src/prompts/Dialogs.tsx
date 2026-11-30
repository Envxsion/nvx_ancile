/**
 * ------------------------------------------------------------------
 *  Title    |  Prompt dialogs (one lazy chunk)
 *  Ref      |  W3 · editors/EditorsHost.tsx
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Draw whichever of the three W3 dialogs is open: the form
 *           |  for a saved prompt's blanks, the persona picker, the
 *           |  library. EditorsHost loads this file when one is asked
 *           |  for, so an idle shell carries none of it.
 * ------------------------------------------------------------------
 */

import type { Editor } from '../editors/store';
import { Library } from './Library';
import { PersonaPicker } from './PersonaPicker';
import { PromptForm } from './PromptForm';

type Mine = Extract<Editor, { kind: 'prompt-use' | 'personas' | 'library' }>;

export function PromptDialogs({ editor, onClose }: { editor: Mine; onClose: () => void }) {
  if (editor.kind === 'prompt-use')
    return (
      <PromptForm prompt={editor.prompt} first={editor.first} onDone={editor.onDone} onClose={onClose} />
    );
  if (editor.kind === 'personas')
    return (
      <PersonaPicker
        threadId={editor.threadId}
        notebookId={editor.notebookId}
        query={editor.query}
        onClose={onClose}
      />
    );
  return <Library notebookId={editor.notebookId} tab={editor.tab} onClose={onClose} />;
}
