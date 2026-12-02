/**
 * ------------------------------------------------------------------
 *  Title    |  Source card
 *  Ref      |  ROADMAP.md Phase 3 · DESIGN.md §13.3 (progress means)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  One source, honestly: what it is, what is happening to
 *           |  it in words ("Reading page 14 of 52"), what went wrong
 *           |  and how to fix it, whether it duplicates another, and
 *           |  how much of it a question may use.
 *  How      |  Click opens the viewer. The context level is a sliding
 *           |  three-way control. Everything else is in the menu (or
 *           |  right-click): rename edits the title in place; remove
 *           |  takes it out of this notebook (with Undo); delete takes
 *           |  it out of the workspace, after a confirm.
 * ------------------------------------------------------------------
 */

import { Button, IconButton, Input, Segmented } from '@nvx/aperture';
import { useMutation } from '@tanstack/react-query';
import { type CSSProperties, lazy, Suspense, useEffect, useRef, useState } from 'react';
import { Hint } from '../help/Hint';
import { relative } from '../lib/format';
import {
  dismissDuplicate,
  mergeSources,
  readWithOcr,
  refetchSource,
  renameSource,
  retrySource,
  setContextLevel,
} from '../lib/notebooks';
import { setAlwaysInclude } from '../lib/sourcesReading';
import type { SourceView } from '../lib/types';
import { cancelReplace } from '../lib/versions';
import { sourceTarget } from '../menus/bindings/source';
import { useObjectMenu } from '../menus/useObjectMenu';
import { useUi } from '../state/ui';
import { Icon, type IconName } from '../ui/Icon';

// The details dialog loads when first opened.
const SourceDetails = lazy(() => import('./SourceDetails').then((m) => ({ default: m.SourceDetails })));

export const KIND_ICON: Record<SourceView['kind'], IconName> = {
  file: 'file',
  url: 'globe',
  text: 'text',
  thread: 'thread',
};

const WORKING = new Set(['queued', 'extracting', 'enriching', 'embedding']);

function fileKind(s: SourceView): string {
  if (s.kind === 'url') {
    try {
      return new URL(s.uri ?? '').hostname.replace(/^www\./, '');
    } catch {
      return 'Link';
    }
  }
  if (s.kind === 'text') return 'Pasted text';
  if (s.kind === 'thread') return 'Past thread';
  const ext = (s.uri ?? s.title).split('.').pop()?.toUpperCase();
  return ext && ext.length <= 5 ? ext : 'File';
}

export function SourceCard({
  s,
  notebookId,
  compact,
  onTag,
  activeTag,
  selecting,
  selected,
  onSelect,
  alwaysIncluded,
}: {
  s: SourceView;
  notebookId: string;
  compact?: boolean;
  /** A tag chip was pressed: the panel filters by it. */
  onTag?: (tag: string) => void;
  activeTag?: string | null;
  /** The panel is in select mode (for tagging many at once). */
  selecting?: boolean;
  selected?: boolean;
  onSelect?: (on: boolean) => void;
  /** Marked "Always include" in the notebook; the sources panel knows. Absent is not marked. */
  alwaysIncluded?: boolean;
}) {
  const openViewer = useUi((s) => s.openViewer);
  const [merging, setMerging] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const [editing, setEditing] = useState(false);
  const rename = useMutation({
    mutationFn: (title: string) => renameSource(s.id, title),
  });
  const working = WORKING.has(s.status);
  const failed = s.status === 'failed';
  // SR2: a replacement being read, or one that could not be read. The old version still answers.
  const replacing = s.replacing === true && working;
  const replaceFailed = s.replacing === true && s.status !== 'failed' && !working && s.error != null;
  const busy = working && !replacing;
  // S2: marked "Always include" in this notebook.
  const always = alwaysIncluded === true;

  // One menu for a source, from the action registry (menus/): right-click, the menu key, a long press
  // and the "..." below all open it.
  const menu = useObjectMenu(() =>
    sourceTarget(s, {
      notebookId,
      rename: () => setRenaming(true),
      editDetails: () => setEditing(true),
      always,
      toggleAlways: () => void setAlwaysInclude(notebookId, s.id, !always),
    }),
  );

  return (
    <>
      <article
        className="source-card"
        {...menu.bind}
        data-status={s.status}
        data-compact={compact || undefined}
        style={s.progress != null ? ({ '--p': s.progress } as CSSProperties) : undefined}
      >
        {selecting ? (
          <label className="source-card__pick">
            <input
              type="checkbox"
              checked={selected === true}
              onChange={(e) => onSelect?.(e.target.checked)}
              aria-label={`Select ${s.title}`}
            />
          </label>
        ) : null}
        {renaming ? (
          <RenameField
            title={s.title}
            onDone={(next) => {
              setRenaming(false);
              if (next) rename.mutate(next);
            }}
          />
        ) : (
          <button
            type="button"
            className="source-card__main"
            onClick={() => !busy && !failed && openViewer({ sourceId: s.id })}
            disabled={busy || failed}
            aria-label={`${s.title}. ${s.detail}`}
          >
            <span className="source-card__icon" data-kind={s.kind}>
              <Icon name={KIND_ICON[s.kind]} size={15} />
            </span>
            <span className="source-card__text">
              <span className="source-card__title" dir="auto" title={s.title}>
                {s.title}
              </span>
              <span className="source-card__meta">
                <span>{fileKind(s)}</span> <span aria-hidden="true">·</span>{' '}
                <span className="source-card__detail" title={s.detail}>
                  {s.detail}
                </span>
                {s.createdAt && !working ? (
                  <>
                    {' '}
                    <span aria-hidden="true">·</span> <span>{relative(s.createdAt)}</span>
                  </>
                ) : null}
                {always ? (
                  <>
                    {' '}
                    <span aria-hidden="true">·</span>{' '}
                    <span
                      className="source-card__always"
                      title="Always included: its whole text goes in every request, up to a limit"
                      role="img"
                      aria-label="Always included"
                    >
                      <Icon name="pin" size={12} />
                    </span>
                  </>
                ) : null}
              </span>
            </span>
          </button>
        )}
        <IconButton
          type="button"
          size="xs"
          className="source-card__more"
          label={`More for ${s.title}`}
          {...menu.more}
        >
          <Icon name="more" size={14} />
        </IconButton>

        {!compact && s.tags.length > 0 ? (
          <ul className="source-tags" aria-label={`Tags on ${s.title}`}>
            {s.tags.map((t) => (
              <li key={t}>
                <button
                  type="button"
                  className="tag tag--btn"
                  aria-pressed={onTag ? activeTag?.toLowerCase() === t.toLowerCase() : undefined}
                  onClick={() => onTag?.(t)}
                  disabled={!onTag}
                >
                  {t}
                </button>
              </li>
            ))}
          </ul>
        ) : null}

        {working ? (
          <div
            className="source-card__progress"
            role="progressbar"
            aria-label={s.detail}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={s.progress != null ? Math.round(s.progress * 100) : undefined}
          >
            <span className="source-card__bar" data-indeterminate={s.progress == null || undefined} />
          </div>
        ) : null}

        {failed && s.error ? (
          <div className="source-card__error" role="alert">
            <p>{s.error.hint}</p>
            {s.error.code === 'extract.scanned_pdf' ? (
              <Button
                type="button"
                variant="quiet"
                size="sm"
                onClick={() => void readWithOcr(notebookId, s.id)}
              >
                <Icon name="eye" size={12} />
                Read with OCR
              </Button>
            ) : null}
            <Button type="button" size="sm" onClick={() => void retrySource(notebookId, s.id)}>
              <Icon name="regenerate" size={12} />
              Try again
            </Button>
          </div>
        ) : null}

        {replaceFailed && s.error ? (
          <div className="source-card__error" role="alert">
            <p>{s.error.hint}</p>
            <p>Version {s.version} is still in use.</p>
            <Button type="button" size="sm" onClick={() => void retrySource(notebookId, s.id)}>
              <Icon name="regenerate" size={12} />
              Try again
            </Button>
            <Button type="button" size="sm" onClick={() => void cancelReplace(s.id)}>
              Dismiss
            </Button>
          </div>
        ) : null}

        {s.status === 'stale' ? (
          <div className="source-card__note">
            <Icon name="warn" size={12} />
            <span>The page has changed since NVX Ancile read it.</span>
            <Button type="button" variant="link" onClick={() => void refetchSource(notebookId, s.id)}>
              Fetch it again
            </Button>
          </div>
        ) : null}

        {s.duplicateOf ? (
          <div className="source-card__dup">
            <Icon name="merge" size={12} />
            <span>
              {s.duplicateOf.kind === 'new_version'
                ? 'A newer version of '
                : s.duplicateOf.kind === 'duplicate'
                  ? 'The same as '
                  : 'Very like '}
              <strong>{s.duplicateOf.title}</strong>
            </span>
            {merging ? (
              <span className="mute">Merging…</span>
            ) : (
              <>
                <Button
                  type="button"
                  variant="link"
                  onClick={async () => {
                    setMerging(true);
                    const keepNew = s.duplicateOf?.kind === 'new_version';
                    await mergeSources(
                      notebookId,
                      keepNew ? s.id : (s.duplicateOf?.sourceId ?? ''),
                      keepNew ? (s.duplicateOf?.sourceId ?? '') : s.id,
                    );
                    setMerging(false);
                  }}
                >
                  {s.duplicateOf.kind === 'new_version' ? 'Replace it' : 'Merge'}
                </Button>
                <Button
                  type="button"
                  variant="link-quiet"
                  onClick={() => void dismissDuplicate(notebookId, s.id, s.duplicateOf?.sourceId ?? '')}
                >
                  Keep both
                </Button>
              </>
            )}
          </div>
        ) : null}

        {!compact && !busy && !failed ? (
          <div className="source-card__level-wrap" data-set={s.contextLevel !== 'full' || undefined}>
            <div className="source-card__level">
              <span className="source-card__level-label">
                Questions use
                <Hint id="context-level" title="What a question can use" article="context-levels">
                  Passages: each question finds the passages that match it best, and can cite them; the whole
                  source is never sent at once. Summary uses only the source's summary. Off keeps it in the
                  notebook but out of answers.
                </Hint>
              </span>
              <Segmented
                label={`What questions can use from ${s.title}`}
                size="sm"
                value={s.contextLevel}
                onChange={(v) => void setContextLevel(notebookId, s.id, v)}
                options={[
                  { value: 'full', label: 'Passages' },
                  { value: 'insights', label: 'Summary' },
                  { value: 'off', label: 'Off' },
                ]}
              />
            </div>
          </div>
        ) : null}
        {editing ? (
          <Suspense fallback={null}>
            <SourceDetails s={s} onClose={() => setEditing(false)} />
          </Suspense>
        ) : null}
      </article>
      {menu.node}
    </>
  );
}

/** The title, editable in place. Enter or leaving the field saves; Escape keeps the old one. */
function RenameField({ title, onDone }: { title: string; onDone: (next: string | null) => void }) {
  const [value, setValue] = useState(title);
  const ref = useRef<HTMLInputElement>(null);
  const done = useRef(false);
  useEffect(() => ref.current?.select(), []);
  const finish = (next: string | null) => {
    if (done.current) return;
    done.current = true;
    onDone(next?.trim() && next.trim() !== title ? next.trim() : null);
  };
  return (
    <div className="source-card__rename">
      <Input
        ref={ref}
        size="sm"
        value={value}
        maxLength={400}
        aria-label="Source title"
        onChange={(e) => setValue(e.target.value)}
        onBlur={() => finish(value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') finish(value);
          if (e.key === 'Escape') finish(null);
          e.stopPropagation();
        }}
      />
    </div>
  );
}
