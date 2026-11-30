/**
 * ------------------------------------------------------------------
 *  Title    |  Versions of a source
 *  Ref      |  spec SR2
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  List every version of a source (date, file, size, words
 *           |  changed), compare any two word by word, and read an
 *           |  earlier one again with "Use this version".
 *  How      |  The list and the two selects sit above the comparison.
 *           |  Unchanged paragraphs fold into one quiet row. Insertions
 *           |  are underlined and deletions struck through, and each
 *           |  says so in words for a screen reader, so colour is never
 *           |  the only signal. Previous and Next change scroll between
 *           |  the changed paragraphs.
 * ------------------------------------------------------------------
 */

import { Button, IconButton, List, ListRow, Select, TextArea } from '@nvx/aperture';
import type { SourceDiff, SourceVersion } from '@nvx/contracts';
import { useRef, useState } from 'react';
import { useSourceContent, useSourceDiff, useSourceVersions } from '../lib/data';
import { scrollBehavior } from '../lib/motion';
import type { SourceView } from '../lib/types';
import {
  changeWords,
  type DiffRow,
  diffRows,
  editText,
  formatBytes,
  reuseVersion,
  versionKind,
} from '../lib/versions';
import { useUi } from '../state/ui';
import { ConfirmDialog } from '../ui/Confirm';
import { Icon, type IconName } from '../ui/Icon';
import { DropMenu, type MenuEntry } from '../ui/Menu';
import { Skeleton, Tip } from '../ui/primitives';

const day = (iso: string) =>
  new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });

/** One version's facts on one quiet line: file name, type, size, pages. */
function facts(v: SourceVersion): string {
  return [
    v.filename,
    versionKind(v),
    v.bytes != null ? formatBytes(v.bytes) : null,
    v.pages != null ? `${v.pages} ${v.pages === 1 ? 'page' : 'pages'}` : null,
  ]
    .filter(Boolean)
    .join(' · ');
}

export function VersionsPanel({ source, from, to }: { source: SourceView; from?: number; to?: number }) {
  const versions = useSourceVersions(source.id);
  const openViewer = useUi((s) => s.openViewer);
  const items = versions.data?.items ?? [];
  const [pickFrom, setPickFrom] = useState<number | null>(null);
  const [pickTo, setPickTo] = useState<number | null>(null);
  const [again, setAgain] = useState<number | null>(null);
  const a = pickFrom ?? from ?? items[1]?.version ?? null;
  const b = pickTo ?? to ?? items[0]?.version ?? null;

  if (versions.isPending)
    return (
      <div className="viewer__body">
        <Skeleton lines={6} label="Loading versions" />
      </div>
    );
  if (versions.isError)
    return (
      <div className="viewer__body">
        <p className="viewer__error">
          Could not load the versions.{' '}
          <Button type="button" variant="link" onClick={() => void versions.refetch()}>
            Try again
          </Button>
        </p>
      </div>
    );

  const rowItems = (v: SourceVersion): MenuEntry[] => [
    {
      label: 'Open',
      icon: 'eye' as IconName,
      disabled: v.purged,
      onSelect: () => openViewer({ sourceId: source.id, version: v.version }),
    },
    ...(v.has_original
      ? [
          {
            label: 'Open the original',
            icon: 'download' as IconName,
            onSelect: () =>
              window.open(`/api/v1/sources/${source.id}/file?version=${v.version}`, '_blank', 'noopener'),
          },
        ]
      : []),
    ...(!v.current && ((v.has_original && source.kind === 'file') || (!v.purged && source.kind === 'text'))
      ? [
          {
            label: 'Use this version',
            icon: 'undo' as IconName,
            onSelect: () => setAgain(v.version),
          },
        ]
      : []),
  ];
  const current = items.find((v) => v.current)?.version ?? source.version ?? 0;

  return (
    <div className="viewer__body versions" data-scrollable>
      {source.kind === 'text' ? <TextEditor source={source} /> : null}
      <List label={`Versions of ${source.title}`} bare className="versions__list">
        {items.map((v) => {
          const words = changeWords(v);
          return (
            <ListRow
              key={v.version}
              tall
              data-current={v.current || undefined}
              title={
                <>
                  Version {v.version}
                  {v.current ? <span className="tag versions__tag">Current</span> : null}
                </>
              }
              meta={
                <>
                  {day(v.extracted_at)}
                  {facts(v) ? ` · ${facts(v)}` : ''}
                  {words ? (
                    <>
                      <br />
                      <span data-num>{words}</span>
                    </>
                  ) : null}
                  {v.purged ? (
                    <>
                      <br />
                      <span>Text removed to save space</span>
                    </>
                  ) : null}
                </>
              }
              actions={
                <DropMenu
                  items={rowItems(v)}
                  trigger={
                    <IconButton type="button" size="xs" label={`More for version ${v.version}`}>
                      <Icon name="more" size={14} />
                    </IconButton>
                  }
                />
              }
            />
          );
        })}
      </List>

      <div className="versions__pick">
        <label>
          <span className="mute">Compare</span>
          <Select size="sm" value={a ?? ''} onChange={(e) => setPickFrom(Number(e.target.value))}>
            {items.map((v) => (
              <option key={v.version} value={v.version} disabled={v.purged}>
                Version {v.version}
                {v.purged ? ' (removed)' : ''}
              </option>
            ))}
          </Select>
        </label>
        <label>
          <span className="mute">with</span>
          <Select size="sm" value={b ?? ''} onChange={(e) => setPickTo(Number(e.target.value))}>
            {items.map((v) => (
              <option key={v.version} value={v.version} disabled={v.purged}>
                Version {v.version}
                {v.purged ? ' (removed)' : ''}
              </option>
            ))}
          </Select>
        </label>
      </div>

      <Comparison sourceId={source.id} from={a} to={b} />

      {versions.data && versions.data.earlier_bytes > 0 ? (
        <p className="mute versions__foot">Earlier versions use {formatBytes(versions.data.earlier_bytes)}</p>
      ) : null}

      <ConfirmDialog
        copy={
          again != null
            ? {
                title: `Use version ${again} again?`,
                body: `It is read as a new version ${current + 1}. Version ${current} stays in the list.`,
                action: 'Use this version',
                tone: 'primary',
              }
            : null
        }
        onConfirm={() => again != null && void reuseVersion(source, again)}
        onClose={() => setAgain(null)}
      />
    </div>
  );
}

/** The comparison of two versions: folded runs, changed paragraphs, and Previous and Next change. */
export function Comparison({
  sourceId,
  from,
  to,
}: {
  sourceId: string;
  from: number | null;
  to: number | null;
}) {
  const diff = useSourceDiff(sourceId, from, to);
  const ref = useRef<HTMLDivElement>(null);
  const [at, setAt] = useState(-1);
  if (from == null || to == null || from === to)
    return <p className="mute versions__note">Choose two different versions to compare.</p>;
  if (diff.isPending) return <Skeleton lines={5} label="Loading the comparison" />;
  if (diff.isError)
    return (
      <p className="viewer__error">
        Could not compare these versions.{' '}
        <Button type="button" variant="link" onClick={() => void diff.refetch()}>
          Try again
        </Button>
      </p>
    );
  const d = diff.data;
  const rows = diffRows(d);
  const total = rows.filter((r) => r.kind === 'change').length;
  const go = (delta: 1 | -1) => {
    if (!total) return;
    const next = at < 0 ? (delta === 1 ? 0 : total - 1) : (at + delta + total) % total;
    setAt(next);
    ref.current
      ?.querySelector(`[data-change="${next}"]`)
      ?.scrollIntoView({ block: 'center', behavior: scrollBehavior() });
  };
  return (
    <div className="diff" ref={ref}>
      <div className="diff__bar">
        <span className="mute" data-num>
          {`${d.stats.changed_blocks} changed ${d.stats.changed_blocks === 1 ? 'paragraph' : 'paragraphs'}, +${d.stats.added_words} −${d.stats.removed_words} words`}
        </span>
        <Tip label="Previous change">
          <IconButton
            type="button"
            size="sm"
            label="Previous change"
            tip={false}
            disabled={!total}
            onClick={() => go(-1)}
          >
            <Icon name="arrowUp" size={14} />
          </IconButton>
        </Tip>
        <Tip label="Next change">
          <IconButton
            type="button"
            size="sm"
            label="Next change"
            tip={false}
            disabled={!total}
            onClick={() => go(1)}
          >
            <Icon name="arrowDown" size={14} />
          </IconButton>
        </Tip>
      </div>
      {d.mode === 'none' ? (
        <p className="mute versions__note">{d.note ?? 'These versions are too long to show side by side.'}</p>
      ) : (
        rows.map((r, i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: the rows of one comparison never reorder
          <DiffRowView key={`${r.kind}-${i}`} row={r} mode={d.mode} />
        ))
      )}
      {d.truncated ? <p className="mute versions__note">and more changes than are shown</p> : null}
    </div>
  );
}

function DiffRowView({ row, mode }: { row: DiffRow; mode: SourceDiff['mode'] }) {
  if (row.kind === 'fold')
    return (
      <p className="diff__fold mute" data-num>
        {row.blocks} unchanged {row.blocks === 1 ? 'paragraph' : 'paragraphs'}
      </p>
    );
  const ops = row.hunk.ops.map((o, i) =>
    o.op === 'ins' ? (
      // biome-ignore lint/suspicious/noArrayIndexKey: the runs of a paragraph never reorder
      <ins key={i} className="diff__ins">
        <span className="sr-only">inserted: </span>
        {o.text}
      </ins>
    ) : o.op === 'del' ? (
      // biome-ignore lint/suspicious/noArrayIndexKey: the runs of a paragraph never reorder
      <del key={i} className="diff__del">
        <span className="sr-only">deleted: </span>
        {o.text}
      </del>
    ) : (
      // biome-ignore lint/suspicious/noArrayIndexKey: the runs of a paragraph never reorder
      <span key={i}>{o.text}</span>
    ),
  );
  return (
    <div className="diff__change" data-change={row.index} data-kind={row.hunk.kind} data-mode={mode}>
      {mode === 'blocks' ? (
        ops.map((o, i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: the runs of a paragraph never reorder
          <p key={i} dir="auto">
            {o}
          </p>
        ))
      ) : (
        <p dir="auto">{ops}</p>
      )}
    </div>
  );
}

export interface TextEditorProps {
  /** Not editing: the link. Editing: the text area. */
  draft: string | null;
  /** The source is being read, so an edit would be refused. */
  reading: boolean;
  /** Ready to open (the current text has loaded). */
  ready: boolean;
  busy: boolean;
  /** A line under the editor: "No changes found", or why the save did not happen. */
  note: { tone: 'info' | 'error'; text: string } | null;
  onOpen: () => void;
  onDraft: (v: string) => void;
  onSave: () => void;
  onCancel: () => void;
}

/** S5: the editor for a pasted-text source, drawn from its props so every state can be shown. */
export function TextEditorView(p: TextEditorProps) {
  const note = p.note ? (
    <p className={p.note.tone === 'error' ? 'viewer__error' : 'mute'} role="status">
      {p.note.text}
    </p>
  ) : null;
  if (p.draft === null)
    return (
      <div className="versions__note">
        <Button type="button" variant="link" disabled={!p.ready || p.reading} onClick={p.onOpen}>
          Edit text
        </Button>
        {p.reading ? <span className="mute"> Wait until it has been read.</span> : null}
        {note}
      </div>
    );
  return (
    <div className="versions__note">
      <TextArea
        aria-label="Text of this source"
        value={p.draft}
        rows={8}
        onChange={(e) => p.onDraft(e.target.value)}
      />
      <p style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
        <Button type="button" variant="primary" busy={p.busy} disabled={!p.draft.trim()} onClick={p.onSave}>
          Save as a new version
        </Button>
        <Button type="button" variant="quiet" onClick={p.onCancel}>
          Cancel
        </Button>
      </p>
      {note}
    </div>
  );
}

/** S5: edit a pasted-text source. Saving reads the new text as the next version; the current one answers until then. */
function TextEditor({ source }: { source: SourceView }) {
  const content = useSourceContent(source.id);
  const [draft, setDraft] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<TextEditorProps['note']>(null);
  const reading = source.status !== 'ready' && source.status !== 'failed' && source.status !== 'stale';
  const save = async () => {
    if (draft === null) return;
    setBusy(true);
    const r = await editText(source, draft);
    setBusy(false);
    if (!r) setNote({ tone: 'error', text: 'Not saved. The current version is still in use.' });
    else if (r.unchanged) setNote({ tone: 'info', text: r.message ?? 'No changes found.' });
    else {
      setNote(null);
      setDraft(null);
    }
  };
  return (
    <TextEditorView
      draft={draft}
      reading={reading}
      ready={!!content.data}
      busy={busy}
      note={note}
      onOpen={() => {
        setNote(null);
        setDraft(content.data?.markdown ?? '');
      }}
      onDraft={setDraft}
      onSave={() => void save()}
      onCancel={() => {
        setNote(null);
        setDraft(null);
      }}
    />
  );
}
