/**
 * ------------------------------------------------------------------
 *  Title    |  One memory entry, and what you can do to it
 *  Ref      |  ROADMAP 0.2.0 M6 · docs/memory.md "Changing one entry"
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  An entry in the memory browser: read it, and edit it in
 *           |  place, move it to another memory file or remove it,
 *           |  with Undo, without opening the raw file.
 *  How      |  At rest the row shows the date and confidence. On hover
 *           |  or focus the same box swaps to a pencil and a menu
 *           |  (Move to..., Remove); right-click and the menu key open
 *           |  the same menu. Enter edits the focused row, Delete
 *           |  removes it. Editing is a box in the row: Enter saves,
 *           |  Esc cancels. Every call carries the wording you saw; if
 *           |  the entry changed meanwhile the row shows both wordings
 *           |  and you choose. Leaving a private notebook asks first.
 *  Note     |  Learned entries wear the gilt seal; once you edit one
 *           |  it is yours (`by_you`), so the seal and the confidence
 *           |  bar go. A draft is reported to the pane as you type, so
 *           |  words are never lost if the entry leaves the file.
 * ------------------------------------------------------------------
 */

import { Button, IconButton, TextArea } from '@nvx/aperture';
import type { MemoryEntryView, MemoryFileContent, MemoryFileSummary } from '@nvx/contracts';
import { type KeyboardEvent, useEffect, useRef, useState } from 'react';
import { chordOf } from '../keys/dispatch';
import { keysFor, normalise } from '../keys/registry';
import { memoryTarget } from '../menus/bindings/memory';
import { useObjectMenu } from '../menus/useObjectMenu';
import { notify } from '../state/notify';
import { ConfirmDialog } from '../ui/Confirm';
import { Icon } from '../ui/Icon';
import { Tip } from '../ui/primitives';
import {
  ENTRY_MAX_CHARS,
  type EntryOutcome,
  entryTarget,
  fileLabel,
  moveEntry,
  refreshMemory,
  removeEntry,
  saveEntry,
} from './api';
import { MovePicker } from './MovePicker';
import { SOURCE_WORDS, StateMark, StateNote } from './StateMark';

/** Show the count only when an entry is getting close to the limit. */
const COUNT_FROM = 1500;
/** An entry longer than this reads as a clamp with "Show more". */
const LONG_CHARS = 280;
const LONG_LINES = 4;

const squash = (t: string) => t.replace(/\s+/g, ' ').trim();

/** Does this key event match a binding, following a person's own keys? */
function matches(e: KeyboardEvent, id: string): boolean {
  const keys = keysFor(id);
  return !!keys && chordOf(e.nativeEvent) === normalise(keys);
}

/** The id the pane keeps a draft under. */
export const entryId = (e: Pick<MemoryEntryView, 'key' | 'occurrence'>) => `${e.key}#${e.occurrence}`;

type Op = 'edit' | 'move' | 'delete';
type Mode =
  | { kind: 'read' }
  | { kind: 'edit'; draft: string; was: string; note: { title: string; hint: string } | null }
  | {
      kind: 'clash';
      op: Op;
      now: string;
      yours: string;
      by: 'ancile' | 'you' | null;
      to?: { path: string; label: string };
    };

const CLASH_TITLE: Record<Op, string> = {
  edit: 'This entry changed while you were editing it',
  move: 'This entry changed before you moved it',
  delete: 'This entry changed before you removed it',
};

export function EntryRow({
  e,
  i,
  file,
  files,
  tabbable,
  onActivate,
  onDraft,
}: {
  e: MemoryEntryView;
  i: number;
  file: MemoryFileContent;
  files: MemoryFileSummary[];
  /** The one row that takes Tab; the others are reached with the arrow keys. */
  tabbable: boolean;
  onActivate: () => void;
  /** What is being typed, so the pane can keep it if the entry leaves the file. Null: nothing pending. */
  onDraft: (id: string, text: string | null) => void;
}) {
  const [mode, setMode] = useState<Mode>({ kind: 'read' });
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(false);
  const [picking, setPicking] = useState(false);
  const [widen, setWiden] = useState<{ path: string; label: string } | null>(null);
  const row = useRef<HTMLLIElement>(null);
  const box = useRef<HTMLTextAreaElement>(null);
  const id = entryId(e);
  const here = fileLabel(file.path, files);
  const editable = !e.superseded;
  const learned = !e.by_you && (e.confidence !== null || (e.src !== null && e.src !== 'onboarding'));
  const long = e.text.length > LONG_CHARS || e.text.split('\n').length > LONG_LINES;

  const focusRow = () => requestAnimationFrame(() => row.current?.focus());
  const leave = () => {
    setMode({ kind: 'read' });
    onDraft(id, null);
    focusRow();
  };

  // The box grows with what is typed, up to its limit in CSS.
  // biome-ignore lint/correctness/useExhaustiveDependencies: resize when the draft changes
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${el.scrollHeight}px`;
  }, [mode.kind === 'edit' ? mode.draft : '']);

  // The wording moved while the box was open (NVX Ancile saved, or the file was edited): show both now.
  useEffect(() => {
    // Not while our own save is in flight: its refetch brings our words back, and that is no clash.
    if (!busy && mode.kind === 'edit' && squash(e.text) !== squash(mode.was))
      setMode({ kind: 'clash', op: 'edit', now: e.text, yours: mode.draft, by: null });
  }, [busy, e.text, mode]);

  const startEdit = () => {
    if (!editable || mode.kind !== 'read') return;
    setMode({ kind: 'edit', draft: e.text, was: e.text, note: null });
  };

  /** Act on an outcome the same way for every kind of call. */
  const settle = (
    o: EntryOutcome,
    on: { clash?: Op; to?: { path: string; label: string }; yours?: string },
  ) => {
    if (o.kind === 'done') return leave();
    if (o.kind === 'clash')
      setMode({
        kind: 'clash',
        op: on.clash ?? 'edit',
        now: o.entry.now,
        yours: on.yours ?? o.entry.yours,
        by: o.entry.now_by,
        ...(on.to && { to: on.to }),
      });
    else if (o.kind === 'widens' && on.to) setWiden(on.to);
    else if (o.kind === 'gone' || o.kind === 'invalid') {
      if (mode.kind === 'edit') setMode({ ...mode, note: { title: o.title, hint: o.hint } });
      else {
        notify({ level: 'warn', title: o.title, body: o.hint });
        void refreshMemory();
      }
    }
  };

  const save = async (text: string, was: string) => {
    if (busy) return;
    setBusy(true);
    const o = await saveEntry({ ...entryTarget(file, e), text_was: was }, text);
    setBusy(false);
    settle(o, { clash: 'edit', yours: text });
  };

  const move = async (to: { path: string; label: string }, opts: { was?: string; wider?: boolean } = {}) => {
    if (busy) return;
    setBusy(true);
    const o = await moveEntry({ ...entryTarget(file, e), text_was: opts.was ?? e.text }, to, opts.wider);
    setBusy(false);
    settle(o, { clash: 'move', to });
  };

  const remove = async (was?: string) => {
    if (busy) return;
    setBusy(true);
    const o = await removeEntry({ ...entryTarget(file, e), text_was: was ?? e.text }, here);
    setBusy(false);
    settle(o, { clash: 'delete' });
  };

  // One menu for a remembered line, from the action registry (menus/).
  const menu = useObjectMenu(() =>
    memoryTarget({
      id: e.key,
      text: e.text.replace(/\*\*/g, ''),
      editable,
      edit: startEdit,
      pickFile: () => setPicking(true),
      forget: () => void remove(),
    }),
  );

  const onRowKey = (ev: KeyboardEvent<HTMLLIElement>) => {
    if (ev.target !== ev.currentTarget || mode.kind !== 'read') return;
    if (ev.key === 'ArrowDown' || ev.key === 'ArrowUp') {
      const rows = [
        ...(ev.currentTarget.closest('.mem-entries')?.querySelectorAll<HTMLElement>('[data-entry-row]') ??
          []),
      ];
      const next = rows[rows.indexOf(ev.currentTarget) + (ev.key === 'ArrowDown' ? 1 : -1)];
      if (!next) return;
      ev.preventDefault();
      next.focus();
    } else if (matches(ev, 'memory.entry.edit') && editable) {
      ev.preventDefault();
      startEdit();
    } else if (matches(ev, 'memory.entry.remove')) {
      ev.preventDefault();
      void remove();
    }
  };

  const onBoxKey = (ev: KeyboardEvent<HTMLTextAreaElement>) => {
    if (mode.kind !== 'edit') return;
    if (ev.key === 'Escape') {
      ev.stopPropagation();
      leave();
    } else if (ev.key === 'Enter' && !ev.shiftKey && !ev.nativeEvent.isComposing) {
      ev.preventDefault();
      if (canSave) void save(mode.draft, mode.was);
    }
  };

  const draft = mode.kind === 'edit' ? mode.draft : '';
  const over = draft.length > ENTRY_MAX_CHARS;
  const canSave =
    mode.kind === 'edit' && !busy && !over && draft.trim() !== '' && squash(draft) !== squash(mode.was);

  const text = e.text.replace(/\*\*/g, '');
  const tools = (
    <span className="mem-entry__tools">
      {editable ? (
        <Tip label="Edit" binding="memory.entry.edit">
          <IconButton
            type="button"
            size="sm"
            className="mem-entry__pencil"
            label="Edit entry"
            tip={false}
            onClick={startEdit}
          >
            <Icon name="edit" size={13} />
          </IconButton>
        </Tip>
      ) : null}
      <Tip label="More">
        <IconButton type="button" size="sm" label="More for this entry" tip={false} {...menu.more}>
          <Icon name="more" size={14} />
        </IconButton>
      </Tip>
    </span>
  );

  return (
    <>
      <li
        ref={row}
        {...menu.bind}
        className="mem-entry"
        data-entry-row=""
        data-mode={mode.kind === 'read' ? undefined : mode.kind}
        data-busy={busy || undefined}
        data-superseded={e.superseded || undefined}
        data-state={e.state !== 'confirmed' ? e.state : undefined}
        data-learned={learned || undefined}
        style={{ ['--i' as string]: Math.min(i, 12) }}
        tabIndex={tabbable ? 0 : -1}
        onFocus={(ev) => ev.target === ev.currentTarget && onActivate()}
        onKeyDown={onRowKey}
        onDoubleClick={(ev) => {
          if ((ev.target as HTMLElement).closest('button, a, textarea')) return;
          startEdit();
        }}
      >
        {learned && !e.superseded ? (
          <span className="mem-entry__seal" title="Learned and kept by NVX Ancile">
            <Icon name="seal" size={13} />
          </span>
        ) : (
          <span
            className="mem-entry__dot"
            title={e.by_you ? 'Edited by you' : SOURCE_WORDS[e.source_label]}
            aria-hidden="true"
          />
        )}

        {mode.kind === 'edit' ? (
          // The browser's own menu (spelling, paste) belongs to the box, not to the row's menu.
          // biome-ignore lint/a11y/noStaticElementInteractions: only stops the row's menu opening
          <div className="mem-entry__edit" onContextMenu={(ev) => ev.stopPropagation()}>
            <TextArea
              ref={box}
              className="mem-entry__box"
              aria-label="Edit entry"
              value={mode.draft}
              rows={1}
              spellCheck
              autoFocus
              onFocus={(ev) =>
                ev.currentTarget.setSelectionRange(
                  ev.currentTarget.value.length,
                  ev.currentTarget.value.length,
                )
              }
              onChange={(ev) => {
                setMode({ ...mode, draft: ev.target.value, note: null });
                onDraft(id, ev.target.value);
              }}
              onKeyDown={onBoxKey}
            />
            {mode.note ? (
              <p className="mem-entry__note" role="alert">
                <strong>{mode.note.title}.</strong> {mode.note.hint}
              </p>
            ) : over ? (
              <p className="mem-entry__note" role="alert">
                <strong>That entry is too long.</strong> An entry can be up to{' '}
                {ENTRY_MAX_CHARS.toLocaleString('en-GB')} characters. Split it into two entries.
              </p>
            ) : null}
            <div className="mem-entry__bar">
              <span className="mute mem-entry__tip">
                <kbd>Enter</kbd> saves · <kbd>Esc</kbd> cancels · <kbd>Shift</kbd> <kbd>Enter</kbd> adds a
                line
                {draft.length >= COUNT_FROM ? (
                  <span
                    className="mem-entry__count"
                    data-over={over || undefined}
                    data-num
                    aria-live="polite"
                  >
                    {' '}
                    · {draft.length.toLocaleString('en-GB')} of {ENTRY_MAX_CHARS.toLocaleString('en-GB')}
                  </span>
                ) : null}
              </span>
              <span className="mem-entry__actions">
                <Button type="button" variant="quiet" size="sm" onClick={leave}>
                  Cancel
                </Button>
                <Button
                  type="button"
                  variant="primary"
                  size="sm"
                  data-busy={busy || undefined}
                  disabled={!canSave}
                  onClick={() => void save(mode.draft, mode.was)}
                >
                  Save entry
                </Button>
              </span>
            </div>
          </div>
        ) : mode.kind === 'clash' ? (
          <div className="mem-entry__clash" role="alert">
            <p>
              <strong>{CLASH_TITLE[mode.op]}</strong>
            </p>
            <div className="mem-entry__sides">
              <section>
                <h4>
                  Saved meanwhile
                  {mode.by ? (
                    <span className="mute"> · {mode.by === 'ancile' ? 'NVX Ancile' : 'you'}</span>
                  ) : null}
                </h4>
                <p>{mode.now}</p>
              </section>
              {mode.op === 'edit' ? (
                <section>
                  <h4>Your edit</h4>
                  <p>{mode.yours}</p>
                </section>
              ) : null}
            </div>
            <div className="mem-entry__bar">
              <span />
              <span className="mem-entry__actions">
                <Button type="button" variant="quiet" size="sm" onClick={leave}>
                  {mode.op === 'edit' ? 'Keep theirs' : mode.op === 'move' ? 'Keep it here' : 'Keep it'}
                </Button>
                <Button
                  type="button"
                  variant="primary"
                  size="sm"
                  disabled={busy}
                  onClick={() => {
                    if (mode.op === 'edit') void save(mode.yours, mode.now);
                    else if (mode.op === 'move' && mode.to) void move(mode.to, { was: mode.now });
                    else void remove(mode.now);
                  }}
                >
                  {mode.op === 'edit'
                    ? 'Keep your wording'
                    : mode.op === 'move'
                      ? 'Move anyway'
                      : 'Remove anyway'}
                </Button>
              </span>
            </div>
          </div>
        ) : (
          <div className="mem-entry__body">
            <span className="mem-entry__text" data-clamp={long && !open ? '' : undefined}>
              <StateMark state={e.state} reason={e.state_reason} />
              {text}
            </span>
            {long ? (
              <Button
                type="button"
                variant="link-quiet"
                className="mem-entry__more"
                aria-expanded={open}
                onClick={() => setOpen((v) => !v)}
              >
                {open ? 'Show less' : 'Show more'}
              </Button>
            ) : null}
          </div>
        )}

        {mode.kind === 'read' ? (
          <MovePicker
            open={picking}
            onOpenChange={(o) => {
              setPicking(o);
              if (!o) focusRow();
            }}
            files={files}
            from={file.path}
            onPick={(f) => {
              setPicking(false);
              void move({ path: f.path, label: fileLabel(f.path, files) });
            }}
          >
            <span className="mem-entry__trail">
              <span className="mem-entry__meta">
                {learned && e.confidence !== null ? (
                  <span className="mem-conf" title={`Confidence ${Math.round(e.confidence * 100)}%`}>
                    <span
                      className="mem-conf__fill"
                      style={{ width: `${Math.round(e.confidence * 100)}%` }}
                    />
                  </span>
                ) : null}
                {e.at ? <time data-num>{e.at}</time> : null}
              </span>
              {tools}
            </span>
          </MovePicker>
        ) : null}
        {mode.kind === 'read' ? <StateNote e={e} file={file} /> : null}
      </li>
      {menu.node}

      <ConfirmDialog
        copy={
          widen
            ? {
                title: widen.path.startsWith('PROJECTS/')
                  ? 'Share this with another notebook?'
                  : 'Share this with every notebook?',
                body: widen.path.startsWith('PROJECTS/')
                  ? `This entry comes from a private notebook. ${widen.label} is a different notebook, so its threads could use this entry, including ones that use models off this computer.`
                  : `This entry comes from a private notebook. ${widen.label} is given to every notebook, including ones that use models off this computer.`,
                action: `Move to ${widen.label}`,
                keep: 'Keep it here',
                tone: 'primary',
              }
            : null
        }
        onConfirm={() => widen && void move(widen, { wider: true })}
        onClose={() => setWiden(null)}
      />
    </>
  );
}
