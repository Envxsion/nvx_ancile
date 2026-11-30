/**
 * ------------------------------------------------------------------
 *  Title    |  Project folder
 *  Ref      |  docs/notebooks.md (Project folder) · WS3
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Choose the folder a notebook works in: a recent one, or
 *           |  a typed path. The lab, Claude Code threads and file
 *           |  tools start there, inside what the notebook's scope
 *           |  allows.
 *  How      |  ProjectFolderBody has no dialog assumption (no Radix
 *           |  Dialog parts), so a later pane can host it in a popover
 *           |  on a folder chip; ProjectFolderDialog is the Radix shell
 *           |  the notebook's menu opens (editor kind
 *           |  "project-folder"). Core checks
 *           |  the folder when it is chosen and refuses in its own
 *           |  words (title and hint), shown under the input with the
 *           |  dialog still open; "Allow this folder" answers
 *           |  project_folder.outside_scope. Arrows move in the list,
 *           |  Enter in the input uses the folder, Esc saves nothing.
 *  Note     |  A path too long for its box is cut in the middle, the
 *           |  last folder kept; the full path is in its title and
 *           |  label. No folder is ever shown to a model.
 * ------------------------------------------------------------------
 */

import { Button, Dialog, Input } from '@nvx/aperture';
import { type KeyboardEvent, useEffect, useId, useRef, useState } from 'react';
import { useLayer } from '../keys/dispatch';
import {
  changeProjectFolder,
  checkingLine,
  emptyCopy,
  errorText,
  type FolderFail,
  failOf,
  folderName,
  folderProblem,
  localVerdict,
  privateLine,
  type RecentFolder,
  samePath,
  scopeLimitedNote,
  sharedNote,
  splitMiddle,
  useProjectFolder,
} from '../lib/projectFolder';
import { FoldersView } from '../reach/FoldersView';
import { useNotebookScope } from '../scopes/api';
import { Icon } from '../ui/Icon';
import { Skeleton } from '../ui/primitives';
import '../styles/projectfolder.css';

/** The recent folders to pick from. */
export const RECENT_SHOWN = 8;
/** How long the input rests before its verdict shows. */
export const VERDICT_MS = 400;

/** A path cut in the middle when its box is narrower than it: the last folder stays. */
export function PathText({ path, className }: { path: string; className?: string }) {
  const { head, tail } = splitMiddle(path);
  return (
    <span
      className={`pf-path${className ? ` ${className}` : ''}`}
      data-mono
      role="img"
      title={path}
      aria-label={path}
    >
      <span className="pf-path__head" aria-hidden="true">
        {head}
      </span>
      <span className="pf-path__tail" aria-hidden="true">
        {tail}
      </span>
    </span>
  );
}

function RecentList({
  items,
  value,
  onPick,
}: {
  items: RecentFolder[];
  value: string;
  onPick: (path: string) => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const enabled = items.filter((r) => r.exists);
  const checked = items.find((r) => r.exists && samePath(r.path, value)) ?? enabled[0];

  const move = (e: KeyboardEvent<HTMLDivElement>) => {
    const down = e.key === 'ArrowDown' || e.key === 'ArrowRight';
    const up = e.key === 'ArrowUp' || e.key === 'ArrowLeft';
    if (!down && !up) return;
    e.preventDefault();
    const at = enabled.findIndex((r) => r === checked);
    const next = enabled[(at + (down ? 1 : -1) + enabled.length) % enabled.length];
    if (!next) return;
    onPick(next.path);
    const index = items.indexOf(next);
    requestAnimationFrame(() => box.current?.querySelectorAll<HTMLElement>('[role="radio"]')[index]?.focus());
  };

  return (
    <div
      ref={box}
      className="pf__recent"
      role="radiogroup"
      aria-label="Recent folders"
      tabIndex={-1}
      onKeyDown={move}
    >
      {items.map((r) => {
        const on = r === checked && r.exists && samePath(r.path, value);
        return (
          <button
            key={r.path}
            type="button"
            role="radio"
            aria-checked={on}
            aria-disabled={r.exists ? undefined : true}
            aria-label={`${r.label || folderName(r.path)}, ${r.path}${r.exists ? '' : ', not found'}`}
            tabIndex={r === checked ? 0 : -1}
            className="pf__folder"
            data-gone={r.exists ? undefined : true}
            onClick={() => r.exists && onPick(r.path)}
          >
            <Icon name="folder" size={14} />
            <span className="pf__name">{r.label || folderName(r.path)}</span>
            {r.exists ? null : <span className="pf__gone">Not found</span>}
            <PathText path={r.path} className="pf__path" />
          </button>
        );
      })}
    </div>
  );
}

/** The folder picker itself. `onDone` after a change was saved, `onCancel` for Cancel. */
export function ProjectFolderBody({
  notebookId,
  onDone,
  onCancel,
}: {
  notebookId: string;
  onDone: () => void;
  onCancel: () => void;
}) {
  const q = useProjectFolder(notebookId);
  const scope = useNotebookScope(notebookId);
  const folder = q.data?.folder ?? null;
  const recent = (q.data?.recent ?? []).slice(0, RECENT_SHOWN);
  const [typed, setTyped] = useState<string | null>(null);
  const value = typed ?? folder?.path ?? '';
  const [settled, setSettled] = useState('');
  const [busy, setBusy] = useState(false);
  const [fail, setFail] = useState<FolderFail | null>(null);
  const pathId = useId();
  const failId = useId();

  // The verdict waits until typing stops.
  useEffect(() => {
    const t = setTimeout(() => setSettled(value), VERDICT_MS);
    return () => clearTimeout(t);
  }, [value]);

  const verdict = typed !== null && settled === value ? localVerdict(value, recent) : null;
  const ready = !q.isLoading && !q.isError;

  const edit = (path: string) => {
    setTyped(path);
    setFail(null);
  };

  const use = async (allow = false) => {
    const path = value.trim();
    if (!path || busy || !ready) return;
    const local = localVerdict(path, recent);
    if (local?.kind === 'bad') {
      setSettled(value);
      return;
    }
    setBusy(true);
    setFail(null);
    try {
      await changeProjectFolder(notebookId, { path, allow_in_scope: allow }, folder?.path ?? null);
      onDone();
    } catch (error) {
      setFail(failOf(error));
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    setBusy(true);
    setFail(null);
    try {
      await changeProjectFolder(notebookId, null, folder?.path ?? null);
      onDone();
    } catch (error) {
      setFail(failOf(error));
    } finally {
      setBusy(false);
    }
  };

  const problem = folder ? folderProblem(folder.state) : null;
  const notes = [
    folder ? scopeLimitedNote(folder) : null,
    folder ? sharedNote(folder.shared_with) : null,
    scope.data?.private ? privateLine : null,
  ].filter((n): n is string => !!n);
  const err = fail ? errorText(fail) : null;

  return (
    <div className="pf">
      {q.isLoading ? (
        <div className="pf__loading">
          <Skeleton lines={2} label={checkingLine} />
        </div>
      ) : q.isError ? (
        <div className="pf__error" role="alert">
          <p className="field__error">
            <strong>{errorText(failOf(q.error)).title}</strong> {failOf(q.error).hint}
          </p>
          <Button type="button" size="sm" onClick={() => void q.refetch()}>
            Try again
          </Button>
        </div>
      ) : (
        <>
          {folder ? null : <p className="ap-dialog__lede pf__empty">{emptyCopy}</p>}
          {problem ? (
            <p className="pf__note" data-tone="warn" role="status">
              {problem}
            </p>
          ) : null}
          {notes.map((n) => (
            <p key={n} className="pf__note">
              {n}
            </p>
          ))}
          {recent.length ? <RecentList items={recent} value={value} onPick={edit} /> : null}
          <label className="field pf__field" htmlFor={pathId}>
            <span>{recent.length ? 'Or another folder' : 'Folder'}</span>
            <Input
              id={pathId}
              mono
              value={value}
              placeholder="/home/you/projects/app"
              spellCheck={false}
              autoComplete="off"
              aria-invalid={fail || verdict?.kind === 'bad' ? true : undefined}
              aria-describedby={fail ? failId : undefined}
              onChange={(e) => edit(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') void use();
              }}
            />
            {verdict ? (
              <span className="pf__verdict" role="status" data-kind={verdict.kind}>
                {verdict.text}
              </span>
            ) : null}
          </label>
          {err ? (
            <div id={failId} className="pf__fail" role="alert">
              <p className="field__error">
                <strong>{err.title}</strong> {err.hint}
              </p>
              {fail?.code === 'project_folder.outside_scope' ? (
                <Button type="button" size="sm" disabled={busy} onClick={() => void use(true)}>
                  Allow this folder
                </Button>
              ) : null}
            </div>
          ) : null}
          {/* RP2b: the folders linked beside it (read only or read and write), under the one project folder. */}
          {folder ? <FoldersView notebookId={notebookId} /> : null}
        </>
      )}
      <div className="ap-dialog__actions pf__actions">
        {folder ? (
          <Button type="button" className="pf__remove" disabled={busy} onClick={() => void remove()}>
            Remove folder
          </Button>
        ) : null}
        <Button type="button" onClick={onCancel}>
          Cancel
        </Button>
        <Button
          type="button"
          variant="primary"
          disabled={busy || !ready || !value.trim() || verdict?.kind === 'bad'}
          onClick={() => void use()}
        >
          {busy ? 'Checking' : 'Use this folder'}
        </Button>
      </div>
    </div>
  );
}

export function ProjectFolderDialog({ notebookId, onClose }: { notebookId: string; onClose: () => void }) {
  useLayer(true);
  return (
    <Dialog.Root open onOpenChange={(o) => !o && onClose()}>
      <Dialog.Portal>
        <Dialog.Overlay />
        <Dialog.Content className="pf-dialog" aria-describedby={undefined}>
          <Dialog.Title>Project folder</Dialog.Title>
          <ProjectFolderBody notebookId={notebookId} onDone={onClose} onCancel={onClose} />
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
