/**
 * ------------------------------------------------------------------
 *  Title    |  The project folder is not ready
 *  Ref      |  docs/notebooks.md (Project folder) · WS3
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Nothing is shown while a notebook's project folder is
 *           |  fine. When it is gone, a file, unreadable, out of
 *           |  reach or outside the notebook's allowed folders, one
 *           |  muted line under the header says so, with "Choose
 *           |  folder".
 *  How      |  Reads useProjectFolder(notebookId); the button opens
 *           |  the project folder dialog (editors/store.ts).
 * ------------------------------------------------------------------
 */

import { Button } from '@nvx/aperture';
import { openEditor } from '../editors/store';
import { folderProblem, useProjectFolder } from '../lib/projectFolder';
import { Icon } from '../ui/Icon';
import '../styles/projectfolder.css';

export function ProjectFolderHint({ notebookId }: { notebookId: string }) {
  const q = useProjectFolder(notebookId);
  const folder = q.data?.folder;
  const line = folder ? folderProblem(folder.state) : null;
  if (!folder || !line) return null;
  return (
    <div className="pf-hint" role="status">
      <Icon name="folder" size={13} className="pf-hint__icon" />
      <span className="pf-hint__text" title={folder.path}>
        {line}
      </span>
      <Button type="button" size="sm" onClick={() => openEditor({ kind: 'project-folder', notebookId })}>
        Choose folder
      </Button>
    </div>
  );
}
