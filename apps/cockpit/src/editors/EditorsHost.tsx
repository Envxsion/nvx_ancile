/**
 * ------------------------------------------------------------------
 *  Title    |  Editors host
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Draws whichever editor is open (editors/store.ts): the
 *           |  scope editor, instructions and persona, a new Claude
 *           |  Code thread in a folder, context links, context packs or a
 *           |  notebook merge. Mounted once, in AppShell.
 * ------------------------------------------------------------------
 */

import { NewClaudeCodeThread } from '../claudecode/NewThread';
import { HandoffDialog } from '../handoff/HandoffDialog';
import { LinksDialog } from '../notebooks/LinksDialog';
import { MergeDialog } from '../notebooks/MergeDialog';
import { NotebookEffortDialog } from '../pro/NotebookEffort';
import { PackPicker } from '../pro/PackPicker';
import { ProjectFolderDialog } from '../projectfolder/ProjectFolderDialog';
import { ScopeEditor } from '../scopes/ScopeEditor';
import { lazyHost } from '../ui/lazyHost';
import { InstructionsEditor } from './InstructionsEditor';
import { useEditors } from './store';

// /init is rare: its dialog loads when it is asked for, not with the shell.
const InitDialog = lazyHost(() => import('../lab/InitDialog'), 'InitDialog');
// W3: the prompt form, the persona picker and the library load when one is opened.
const PromptDialogs = lazyHost(() => import('../prompts/Dialogs'), 'PromptDialogs');

export function EditorsHost() {
  const open = useEditors((s) => s.open);
  const close = useEditors((s) => s.close);
  if (!open) return null;
  if (open.kind === 'scope')
    return <ScopeEditor key={`${open.level}-${open.id}`} {...open} onClose={close} />;
  if (open.kind === 'instructions')
    return (
      <InstructionsEditor key={`${open.level}-${open.id}`} level={open.level} id={open.id} onClose={close} />
    );
  if (open.kind === 'links')
    return (
      <LinksDialog
        open
        onOpenChange={(o) => !o && close()}
        from={{ kind: open.level, id: open.id, title: open.title, notebookId: open.notebookId }}
      />
    );
  if (open.kind === 'packs')
    return (
      <PackPicker
        key={`${open.level}-${open.id}`}
        target={{ kind: open.level, id: open.id, title: open.title }}
        onOpenChange={(o) => !o && close()}
      />
    );
  if (open.kind === 'effort')
    return <NotebookEffortDialog key={open.id} notebookId={open.id} title={open.title} onClose={close} />;
  if (open.kind === 'merge')
    return <MergeDialog open onOpenChange={(o) => !o && close()} into={open.into} from={open.from} />;
  if (open.kind === 'project-folder')
    return <ProjectFolderDialog key={open.notebookId} notebookId={open.notebookId} onClose={close} />;
  if (open.kind === 'init-agents')
    return <InitDialog key={open.repoId} repoId={open.repoId} repoName={open.repoName} onClose={close} />;
  if (open.kind === 'prompt-use' || open.kind === 'personas' || open.kind === 'library')
    return <PromptDialogs editor={open} onClose={close} />;
  if (open.kind === 'handoff')
    return (
      <HandoffDialog
        key={open.threadId}
        threadId={open.threadId}
        title={open.title}
        notebookId={open.notebookId}
        onClose={close}
      />
    );
  return <NewClaudeCodeThread notebookId={open.notebookId} cwd={open.cwd} onClose={close} />;
}
