/**
 * ------------------------------------------------------------------
 *  Title    |  Memory browser
 *  Ref      |  DESIGN.md §6.1, §6.2
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  The files NVX Ancile remembers with, grouped by what
 *           |  they are for, and each file read as what it is: a list
 *           |  of things kept, with when and how sure.
 *  How      |  A file list on the left (arrow keys move, Enter opens),
 *           |  the open file on the right as entries, or in the editor.
 *           |  Entries learned by NVX Ancile wear the gilt seal: they
 *           |  are kept. Earlier beliefs fold away under the live ones.
 *           |  Each entry is a row (EntryRow.tsx) you can edit, move or
 *           |  remove in place; this pane keeps which row takes Tab and
 *           |  any wording being typed, so it survives the row leaving.
 * ------------------------------------------------------------------
 */

import { Button, IconButton, Tabs } from '@nvx/aperture';
import type { MemoryEntryView, MemoryFileSummary } from '@nvx/contracts';
import { type KeyboardEvent, useCallback, useMemo, useRef, useState } from 'react';
import { relative } from '../lib/format';
import { notify } from '../state/notify';
import { ConfirmDialog } from '../ui/Confirm';
import { Icon } from '../ui/Icon';
import { LoadFailed, StaleNotice } from '../ui/LoadFailed';
import { DropMenu } from '../ui/Menu';
import { EmptyState, Skeleton } from '../ui/primitives';
import { isProtectedFile, useDeleteFile, useMemoryFile, useMemoryFiles, useMemoryUi } from './api';
import { EntryRow, entryId } from './EntryRow';
import { GROUPS, isGuide } from './groups';
import { FileHistory } from './History';
import { MemoryEditor } from './MemoryEditor';
import { needsLook } from './StateMark';

function FileRow({ f, active, onOpen }: { f: MemoryFileSummary; active: boolean; onOpen: () => void }) {
  return (
    <button
      type="button"
      className="mem-file"
      data-active={active || undefined}
      data-guide={isGuide(f.path) || undefined}
      onClick={onOpen}
      aria-current={active || undefined}
    >
      <span className="mem-file__name" title={f.title}>
        {f.title}
      </span>
      <span className="mem-file__path" data-num>
        {f.path}
      </span>
      <span className="mem-file__count" data-num title={`${f.entries} entries`}>
        {f.entries || ''}
      </span>
    </button>
  );
}

export function MemoryBrowser() {
  const files = useMemoryFiles();
  const path = useMemoryUi((s) => s.path);
  const open = useMemoryUi((s) => s.open);
  const listRef = useRef<HTMLDivElement>(null);
  const items = files.data?.items;
  const current = path ?? items?.find((f) => f.path === 'USER.md')?.path ?? items?.[0]?.path ?? null;

  const grouped = useMemo(
    () =>
      GROUPS.map((g) => ({
        ...g,
        files: (items ?? [])
          .filter((f) => f.kind === g.kind)
          .sort((a, b) => Number(isGuide(a.path)) - Number(isGuide(b.path)) || a.path.localeCompare(b.path)),
      })).filter((g) => g.files.length > 0),
    [items],
  );

  // Arrow keys walk the files; the focus moves with the selection.
  const onKey = (e: KeyboardEvent) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    const flat = grouped.flatMap((g) => g.files.map((f) => f.path));
    const i = flat.indexOf(current ?? '');
    const next = flat[Math.max(0, Math.min(flat.length - 1, i + (e.key === 'ArrowDown' ? 1 : -1)))];
    if (!next) return;
    e.preventDefault();
    open(next);
    requestAnimationFrame(() =>
      listRef.current?.querySelector<HTMLButtonElement>('.mem-file[data-active]')?.focus(),
    );
  };

  if (files.isPending) return <Skeleton lines={6} label="Loading memory" />;
  // Core's own words say why (the folder, git); a refresh that failed keeps the list.
  if (files.isError && !files.data)
    return <LoadFailed error={files.error} what="Memory" onRetry={() => files.refetch()} />;

  return (
    <div className="mem-browser">
      <div className="mem-browser__grid">
        {/* biome-ignore lint/a11y/noStaticElementInteractions: arrow-key navigation over the buttons inside */}
        <div className="mem-files" ref={listRef} onKeyDown={onKey}>
          {files.isError ? (
            <StaleNotice error={files.error} what="Memory" onRetry={() => files.refetch()} />
          ) : null}
          {grouped.map((g) => (
            <section key={g.kind} className="mem-files__group" aria-label={g.label}>
              <h3 className="mem-files__h" title={g.blurb}>
                <Icon name={g.icon} size={12} />
                {g.label}
              </h3>
              {g.files.map((f) => (
                <FileRow key={f.path} f={f} active={f.path === current} onOpen={() => open(f.path)} />
              ))}
            </section>
          ))}
        </div>
        {current ? (
          <FilePane key={current} path={current} summary={items?.find((f) => f.path === current)} />
        ) : null}
      </div>
    </div>
  );
}

type Mode = 'read' | 'edit' | 'history';

function FilePane({ path, summary }: { path: string; summary: MemoryFileSummary | undefined }) {
  const file = useMemoryFile(path);
  const [mode, setMode] = useState<Mode>('read');
  const [showOld, setShowOld] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const remove = useDeleteFile();
  const listed = useMemoryFiles();
  const all = listed.data?.items ?? [];
  // The row that takes Tab (the others use the arrow keys), and words being typed into any row.
  const [active, setActive] = useState<string | null>(null);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const onDraft = useCallback((id: string, text: string | null) => {
    setDrafts((d) => {
      if (text === null) {
        if (!(id in d)) return d;
        const { [id]: _gone, ...rest } = d;
        return rest;
      }
      return d[id] === text ? d : { ...d, [id]: text };
    });
  }, []);

  const live = file.data?.entries.filter((e) => !e.superseded) ?? [];
  const old = file.data?.entries.filter((e) => e.superseded) ?? [];
  // M10: "Needs a look" narrows the file to disputed and stale entries. Shown only when there are some.
  const [look, setLook] = useState(false);
  const needing = live.filter(needsLook).length;
  const shown = look ? live.filter(needsLook) : live;
  const sections = useMemo(() => {
    const m = new Map<string, MemoryEntryView[]>();
    for (const e of shown) m.set(e.section ?? '', [...(m.get(e.section ?? '') ?? []), e]);
    return [...m];
  }, [shown]);
  const ids = (file.data?.entries ?? []).map(entryId);
  const tabbableId = active && ids.includes(active) ? active : ids[0];
  // Words typed into an entry that has since left the file are kept, not dropped with the row.
  const orphans = Object.entries(drafts).filter(([id]) => !ids.includes(id));

  return (
    <article className="mem-pane" aria-label={summary?.title ?? path}>
      <header className="mem-pane__head">
        <div className="mem-pane__title">
          <h2 data-display>{summary?.title ?? path}</h2>
          <p className="mute">
            <span data-num>{path}</span>
            {summary ? <> · changed {relative(summary.updated_at)}</> : null}
            {summary && !summary.auto ? <> · only you edit this file</> : null}
          </p>
        </div>
        <Tabs
          form="pills"
          className="mem-pane__modes"
          label="View"
          value={mode}
          onChange={setMode}
          tabs={(
            [
              ['read', 'Entries', 'memory'],
              ['edit', 'Edit', 'edit'],
              ['history', 'History', 'clock'],
            ] as const
          ).map(([m, label, icon]) => ({ id: m, label, icon: <Icon name={icon} size={13} /> }))}
        />
        {isProtectedFile(path) ? null : (
          <DropMenu
            items={[
              {
                label: 'Delete file',
                icon: 'trash',
                danger: true,
                disabled: remove.isPending,
                onSelect: () => setConfirming(true),
              },
            ]}
            trigger={
              <IconButton type="button" size="sm" label={`More for ${path}`}>
                <Icon name="more" size={14} />
              </IconButton>
            }
          />
        )}
      </header>
      <ConfirmDialog
        copy={
          confirming
            ? {
                title: `Delete ${path}?`,
                body: 'NVX Ancile stops using what it holds. The deletion is its own commit, so the file stays in history and you can bring it back with Undo or from History.',
                action: 'Delete file',
              }
            : null
        }
        onConfirm={() => remove.mutate(path)}
        onClose={() => setConfirming(false)}
      />

      {file.isPending ? <Skeleton lines={5} label="Loading the file" /> : null}
      {file.isError && !file.data && mode !== 'history' ? (
        <LoadFailed error={file.error} what="This file" onRetry={() => file.refetch()} />
      ) : null}

      {file.data && mode === 'edit' ? <MemoryEditor file={file.data} onDone={() => setMode('read')} /> : null}

      {mode === 'history' ? <FileHistory path={path} /> : null}

      {file.data && mode === 'read' && orphans.length ? (
        <section className="mem-orphans" role="status" aria-label="Wording you were editing">
          <p>
            <strong>
              {orphans.length === 1
                ? 'The entry you were editing is not in this file any more.'
                : 'Entries you were editing are not in this file any more.'}
            </strong>{' '}
            Your wording is kept here.
          </p>
          {orphans.map(([id, text]) => (
            <div key={id} className="mem-orphans__item">
              <p>{text}</p>
              <span className="mem-orphans__actions">
                <Button
                  type="button"
                  variant="quiet"
                  size="sm"
                  onClick={() => {
                    void navigator.clipboard?.writeText(text);
                    notify({ level: 'success', title: 'Copied your wording' });
                  }}
                >
                  Copy your wording
                </Button>
                <Button type="button" variant="quiet" size="sm" onClick={() => onDraft(id, null)}>
                  Dismiss
                </Button>
              </span>
            </div>
          ))}
        </section>
      ) : null}

      {file.data && mode === 'read' ? (
        live.length === 0 ? (
          <EmptyState
            icon="memory"
            title={isGuide(path) ? 'A guide, not memory' : 'Nothing kept here yet'}
            body={
              isGuide(path)
                ? 'This file explains the folder. NVX Ancile never injects it.'
                : 'Entries appear as NVX Ancile learns, or write your own: one idea per bullet.'
            }
            action={{ label: 'Edit the file', onClick: () => setMode('edit') }}
          />
        ) : (
          <div className="mem-entries">
            {needing > 0 || look ? (
              <div className="mem-look">
                <Button
                  type="button"
                  variant="quiet"
                  size="sm"
                  aria-pressed={look}
                  onClick={() => setLook((v) => !v)}
                >
                  Needs a look <span data-num>{needing}</span>
                </Button>
                {look && needing === 0 ? (
                  <span className="mute">Nothing needs a look in this file.</span>
                ) : null}
              </div>
            ) : null}
            {sections.map(([section, es]) => (
              <section key={section} className="mem-entries__section">
                {section ? <h3 className="mem-entries__h">{section}</h3> : null}
                <ul>
                  {es.map((e, i) => (
                    <EntryRow
                      key={entryId(e)}
                      e={e}
                      i={i}
                      file={file.data}
                      files={all}
                      tabbable={entryId(e) === tabbableId}
                      onActivate={() => setActive(entryId(e))}
                      onDraft={onDraft}
                    />
                  ))}
                </ul>
              </section>
            ))}
            {old.length ? (
              <section className="mem-entries__section mem-entries__old">
                <Button
                  type="button"
                  variant="link-quiet"
                  aria-expanded={showOld}
                  onClick={() => setShowOld((v) => !v)}
                >
                  <Icon name={showOld ? 'chevronDown' : 'chevronRight'} size={12} />
                  {old.length} earlier {old.length === 1 ? 'belief' : 'beliefs'}, kept for the record
                </Button>
                {showOld ? (
                  <ul>
                    {old.map((e, i) => (
                      <EntryRow
                        key={entryId(e)}
                        e={e}
                        i={i}
                        file={file.data}
                        files={all}
                        tabbable={entryId(e) === tabbableId}
                        onActivate={() => setActive(entryId(e))}
                        onDraft={onDraft}
                      />
                    ))}
                  </ul>
                ) : null}
              </section>
            ) : null}
          </div>
        )
      ) : null}
    </article>
  );
}
