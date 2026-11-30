/**
 * ------------------------------------------------------------------
 *  Title    |  Notebook
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  A notebook's front page: ask it something, see what it
 *           |  knows (its sources, and how far each one has been
 *           |  read), the threads asked in it, and the notes kept.
 *  How      |  The ask box starts a thread in this notebook and opens
 *           |  it with the answer streaming. Files dropped anywhere on
 *           |  the page join the upload queue. The title edits in
 *           |  place; Enter keeps it, Esc puts it back.
 * ------------------------------------------------------------------
 */

import { Button, buttonClass, IconButton, List, ListRow } from '@nvx/aperture';
import type { NotebookLiveRuns } from '@nvx/contracts';
import { Link, useNavigate, useParams } from '@tanstack/react-router';
import { type CSSProperties, useMemo, useState } from 'react';
import { useClaudeCodeProjects } from '../claudecode/api';
import { useExcludeFolder } from '../claudecode/ExcludeFolder';
import { SameRepoHint } from '../claudecode/SameRepo';
import { UploadQueue } from '../drawer/SourcesPanel';
import { api } from '../lib/api';
import { useNotebooks, useNotes, useSources, useThreads } from '../lib/data';
import { hueVar, relative } from '../lib/format';
import { useCurrentModel } from '../lib/models';
import { deleteNotebookWithUndo, startNotebookDelete, stopRuns } from '../lib/notebookDelete';
import { patchNotebook } from '../lib/notebooks';
import { folderName, notSetLabel, useProjectFolder } from '../lib/projectFolder';
import { startCoreHint } from '../lib/runtime';
import { createThread, sendMessage } from '../lib/turns';
import type { Hue } from '../lib/types';
import { notebookTarget } from '../menus/bindings/notebook';
import { useObjectMenu } from '../menus/useObjectMenu';
import { MergeHistory } from '../notebooks/MergeHistory';
import { StopRunsDialog } from '../notebooks/StopRunsDialog';
import { gilt, useProGilt } from '../pro/gilt';
import { ProjectFolderHint } from '../projectfolder/ProjectFolderHint';
import { Offers } from '../reach/LinkCard';
import { useNotebookScope } from '../scopes/api';
import { LinkGone } from '../shell/LinkGone';
import { AddSources } from '../sources/AddSources';
import { SourceCard } from '../sources/SourceCard';
import { useSourceDrop } from '../sources/useSourceDrop';
import { notify } from '../state/notify';
import { useUi } from '../state/ui';
import { Composer, type SendExtras } from '../thread/Composer';
import { Ticker } from '../ui/controls';
import { Icon, isIconName } from '../ui/Icon';
import { LoadFailed } from '../ui/LoadFailed';
import { EmptyState, Skeleton } from '../ui/primitives';

const SOURCES_SHOWN = 9;

/** A note's first words as reading text: no list markers, headings or emphasis. */
function notePreview(md: string): string {
  return md
    .split('\n')
    .map((l) => l.replace(/^\s*(?:[-*+]|\d+[.)]|#{1,6}|>)\s+/, '').trim())
    .filter(Boolean)
    .join(' · ')
    .replace(/[*_`]|\[(.*?)\]\([^)]*\)/g, (_m, link) => link ?? '')
    .slice(0, 180);
}

export function NotebookScreen() {
  const pro = useProGilt();
  const { notebookId } = useParams({ strict: false }) as { notebookId?: string };
  const notebooks = useNotebooks();
  const threads = useThreads();
  const sources = useSources(notebookId);
  const notes = useNotes(notebookId);
  const openPalette = useUi((s) => s.openPalette);
  const openDrawer = useUi((s) => s.openDrawer);
  const demo = useUi((s) => s.demo);
  const model = useCurrentModel();
  const navigate = useNavigate();
  const [adding, setAdding] = useState(false);
  const [allSources, setAllSources] = useState(false);
  const scope = useNotebookScope(notebookId);
  const drop = useSourceDrop(notebookId ?? '', scope.data?.effective?.private === true, !!notebookId);
  const [editing, setEditing] = useState(false);
  const [blocked, setBlocked] = useState<{ runs: NotebookLiveRuns['items']; everything: boolean } | null>(
    null,
  );
  const projects = useClaudeCodeProjects(!demo);
  const projectFolder = useProjectFolder(notebookId);
  const exclude = useExcludeFolder();
  const nb = notebooks.data?.find((n) => n.id === notebookId);
  // Delete is Undo first. The one question is a run going in one of its threads: nothing is deleted under it.
  const removeNow = (n: { id: string; title: string }, everything = false) => {
    deleteNotebookWithUndo(n, {
      everything,
      onUndone: () => void navigate({ to: '/n/$notebookId', params: { notebookId: n.id } }),
    });
    void navigate({ to: '/' });
  };
  const startDelete = async (n: { id: string; title: string }, everything = false) => {
    const went = await startNotebookDelete(n, {
      everything,
      blocked: (runs) => setBlocked({ runs, everything }),
      onUndone: () => void navigate({ to: '/n/$notebookId', params: { notebookId: n.id } }),
    });
    if (went === 'held') void navigate({ to: '/' });
  };
  // One menu for the notebook, from the action registry (menus/); the sidebar row opens the same one.
  const menu = useObjectMenu(() => {
    if (!nb) return null;
    return notebookTarget(nb, {
      open: () => {},
      newThread: () => void navigate({ to: '/', search: { notebook: nb.id } }),
      rename: () => setEditing(true),
      remove: () => void startDelete(nb),
      removeAll: () => void startDelete(nb, true),
      folders: (projects.data ?? []).filter((p) => p.notebook_id === nb.id).map((p) => p.cwd),
      excludeFolder: (cwd) => exclude.ask(cwd),
      projectFolder: projectFolder.data?.folder ? folderName(projectFolder.data.folder.path) : notSetLabel,
    });
  });

  const own = useMemo(
    () => (threads.data ?? []).filter((t) => t.notebookId === notebookId),
    [threads.data, notebookId],
  );
  const items = sources.data ?? [];
  const ready = items.filter((s) => s.status === 'ready').length;
  const reading = items.filter((s) => !['ready', 'failed', 'stale'].includes(s.status)).length;

  if (notebooks.isPending)
    return (
      <div className="page">
        <div className="page__measure">
          <Skeleton lines={8} label="Loading notebook" />
        </div>
      </div>
    );
  // Notebooks that did not load are not "This notebook isn't here".
  if (notebooks.isError && !notebooks.data)
    return (
      <div className="page page--center">
        <LoadFailed error={notebooks.error} what="This notebook" onRetry={() => notebooks.refetch()} />
      </div>
    );
  // Deleted (its Recently deleted entry, with Restore) or not yours to see: plain words, no name (shell/LinkGone.tsx).
  if (!nb || !notebookId)
    return (
      <div className="page page--center">
        {notebookId ? (
          <LinkGone
            kind="notebook"
            id={notebookId}
            status={404}
            onRestored={() => void notebooks.refetch()}
          />
        ) : (
          <EmptyState
            icon="notebook"
            title="This notebook isn't here"
            body="The link is missing the notebook it points to."
            action={{
              label: 'Find a notebook',
              onClick: () => openPalette('notebooks'),
              binding: 'palette.open',
            }}
          />
        )}
      </div>
    );

  const ask = async (text: string, extras: SendExtras): Promise<boolean> => {
    if (demo) {
      notify({
        level: 'info',
        title: 'Not sent: Core is not running',
        body: `${startCoreHint()} Your draft is kept.`,
      });
      return false;
    }
    const threadId = await createThread(model?.id ?? null, nb.id);
    if (!threadId) return false;
    const ok = await sendMessage({
      threadId,
      parentId: null,
      text,
      model: extras.model ?? null,
      defaultModel: model?.id ?? null,
      mentions: extras.mentions,
      flowId: extras.flowId ?? null,
    });
    if (!ok) {
      void api.del(`/threads/${threadId}`).catch(() => undefined);
      return false;
    }
    await navigate({ to: '/t/$threadId', params: { threadId } });
    return true;
  };

  const shown = allSources ? items : items.slice(0, SOURCES_SHOWN);

  return (
    <div className="page nbk" data-scrollable>
      <div className="page__measure nbk__measure">
        <header className="nbk__head" {...menu.bind}>
          {isIconName(nb.icon) ? (
            <Icon name={nb.icon} size={18} className={`nbk__glyph${gilt(pro.marks, 'pro-gilt-mark')}`} />
          ) : (
            <span className="nbk__swatch" aria-hidden="true" />
          )}
          <div className="nbk__titles">
            {editing ? (
              <TitleEdit
                value={nb.title}
                onDone={(t) => {
                  setEditing(false);
                  if (t && t !== nb.title) void patchNotebook(nb.id, { title: t });
                }}
              />
            ) : (
              <h1 className="page__title nbk__title" data-display dir="auto">
                <button
                  type="button"
                  className="nbk__title-btn"
                  onClick={() => setEditing(true)}
                  title="Rename"
                >
                  {nb.title}
                </button>
              </h1>
            )}
            {nb.description ? (
              <p className="nbk__desc" dir="auto">
                {nb.description}
              </p>
            ) : null}
            <dl className="nbk__stats">
              <div>
                <dt>Sources</dt>
                <dd>
                  <Ticker value={items.length || nb.sources} />
                </dd>
              </div>
              <div>
                <dt>Threads</dt>
                <dd>
                  <Ticker value={own.length || nb.threads} />
                </dd>
              </div>
              <div>
                <dt>Notes</dt>
                <dd>
                  <Ticker value={notes.data?.length ?? nb.notes ?? 0} />
                </dd>
              </div>
              <div>
                <dt>Updated</dt>
                <dd>{relative(nb.updatedAt)}</dd>
              </div>
            </dl>
          </div>
          <div className="nbk__actions">
            <Link
              to="/n/$notebookId/flow"
              params={{ notebookId: nb.id }}
              className={buttonClass({ size: 'sm' })}
              title="How this notebook's messages are answered"
              data-tour="notebook-flow"
            >
              <Icon name="branch" size={14} />
              Flow
            </Link>
            <Button type="button" size="sm" onClick={() => setAdding(true)} data-tour="add-sources">
              <Icon name="plus" size={14} />
              Add sources
            </Button>
            <IconButton type="button" label="More for this notebook" {...menu.more}>
              <Icon name="more" size={16} />
            </IconButton>
            {menu.node}
          </div>
        </header>
        {demo ? null : <ProjectFolderHint notebookId={nb.id} />}
        {demo ? null : <Offers notebookId={nb.id} />}
        {demo ? null : <SameRepoHint notebookId={nb.id} />}

        <section className="nbk__ask" data-tour="notebook-ask" aria-label="Ask this notebook">
          <Composer
            threadId={`nb-${nb.id}`}
            parentId={null}
            onSend={ask}
            notebookId={nb.id}
            placeholder={
              ready
                ? `Ask across ${ready === 1 ? 'one source' : `${ready} sources`}. @ to focus on one`
                : 'Ask anything. Add sources and answers will cite them'
            }
          />
          {reading ? (
            <p className="nbk__reading mute" aria-live="polite">
              <span className="nbk__pulse" aria-hidden="true" />
              Reading <span data-num>{reading}</span> {reading === 1 ? 'source' : 'sources'}. Answers use each
              one as soon as it is ready.
            </p>
          ) : null}
        </section>

        <section className="page__section">
          <div className="page__section-head">
            <h2>Sources</h2>
            {items.length > 0 ? (
              <Button type="button" size="sm" onClick={() => openDrawer('sources')}>
                <Icon name="panelRight" size={14} />
                Open in panel
              </Button>
            ) : null}
          </div>
          <UploadQueue notebookId={nb.id} />
          {sources.isPending ? (
            <Skeleton lines={4} label="Loading sources" />
          ) : sources.isError && !sources.data ? (
            <LoadFailed compact error={sources.error} what="Sources" onRetry={() => sources.refetch()} />
          ) : items.length === 0 ? (
            <button type="button" className="nbk__dropzone" onClick={() => setAdding(true)}>
              <Icon name="upload" size={22} />
              <span className="nbk__dropzone-title">Add sources</span>
              <span className="mute">
                Files, links, pasted text or a past thread. You can also drop them on this page.
              </span>
            </button>
          ) : (
            <>
              <div className="nbk__sources">
                {shown.map((s) => (
                  <SourceCard key={s.id} s={s} notebookId={nb.id} />
                ))}
              </div>
              {items.length > SOURCES_SHOWN ? (
                <Button
                  type="button"
                  size="sm"
                  className="nbk__more"
                  onClick={() => setAllSources((v) => !v)}
                >
                  {allSources ? 'Show fewer' : `Show all ${items.length}`}
                </Button>
              ) : null}
            </>
          )}
        </section>

        <div className="nbk__cols">
          <section className="page__section">
            <div className="page__section-head">
              <h2>Threads</h2>
              <Link to="/" search={{ notebook: nb.id }} className={buttonClass({ size: 'sm' })}>
                <Icon name="plus" size={14} />
                New thread here
              </Link>
            </div>
            {threads.isPending ? (
              <Skeleton lines={3} label="Loading threads" />
            ) : threads.isError ? (
              <LoadFailed compact error={threads.error} what="Threads" onRetry={() => threads.refetch()} />
            ) : own.length === 0 ? (
              <p className="mute nbk__empty">No threads yet. Ask something above and it starts one here.</p>
            ) : (
              <List label="Recent threads" bare>
                {own.slice(0, 12).map((t) => (
                  <ListRow
                    key={t.id}
                    lead={<Icon name={t.pinned ? 'pin' : 'thread'} size={14} />}
                    title={t.title}
                    meta={
                      <>
                        {t.live ? <span className="recent__live">Waiting on you </span> : null}
                        {relative(t.updatedAt)}
                      </>
                    }
                    renderMain={(p) => <Link to="/t/$threadId" params={{ threadId: t.id }} {...p} />}
                  />
                ))}
              </List>
            )}
          </section>

          <section className="page__section">
            <div className="page__section-head">
              <h2>Notes</h2>
              <Button type="button" size="sm" onClick={() => openDrawer('notes')}>
                <Icon name="note" size={14} />
                Open notes
              </Button>
            </div>
            {notes.isPending ? (
              <Skeleton lines={3} label="Loading notes" />
            ) : notes.isError && !notes.data ? (
              <LoadFailed compact error={notes.error} what="Notes" onRetry={() => notes.refetch()} />
            ) : (notes.data ?? []).length === 0 ? (
              <p className="mute nbk__empty">Save an answer as a note from its menu, or write one here.</p>
            ) : (
              <ul className="nbk__notes">
                {(notes.data ?? []).slice(0, 6).map((n) => (
                  <li key={n.id}>
                    <button
                      type="button"
                      className="note-card"
                      data-kind={n.kind}
                      onClick={() => useUi.getState().openNote(n.id)}
                    >
                      <span className="note-card__title" dir="auto">
                        {n.pinned ? <Icon name="pin" size={12} /> : null}
                        {n.title || 'Untitled note'}
                      </span>
                      <span className="note-card__body mute" dir="auto">
                        {notePreview(n.content_md)}
                      </span>
                      <span className="note-card__meta mute">
                        {n.kind === 'ai' ? 'From an answer · ' : ''}
                        {relative(n.updated_at)}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>

        <MergeHistory notebookId={nb.id} />
      </div>

      {drop.veil}

      <AddSources notebookId={nb.id} open={adding} onOpenChange={setAdding} />
      {exclude.dialog}
      {blocked ? (
        <StopRunsDialog
          title={nb.title}
          runs={blocked.runs}
          stop={() => stopRuns(blocked.runs)}
          onClose={() => setBlocked(null)}
          onStopped={() => {
            setBlocked(null);
            removeNow(nb, blocked.everything);
          }}
        />
      ) : null}
    </div>
  );
}

function TitleEdit({ value, onDone }: { value: string; onDone: (v: string | null) => void }) {
  const [v, setV] = useState(value);
  return (
    <input
      className="page__title nbk__title-input"
      data-display
      // biome-ignore lint/a11y/noAutofocus: the user just asked to rename it
      autoFocus
      value={v}
      maxLength={200}
      aria-label="Notebook name"
      onChange={(e) => setV(e.target.value)}
      onFocus={(e) => e.currentTarget.select()}
      onBlur={() => onDone(v.trim() || null)}
      onKeyDown={(e) => {
        if (e.key === 'Enter') e.currentTarget.blur();
        if (e.key === 'Escape') {
          e.stopPropagation();
          onDone(null);
        }
      }}
    />
  );
}
