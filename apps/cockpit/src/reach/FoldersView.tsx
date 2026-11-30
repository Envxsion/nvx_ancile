/**
 * ------------------------------------------------------------------
 *  Title    |  The notebook's folders
 *  Ref      |  RP2b items 1 and 7
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Show the folders a notebook can reach: its project
 *           |  folder, the folders linked beside it (each read only
 *           |  or read and write, with a way to change that or unlink
 *           |  it), the offers waiting for a yes, and the scratch
 *           |  folder of the thread. The person can also link a folder
 *           |  by its path.
 *  How      |  `FoldersView` reads useNotebookFolders; the rows act
 *           |  through lib/reach.ts. A folder that cannot be linked
 *           |  (the home folder, system folders, key folders) is
 *           |  answered by Core in words, shown as a notice.
 *  Note     |  Quiet by default (QU1): the scratch folder and the
 *           |  link field sit behind "Link another folder" and the
 *           |  row's help mark, not on the page at rest. A read only
 *           |  folder says so in words, not a colour.
 * ------------------------------------------------------------------
 */

import { Button, Input, Segmented } from '@nvx/aperture';
import { useId, useState } from 'react';
import {
  type LinkedFolder,
  type LinkMode,
  linkFolder,
  MODE_WORDS,
  type NotebookFolders,
  setLinkMode,
  unlinkFolder,
  useNotebookFolders,
} from '../lib/reach';
import { Icon } from '../ui/Icon';
import { LinkCard } from './LinkCard';
import '../styles/reach.css';

export function FolderRow({
  link,
  onMode = setLinkMode,
  onUnlink = unlinkFolder,
}: {
  link: LinkedFolder;
  onMode?: (l: LinkedFolder, m: LinkMode) => void;
  onUnlink?: (l: LinkedFolder) => void;
}) {
  return (
    <li className="rf__row">
      <Icon name="folder" size={13} className="rf__icon" />
      <span className="rf__name" title={link.path}>
        {link.label}
      </span>
      <Segmented<LinkMode>
        label={`${link.label}: what the notebook may do`}
        size="sm"
        value={link.mode}
        onChange={(m) => m !== link.mode && onMode(link, m)}
        options={[
          { value: 'read', label: MODE_WORDS.read },
          { value: 'write', label: MODE_WORDS.write },
        ]}
      />
      <Button type="button" size="sm" variant="quiet" onClick={() => onUnlink(link)}>
        Unlink
      </Button>
    </li>
  );
}

export function FoldersBody({
  data,
  onLink = linkFolder,
}: {
  data: NotebookFolders;
  onLink?: (notebookId: string, path: string, mode: LinkMode) => Promise<boolean> | boolean;
}) {
  const [open, setOpen] = useState(false);
  const [path, setPath] = useState('');
  const field = useId();
  const submit = async () => {
    if (!path.trim()) return;
    if (await onLink(data.notebook_id, path.trim(), 'read')) {
      setPath('');
      setOpen(false);
    }
  };
  return (
    <section className="rf" aria-label="Folders this notebook can reach">
      <p className="rf__main">
        <Icon name="folder" size={13} className="rf__icon" />
        {data.main ? (
          <>
            <span className="rf__name">{data.main.label}</span>
            <span className="rf__note">Project folder. Read and write.</span>
          </>
        ) : (
          <span className="rf__note">No project folder yet. Choose one from the notebook menu.</span>
        )}
      </p>
      {data.linked.length > 0 ? (
        <ul className="rf__list">
          {data.linked.map((l) => (
            <FolderRow key={l.id} link={l} />
          ))}
        </ul>
      ) : null}
      {data.offers.length > 0 ? (
        <div className="rc-list">
          {data.offers.map((o) => (
            <LinkCard key={o.id} offer={o} />
          ))}
        </div>
      ) : null}
      {open ? (
        <div className="rf__add">
          <label htmlFor={field} className="rf__label">
            Folder to link (read only to start)
          </label>
          <div className="rf__addrow">
            <Input
              id={field}
              mono
              value={path}
              placeholder="C:\code\payments-api"
              onChange={(e) => setPath(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && void submit()}
            />
            <Button
              type="button"
              size="sm"
              variant="primary"
              onClick={() => void submit()}
              disabled={!path.trim()}
            >
              Link folder
            </Button>
            <Button type="button" size="sm" variant="quiet" onClick={() => setOpen(false)}>
              Cancel
            </Button>
          </div>
        </div>
      ) : (
        <Button type="button" size="sm" variant="quiet" onClick={() => setOpen(true)}>
          Link another folder
        </Button>
      )}
      {data.scratch ? (
        <p className="rf__note" title={data.scratch}>
          This thread has a scratch folder it can always write. It is cleared after a while, and Undo covers
          it.
        </p>
      ) : null}
    </section>
  );
}

export function FoldersView({ notebookId, threadId }: { notebookId: string; threadId?: string | null }) {
  const q = useNotebookFolders(notebookId, threadId);
  if (q.isLoading) return <p className="rf__note">Reading the folders…</p>;
  if (!q.data) return <p className="rf__note">The folders could not be read. Try again in a moment.</p>;
  return <FoldersBody data={q.data} />;
}
